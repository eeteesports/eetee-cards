import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@libsql/client'
import {randomUUID} from 'node:crypto'
import {captureStore} from '../lib/captureStore.mjs'
import {captureIntake} from '../lib/captureIntake.mjs'
import {cardEditMap} from '../lib/cardEdits.mjs'

test('batch refresh uses only SELECT for new and existing databases',async()=>{
 const db=createClient({url:'file::memory:'})
 const read={execute:q=>{
   assert.match(typeof q==='string'?q:q.sql,/^SELECT/i)
   return db.execute(q)
 }}
 try{
  const store=captureStore(read), intake=captureIntake(read)
  assert.deepEqual(await store.list(),[])
  assert.deepEqual(await intake.list(),[])
  assert.equal((await cardEditMap(read)).size,0)
  const id=randomUUID()
  await captureStore(db).create({id,name:'Saved session',hints:''})
  await db.execute('CREATE TABLE storefront_card_edits(card_id TEXT,data TEXT,revision INTEGER)')
  await db.execute("INSERT INTO storefront_card_edits VALUES ('a','{}',2)")
  assert.equal((await store.list())[0].id,id)
  assert.deepEqual(await intake.list(),[])
  assert.equal((await cardEditMap(read)).get('a').revision,2)
 }finally{db.close()}
})
