import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {createClient} from '@libsql/client'
import {giftVersion,recordInventoryDisposition} from '../lib/inventoryDisposition.mjs'
import {effectiveOwnership} from '../lib/inventoryLookup.mjs'

const copy={sourceId:'scanner',copyId:'one'}
const id=createHash('sha256').update(copy.copyId).digest('hex').slice(0,16)
async function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'gift-test-'))
  const db=createClient({url:'file:'+join(dir,'test.db')})
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  await db.batch([
    'CREATE TABLE inventory_lookup_copies(source_id TEXT,copy_id TEXT,data TEXT)',
    'CREATE TABLE storefront_copy_locks(copy_id TEXT PRIMARY KEY,order_id TEXT,status TEXT)',
    'CREATE TABLE marketplace_listing_drafts(card_id TEXT,status TEXT,verified TEXT,revision INTEGER,updated_at INTEGER)',
    'CREATE TABLE ready_decisions(card_id TEXT,kind TEXT)',
    `INSERT INTO inventory_lookup_copies VALUES('scanner','one','{"ownership":"owned","publicId":"${id}"}')`,
    "INSERT INTO storefront_copy_locks VALUES('another','owner-inventory:older','gifted')",
    `INSERT INTO marketplace_listing_drafts VALUES('${id}','verified','yes',1,0)`,
  ],'write')
  const save=(input,bundles=new Set(),singles=new Set())=>recordInventoryDisposition(db,{...copy,...input},bundles,singles)
  const result=await save({status:'gifted'})
  const lock=async()=> (await db.execute({sql:'SELECT * FROM storefront_copy_locks WHERE copy_id=?',args:[id]})).rows[0]
  assert.ok(result.giftVersion)
  assert.equal(result.giftVersion,giftVersion(await lock()))
  return {db,save,lock,undo:{status:'owned',giftVersion:result.giftVersion}}
}

test('undo a manual gift only for this copy, keeping holds and drafts withdrawn',async t=>{
  const {db,lock,save,undo}=await setup(t)
  assert.equal(effectiveOwnership('owned',(await lock()).status),'gifted')
  await db.execute(`INSERT INTO ready_decisions VALUES('${id}','hold')`)
  assert.deepEqual(await save(undo),{status:'owned'})
  assert.equal(await lock(),undefined)
  assert.equal(effectiveOwnership('owned',(await lock())?.status),'owned')
  assert.equal((await db.execute('SELECT status FROM marketplace_listing_drafts')).rows[0].status,'withdrawn')
  assert.equal((await db.execute('SELECT kind FROM ready_decisions')).rows[0].kind,'hold')
  assert.equal((await db.execute('SELECT copy_id FROM storefront_copy_locks')).rows[0].copy_id,'another')
  await assert.rejects(save(undo),{status:409})
})

test('stale or missing gift version, other source and changed ownership cannot undo',async t=>{
  const {db,save,lock,undo}=await setup(t)
  await assert.rejects(save({status:'owned'}),{status:409})
  await assert.rejects(save({...undo,sourceId:'another'}),{status:404})
  for (const status of ['sold','held','marketplace','gifted']) {
    await db.execute({sql:"UPDATE storefront_copy_locks SET status=?,order_id='owner-inventory:newer' WHERE copy_id=?",args:[status,id]})
    await assert.rejects(save(undo),{status:409})
    assert.equal((await lock()).status,status)
  }
  const current=giftVersion(await lock())
  await db.execute(`UPDATE inventory_lookup_copies SET data='{"ownership":"sold"}'`)
  await assert.rejects(save({...undo,giftVersion:current}),{status:409})
  assert.equal(giftVersion({status:'gifted',order_id:'listing:123'}),null)
})

test('restoring never reopens a bundle, public catalog item or pending marketplace listing',async t=>{
  const {db,save,lock,undo}=await setup(t)
  await assert.rejects(save(undo,new Set([id])),{status:409})
  await assert.rejects(save(undo,new Set(),new Set([id])),{status:409})
  await db.execute(`INSERT INTO ready_decisions VALUES('${id}','site')`)
  await assert.rejects(save(undo),{status:409})
  await db.execute("UPDATE ready_decisions SET kind='reopened'")
  for (const status of ['published','publishing','uncertain']) {
    await db.execute({sql:'UPDATE marketplace_listing_drafts SET status=?',args:[status]})
    await assert.rejects(save(undo),{status:409})
    assert.equal((await lock()).status,'gifted')
  }
})
