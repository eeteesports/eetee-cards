import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@libsql/client'
import {schema,monitoredTables,screenChanges,activity,latestTask} from '../lib/capacity.mjs'
async function fixture(t){
 const db=createClient({url:'file::memory:'})
 t.after(()=>db.close())
 await db.batch([...monitoredTables.map(n=>'CREATE TABLE '+n+' (copy_id TEXT PRIMARY KEY,data TEXT)'),
 'CREATE TABLE owner_card_tasks(id TEXT, status TEXT,updated_at INTEGER)',
 'CREATE TABLE owner_image_screenings(card_id TEXT,side TEXT,result TEXT)',
 'CREATE TABLE inventory_intake_evidence(copy_id TEXT,data TEXT)',...schema],'write')
 await db.batch(schema,'write')
 return db
}
test('repeated idle polls read only a marker; change, deploy, and timed reconciliation recheck',async t=>{
 const db=await fixture(t)
 let n=0
 const poll=(time=100,release='one')=>screenChanges(db,async()=>{n++;return {more:false}},time,release)
 for(let i=0;i<100;i++)await poll()
 assert.equal(n,1)
 await db.execute("INSERT INTO inventory_lookup_copies VALUES('a','{}')")
 await poll()
 await db.execute(`UPDATE inventory_lookup_copies SET data='{"player":"new"}'`)
 await poll()
 assert.equal(n,2)
 await db.execute(`UPDATE inventory_lookup_copies SET data='{"images":{"front":"hash"}}'`)
 await poll()
 await db.execute("INSERT INTO storefront_image_current VALUES('a','{}')")
 await poll();await poll(101,'two');await poll(21600101,'two')
 assert.equal(n,6)
 assert.equal((await activity(db)).inventory,4)
})
test('partial passes, concurrent edits and failed scans stay retryable',async t=>{
 const db=await fixture(t)
 await screenChanges(db,async()=>({more:true}))
 await assert.rejects(screenChanges(db,async()=>{throw Error('interrupted')}))
 await screenChanges(db,async()=>{await db.execute("INSERT INTO inventory_lookup_copies VALUES('a','{}')");return {more:false}})
 assert.equal((await activity(db)).screened,-1)
 await screenChanges(db,async()=>({more:false}))
 assert.equal((await activity(db)).screened,1)
})
test('all inventory inputs invalidate the snapshot, only image inputs require screening',async t=>{
 const db=await fixture(t)
 for(const table of monitoredTables){
  await db.execute("INSERT INTO "+table+" VALUES('k','{}')")
  await db.execute("DELETE FROM "+table)
 }
 assert.equal((await activity(db)).inventory,16)
 assert.equal((await activity(db)).images,4)
 assert.equal(await latestTask(db),null)
 await db.execute("INSERT INTO owner_card_tasks VALUES('a','completed',1),('b','completed',5),('c','queued',7)")
 assert.equal((await latestTask(db)).id,'b')
})
