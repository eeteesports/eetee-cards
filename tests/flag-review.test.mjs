import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createClient} from '@libsql/client'
import {flagItem,flagCopies,saveFlag} from '../lib/flagReview.mjs'
import {finishIndex,finishList,matchingFinish,flagQuestions} from '../lib/flagFields.mjs'
import {processingCount,flaggedCount,readyCount,excludeListedCopies} from '../lib/workflowCounts.mjs'
import {cardEditMap,initializeCardEdits} from '../lib/cardEdits.mjs'
import {intakeReceiptSchema} from '../lib/captureIntake.mjs'

const catalog=finishIndex(JSON.parse(await readFile(new URL('../lib/releaseFinishes.json',import.meta.url))))
const chrome={year:'2026',set:'Topps Chrome',brand:'Topps',sport:'Football'}
test('parallel options require the exact season, product and sport',()=>{
 const fb=finishList(catalog,chrome)
 assert.ok(fb.names.includes('Football Leather Refractor'))
 assert.ok(!fb.names.includes('Baseball Seams Refractor'))
 assert.equal(matchingFinish(fb,'refractor'),'Refractor')
 assert.equal(matchingFinish(fb,'Silver Prizm'),'')
 assert.equal(finishList(catalog,{...chrome,set:'Chrome'}),fb)
 assert.equal(finishList(catalog,{...chrome,sport:'American Football'}),fb)
 assert.equal(finishList(catalog,{...chrome,set:'Topps Chrome Sapphire'}),null)
 assert.equal(finishList(catalog,{...chrome,year:'1998'}),null)
 assert.equal(finishList(catalog,{...chrome,sport:''}),null)
 assert.ok(finishList(catalog,{...chrome,set:'Chrome Update',sport:'Baseball'}).names.includes('Baseball Seams Refractor'))
 assert.ok(finishList(catalog,{year:'2025',set:'Select',brand:'Panini',sport:'Football'}).names.includes('Black and Green Prizm Shock'))
 assert.ok(finishList(catalog,{year:'2024–25',set:'Donruss Optic',brand:'Panini',sport:'Basketball'}).names.includes('Holo'))
})

async function setup(t,{legacy=false,review={},copy={}}={}) {
 const folder=await mkdtemp(path.join(tmpdir(),'flag-review-'))
 const db=createClient({url:'file:'+path.join(folder,'test.db')})
 t.after(async()=>{db.close();await rm(folder,{recursive:true,force:true})})
 const pair={id:'p',front:'f',back:'b'}
 const session={id:'s',name:'Test',cards:[pair]}
 const record={id:'copy',publicId:'card',player:'Test Player',number:'3',season:'2026',
   brand:'Topps',set:'Chrome',teams:['Team A'],sport:'Football',ownership:'pending',
   images:{front:'first',back:'second'},parallel:'',...copy}
 const data={sessionId:'s',captureId:'p',front:'f',back:'b',player:record.player,number:'3',
  issue:'Verify the pictured parallel against the release before pricing.',
  identity:{finish:'uncertain',parallel:'Refractor',pair:true},...review}
 const table=legacy?'capture_review_copies':'capture_recognition_jobs'
 await initializeCardEdits(db)
 await db.batch([
   'CREATE TABLE capture_sessions(id TEXT,status TEXT,manifest TEXT)',
   'CREATE TABLE inventory_lookup_copies(source_id TEXT,copy_id TEXT,data TEXT)',
   'CREATE TABLE capture_recognition_jobs(copy_id TEXT,status TEXT,data TEXT)',
   'CREATE TABLE capture_review_copies(copy_id TEXT,data TEXT)',
   'CREATE TABLE storefront_copy_locks(copy_id TEXT,status TEXT)',
   intakeReceiptSchema,
   {sql:"INSERT INTO capture_sessions VALUES ('s','ready',?)",args:[JSON.stringify(session.cards)]},
   {sql:"INSERT INTO inventory_lookup_copies VALUES ('web-capture','copy',?)",args:[JSON.stringify(record)]},
   {sql:"INSERT INTO "+table+" VALUES ('copy',"+(legacy?'':"'complete',")+"?)",args:[JSON.stringify(data)]},
 ],'write')
 const item=flagItem(session,{...data,copyId:'copy'},(await flagCopies(db,['copy'])).get('copy'),await cardEditMap(db),[])
 const save=(values={},checks={})=>saveFlag(db,{copyId:item.copyId,revision:item.revision,values:{...item.values,...values},checks})
 const read=async table=>JSON.parse((await db.execute('SELECT data FROM '+table)).rows[0].data)
 return {db,item,save,review:()=>read(table),copy:()=>read('inventory_lookup_copies')}
}

