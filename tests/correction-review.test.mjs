import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createClient} from '@libsql/client'
import {copyCheck,pendingTasks,readCopyEvidence,resolveCorrection} from '../lib/correctionReview.mjs'
import {exactListingConflicts} from '../lib/listingDuplicates.mjs'
import {flaggedCount} from '../lib/workflowCounts.mjs'

const message='No confident whole-card boundary on a black background. Manual crop review is needed.'
async function setup(t) {
 const folder=await mkdtemp(join(tmpdir(),'correction-test-'))
 const db=createClient({url:'file:'+join(folder,'cards.db')})
 t.after(async()=>{db.close();await rm(folder,{recursive:true,force:true})})
 assert.equal((await readCopyEvidence(db)).current.size,0)
 await db.batch([
  'CREATE TABLE owner_card_tasks(id TEXT PRIMARY KEY,card_id TEXT,data TEXT,result TEXT,status TEXT,updated_at INTEGER,source_revision TEXT)',
  'CREATE TABLE storefront_image_current(image_key TEXT PRIMARY KEY,revision_id TEXT)',
  "INSERT INTO storefront_image_current VALUES('first:back','v1')",
  'CREATE TABLE marketplace_copy_evidence(card_id TEXT,marketplace TEXT,item_id TEXT,state TEXT,note TEXT)',
  `INSERT INTO marketplace_copy_evidence VALUES
   ('listed','ebay','110000000001','active','Already listed'),
   ('other','ebay','110000000001','review','Check that a second physical copy is on hand.'),
   ('different','ebay','110000000002','review','Check the serial.'),
   ('other','local','110000000001','review','Check for a second copy.')`,
  {sql:"INSERT INTO owner_card_tasks VALUES('task','first',?,?,'needs_review',1,'original')",
   args:[JSON.stringify({side:'front',issues:['crop'],note:'Back needs a tighter crop'}),JSON.stringify({message})]}
 ],'write')
 return db
}
const confirm=(db,item)=>resolveCorrection(db,{...item,confirmed:true})
const readCheck=async db=>copyCheck((await readCopyEvidence(db)).current.get('other'))

test('a reviewed crop closes only the current task and retains originals and history',async t=>{
 const db=await setup(t)
 const [old]=await pendingTasks(db)
 assert.equal(old.request,'Back needs a tighter crop')
 assert.equal(flaggedCount([], [old,await readCheck(db)]),2)
 await assert.rejects(resolveCorrection(db,old),{status:400})
 await assert.rejects(confirm(db,{...old,cardId:'other'}),{status:409})
 await db.execute("UPDATE storefront_image_current SET revision_id='v2'")
 await assert.rejects(confirm(db,old),{status:409})
 const [fresh]=await pendingTasks(db)
 await confirm(db,fresh)
 assert.deepEqual(await pendingTasks(db),[])
 await assert.rejects(confirm(db,fresh),{status:409})
 const task=(await db.execute('SELECT * FROM owner_card_tasks')).rows[0]
 assert.equal(task.status,'completed')
 assert.equal(JSON.parse(task.result).previousMessage,message)
 assert.equal(JSON.parse(task.result).resolution,'crop-reviewed')
 assert.equal(task.source_revision,'original')
 assert.equal((await db.execute('SELECT * FROM storefront_image_current')).rows[0].revision_id,'v2')
 assert.equal((await readCheck(db)).action,'separate-copy')
})

test('mixed requests and unrelated warnings have no shortcut',async t=>{
 const db=await setup(t)
 const [old]=await pendingTasks(db)
 await db.execute({sql:'UPDATE owner_card_tasks SET data=?',args:[JSON.stringify({issues:['crop','metadata']})]})
 assert.equal((await pendingTasks(db))[0].action,undefined)
 await assert.rejects(confirm(db,old),{status:409})
 const other=copyCheck((await readCopyEvidence(db)).current.get('different'))
 assert.equal(other.action,undefined)
 await assert.rejects(confirm(db,{...other,action:'separate-copy',revision:'fake'}),{status:409})
})

test('confirming a distinct scan keeps the listing and all source evidence intact',async t=>{
 const db=await setup(t)
 const original=await db.execute('SELECT * FROM marketplace_copy_evidence')
 const item=await readCheck(db)
 await assert.rejects(confirm(db,{...item,key:item.key+'0'}),{status:409})
 await assert.rejects(confirm(db,{...item,cardId:'listed'}),{status:409})
 await confirm(db,item)
 await assert.rejects(confirm(db,item),{status:409})
 const {current,confirmed}=await readCopyEvidence(db,'other')
 assert.equal(current.size,0)
 assert.deepEqual([...confirmed],['110000000001'])
 const all=(await readCopyEvidence(db)).current
 assert.equal(all.has('other'),false)
 assert.equal(all.get('listed').state,'active')
 assert.equal(all.get('different').state,'review')
 assert.deepEqual((await db.execute('SELECT * FROM marketplace_copy_evidence')).rows,original.rows)
 assert.equal((await pendingTasks(db)).length,1)
 const listings=[{Title:'Card',ItemID:'110000000001',SKU:'other'},{Title:'Card',ItemID:'110000000002'}]
 assert.deepEqual(exactListingConflicts(listings,'Card','other','scan',[...confirmed]).map(m=>[m.id,m.sameCopy]),[
  ['110000000001',true],['110000000002',false]
 ])
})

test('changed evidence, another item or a real marketplace state still blocks a listing',async t=>{
 const db=await setup(t)
 const item=await readCheck(db)
 await confirm(db,item)
 for(const state of ['active','sold','scheduled']){
  await db.execute({sql:"UPDATE marketplace_copy_evidence SET state=? WHERE card_id='other' AND marketplace='ebay'",args:[state]})
  const {current,confirmed}=await readCopyEvidence(db,'other')
  assert.equal(current.get('other').state,state)
  assert.equal(confirmed.size,0)
  await assert.rejects(confirm(db,item),{status:409})
 }
 await db.execute("UPDATE marketplace_copy_evidence SET state='review',item_id='110000000003' WHERE card_id='other'")
 assert.equal((await readCheck(db)).action,'separate-copy')
 await db.execute("UPDATE marketplace_copy_evidence SET item_id='110000000001',note='Check serial before confirming another copy.' WHERE card_id='other'")
 assert.equal((await readCheck(db)).action,undefined)
 await assert.rejects(confirm(db,item),{status:409})
})