test('one unchanged candidate resolves its flag, admits its own copy and preserves evidence',async t=>{
 const f=await setup(t)
 assert.equal(f.item.values.parallel,'Refractor')
 assert.deepEqual(f.item.questions.fields,['parallel'])
 assert.equal((await f.save()).disposition,'Pricing research')
 const r=await f.review()
 assert.equal(r.issue,null)
 assert.equal(r.identity.finish,'parallel')
 assert.equal(r.resolution.originalIdentity.finish,'uncertain')
 assert.deepEqual(r.resolution.fields,['parallel'])
 assert.equal((await f.copy()).ownership,'owned')
 assert.deepEqual((await cardEditMap(f.db)).get('card').data,{parallel:'Refractor'})
 const receipt=(await f.db.execute('SELECT * FROM capture_intake_receipts')).rows[0]
 assert.deepEqual([receipt.card_id,receipt.copy_id,receipt.status],['p','copy','imported'])
 await assert.rejects(f.save({parallel:'Base'}),/changed/)
 assert.equal((await f.db.execute('SELECT * FROM storefront_card_edit_history')).rows.length,1)
})
test('Base, prior editor values, old review rows and linked receipts survive',async t=>{
 const f=await setup(t,{legacy:true,copy:{ownership:'owned',listingType:'Bundle'}})
 await f.db.execute("INSERT INTO capture_intake_receipts VALUES ('s','p','f','b','linked_existing','copy','Original',1)")
 await f.save({parallel:'Base'})
 assert.equal((await f.review()).identity.finish,'base')
 assert.equal((await f.review()).disposition,'Bundle')
 assert.equal((await f.copy()).parallel,'')
 assert.equal((await f.db.execute('SELECT status FROM capture_intake_receipts')).rows[0].status,'linked_existing')
})
test('checklist, player, card number, team and serial can be corrected together',async t=>{
 const f=await setup(t,{review:{issue:'Confirm this exact card against its release checklist.'},copy:{serial:'07/50'}})
 assert.ok(f.item.questions.fields.includes('teams'))
 assert.equal(f.item.values.printRun,'50')
 await assert.rejects(f.save({serial:'51'}),/print run/)
 await f.save({player:'New Player',number:'#AC-21',teams:'A / B',serial:'02',printRun:'10',parallel:'Blue Refractor'})
 const c=await f.copy()
 assert.deepEqual([c.player,c.number,c.teams,c.serial,c.printRun],['New Player','AC-21',['A','B'],'02',10])
 assert.equal((await f.review()).identity.team,'A / B')
})
test('pairing and quality checks cannot be bypassed with a metadata change',async t=>{
 const f=await setup(t,{review:{issue:'Verify the front and back show the same card.',identity:{pair:false,observedIssue:'severe glare'}}})
 await assert.rejects(f.save({parallel:'Base'}),/both photos/)
 await assert.rejects(f.save({parallel:'Base'},{pair:true}),/usable/)
 await assert.rejects(f.save({parallel:''},{pair:true,photo:true}),/finish|parallel/)
 assert.ok((await f.review()).issue)
 await f.save({parallel:'Base'},{pair:true,photo:true})
 assert.equal((await f.review()).issue,null)
})
test('reject stale edits, unrelated fields and reassigned receipts without changes',async t=>{
 const f=await setup(t)
 await assert.rejects(f.save({ownership:'sold'}),/Invalid card fields/)
 await f.db.execute("INSERT INTO capture_intake_receipts VALUES ('s','p','f','b','linked_existing','elsewhere','Original',1)")
 await assert.rejects(f.save(),/changed/)
 await f.db.execute("DELETE FROM capture_intake_receipts")
 await f.db.execute("INSERT INTO storefront_card_edits VALUES ('card','{}',2)")
 await assert.rejects(f.save(),/changed/)
 assert.equal((await f.copy()).ownership,'pending')
 assert.ok((await f.review()).issue)
})
test('if the receipt fails, no partial edit or approval persists',async t=>{
 const f=await setup(t)
 await f.db.execute("CREATE TRIGGER abort_receipt BEFORE INSERT ON capture_intake_receipts BEGIN SELECT RAISE(ABORT,'write failed'); END")
 await assert.rejects(f.save(),/write failed/)
 assert.equal((await cardEditMap(f.db)).size,0)
 assert.equal((await f.copy()).ownership,'pending')
 assert.ok((await f.review()).issue)
})
test('duplicates and sold cards cannot be admitted through a flag',async t=>{
 const f=await setup(t,{review:{hasInventory:false}})
 assert.equal(f.item.unavailable,true)
 const g=await setup(t)
 await g.db.execute("INSERT INTO storefront_copy_locks VALUES ('card','sold')")
 await assert.rejects(g.save(),/reserved or sold/)
 assert.ok((await g.review()).issue)
})
test('team, number and player questions appear independently',()=>{
 const facts={year:'2025',brand:'Topps',set:'Test',player:'Name',number:'27'}
 for(const [issue,field] of [['Check the team','teams'],['Confirm player','player'],['Check card number','number']])
  assert.deepEqual(flagQuestions({issue},facts).fields,[field])
})
test('badges count copies once and exclude open, finished and blocked listing rows',()=>{
 const session={cards:'abcdefg'.split('').map(id=>({id}))}
 const receipts=[{card_id:'a',status:'imported'},{card_id:'b',status:'linked_existing'}]
 const reviews=[{captureId:'a',disposition:'Single'},{captureId:'c',issue:'question'},{captureId:'d',disposition:'Bundle'},{captureId:'e',disposition:'Hold'}]
 assert.equal(processingCount(session,receipts,reviews),2)
 assert.equal(processingCount({...session,status:'capturing'},receipts,reviews),0)
 assert.equal(flaggedCount([{cardId:'a'},{cardId:'b'}],[{cardId:'a'},{cardId:'c'},{cardId:'c'}]),3)
 assert.equal(readyCount(['published','blocked','uncertain','publishing','draft','verified','needs_review'].map((status,id)=>({status,id})).concat({id:8,externalListing:{}})),3)
})
test('special attributes require a real decision and preserve separate signature and memorabilia facts',async t=>{
 const f=await setup(t,{review:{issue:'Confirm grading, signature or memorabilia details before pricing.',
   identity:{pair:true,finish:'base',autographed:true,graded:false,relic:null}}})
 await assert.rejects(f.save(),/memorabilia/)
 await f.save({memorabilia:'no'})
 const c=await f.copy()
 assert.equal(c.autograph,true)
 assert.equal(c.memorabilia,false)
 assert.equal((await f.review()).issue,null)
})

test('Ready and its badge exclude the same exact copies on eBay, even before sync',async()=>{
 const cards=['active','scheduled','similar','local','synced','blocked','published'].map(id=>({
   id,copyId:'physical-'+id,status:['blocked','published'].includes(id)?id:'needs_review',
   externalListing:id==='synced'?{state:'active'}:null,
 }))
 const conflicts=async(_,id,card)=>card.copyId==='physical-local'?[]:[{sameCopy:['active','scheduled'].includes(id)}]
 const full=await excludeListedCopies(cards,conflicts)
 const summary=await excludeListedCopies(cards,conflicts,true)
 assert.deepEqual(summary,full)
 assert.equal(readyCount(summary),2)
 assert.equal(readyCount(await excludeListedCopies(cards,async()=>{throw Error('offline')},true)),4)
})

test('product names on inserts select a verified list for that season only',()=>{
 const insert={...chrome,brand:'Topps Chrome',set:'Instinct',family:'Instinct'}
 const entry=finishList(catalog,insert)
 assert.equal(finishList(catalog,{...chrome,family:'Instinct'}),entry)
 assert.equal(finishList(catalog,{...insert,year:'2025'}),null)
 assert.ok(entry.names.includes('Refractor') && !entry.names.includes('Football Leather Refractor'))
 assert.equal(finishList(catalog,{...chrome,year:'2025',brand:'Panini Select',set:'Select Football'}).release,'2025 Panini Select Football')
 assert.ok(finishList(catalog,{...chrome,year:'2025-26',set:'Stadium Club Chrome',sport:'Basketball'}).names.includes('Purple Refractor'))
 assert.ok(finishList(catalog,{...chrome,set:'Flagship Football'}).names.includes('Rainbow Foil'))
 for(const row of catalog.values()) {
   assert.equal(new Set(row.names).size,row.names.length)
   assert.ok(row.names.every(n=>n && !/[–—-]$| 1$/.test(n)))
 }
})

test('FrozenFractors keep each exact /0 stamp and a separate run of five across review and listing',async t=>{
 const {initialListing}=await import('../lib/listingDraft.mjs')
 const {cardBadges}=await import('../lib/cardBadges.mjs')
 const fb=finishList(catalog,{...chrome,year:'2025'})
 assert.equal(matchingFinish(fb,'Frozenfractor'),'FrozenFractor')
 for (const n of [1,2,3,4,5]) {
  const serial='-'+n+'/0'
  const f=await setup(t,{copy:{parallel:'FrozenFractor',serial:n===2?'−2 / 0':serial,printRun:0}})
  assert.equal(f.item.values.serial,serial)
  assert.equal(f.item.values.printRun,'5')
  assert.ok(f.item.questions.fields.includes('serial'))
  await f.save()
  const c=await f.copy(),review=await f.review()
  assert.equal(c.serial,serial)
  assert.equal(c.printRun,5)
  assert.equal(review.identity.serial,serial)
  assert.equal(review.identity.printRun,5)
  assert.equal(review.issue,null)
  const edit=(await cardEditMap(f.db)).get('card').data
  assert.equal(edit.serial,serial)
  assert.equal(edit.printRun,5)
  const draft=initialListing({capture:review,metadata:{...c,year:c.season,printRun:null}})
  assert.ok(draft.title.includes(serial))
  assert.equal(draft.attributes['Serial Number'],serial)
  assert.equal(draft.attributes['Print Run'],'5')
  assert.ok(cardBadges(c).some(b=>b.label==='SN '+serial))
 }
})
test('a switched parallel requires the actual stamp and cannot convert an ordinary 5/5',async t=>{
 const f=await setup(t,{copy:{serial:'5/5'}})
 assert.equal(f.item.values.serial,'5')
 for(const serial of ['5','5/5','5/0','-6/0','-5/5','-0/0','-1/1','']) {
  await assert.rejects(f.save({parallel:'FrozenFractor',serial}),e=>e.status===400 && /stamp/.test(e.message))
 }
 await assert.rejects(f.save({parallel:'FrozenFractor',serial:'-5/0',printRun:'55'}),/print run is 5/)
 assert.equal((await f.copy()).serial,'5/5')
 assert.ok((await f.review()).issue)
 await f.save({parallel:'FrozenFractor',serial:'-5/0',printRun:'5'})
 assert.equal((await f.copy()).serial,'-5/0')
})
test('selecting FrozenFractor adds the run on a previously unnumbered card and keeps ordinary validation strict',async t=>{
 const f=await setup(t)
 for(const [serial,printRun] of [['-5/0','5'],['-5','5'],['5','0'],['0','5'],['6','5']]){
  await assert.rejects(f.save({parallel:'Gold Refractor',serial,printRun}),e=>e.status===400)
 }
 await f.save({parallel:'Frozenfractor',serial:'-1/0'})
 assert.equal((await f.copy()).printRun,5)
 assert.equal((await f.copy()).serial,'-1/0')
})
