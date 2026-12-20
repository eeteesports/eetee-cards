import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@libsql/client'
import {feeProblem,capacityProblem} from '../lib/readyPublication.mjs'
import {enqueue,runJobs,returnToReady,reserveCapacity,recoverJobs} from '../lib/readyJobs.mjs'
import {listingFeeReport} from '../lib/listingFeeReport.mjs'

const usd=n=>({'#text':String(n),'@_currencyID':'USD'})
const entry=(Name,n,off)=>({Name,Fee:usd(n),PromotionalDiscount:usd(off)})
const report=(n,off,upgrade=0,phase='validation')=>listingFeeReport({Fees:{Fee:[
 entry('InsertionFee',n,off),entry('GalleryPlusFee',upgrade,0),entry('ListingFee',n+upgrade,off)]}},phase)
const account={at:Date.now(),amount:12,quantity:10,ledger:{remaining:{fixed:1,auction:1}}}
const data={format:'fixed',categoryId:'261328',price:6}
const input=id=>({id,terms:{title:id,format:'fixed',ebay:true,bin:'6'},photoHashes:{front:'a'.repeat(64),back:'b'.repeat(64)},acknowledged:[]})
test('validation nets a promotion once, detects upgrades and never discounts a receipt',()=>{
 assert.equal(feeProblem(report(.25,.25)),'')
 assert.match(feeProblem(report(.25,.1)),/0.15/)
 assert.match(feeProblem(report(.25,.25,.3)),/0.30/)
 assert.match(feeProblem(report(.25,.25,0,'publication')),/0.25/)
 assert.equal(feeProblem(report(0,.25,0,'publication')),'')
 assert.ok(feeProblem(listingFeeReport({})))
 assert.ok(capacityProblem({...account,amount:null},data,{count:0,cents:0,fixed:0}))
 assert.ok(capacityProblem({...account,quantity:0},data,{count:0,cents:0,fixed:0}))
 assert.ok(capacityProblem(account,data,{count:1,cents:601,fixed:0}))
})
test('durable handoff, per-card holds, single allocation, no duplicate worker submissions',async t=>{
 const db=createClient({url:'file::memory:'})
 t.after(()=>db.close())
 const body={confirmed:true,items:['one','two','three','four'].map(input)}
 await assert.rejects(enqueue(db,{...body,confirmed:false}))
 const {batch,accepted}=await enqueue(db,body)
 assert.equal(accepted.length,4)
 assert.deepEqual((await enqueue(db,body)).accepted,[])
 const calls=[]
 async function run(input,job){
  calls.push(input.id)
  if(input.id==='three')throw Object.assign(Error('Match'),{duplicates:[{id:'123456789'}],status:422})
  if(input.id==='four')throw Object.assign(Error('Timeout'),{uncertain:true,status:409})
  await reserveCapacity(db,job,account,data,report(.25,.25))
  return {status:'published',feeReport:report(0,.25,0,'publication')}
 }
 const first=await runJobs(db,batch,run,{limit:1})
 assert.equal(first.more,true)
 assert.equal(first.summary[0].state,'done')
 const next=await runJobs(db,batch,run)
 assert.deepEqual(next.summary.map(i=>i.state),['fee','duplicate','uncertain'])
 assert.equal((await runJobs(db,batch,run)).summary.length,0)
 assert.equal(calls.length,4)
 const job=(await db.execute("SELECT job FROM ready_publications WHERE card_id='two'")).rows[0].job
 await assert.rejects(returnToReady(db,{id:'two',job:'wrong'}))
 await returnToReady(db,{id:'two',job})
 assert.deepEqual((await enqueue(db,body)).accepted,['two','three'])
 await db.execute("UPDATE ready_publications SET state='running',updated=1 WHERE card_id='two'")
 assert.equal(await recoverJobs(db),true)
 assert.equal((await db.execute("SELECT state FROM ready_publications WHERE card_id='two'")).rows[0].state,'review')
})

test('a just-published copy triggers confirmation even before it appears in the seller list',async t=>{
 const {checkRecentReceipts}=await import('../lib/readyJobs.mjs')
 const db=createClient({url:'file::memory:'})
 t.after(()=>db.close())
 const one=input('one'),two=input('two')
 one.terms.title='Player Rookie #30'
 two.terms.title='Player #30 RC'
 const {batch}=await enqueue(db,{confirmed:true,items:[one,two]})
 let adds=0
 const run=async item=>{
  await checkRecentReceipts(db,item,item.acknowledged)
  adds++
  return {status:'published',itemId:String(12345678900+adds),feeReport:report(0,.25,0,'publication')}
 }
 const result=await runJobs(db,batch,run)
 assert.deepEqual(result.summary.map(s=>s.state),['done','duplicate'])
 assert.equal(adds,1)
 two.acknowledged=result.summary[1].matches.map(m=>m.id)
 assert.deepEqual(two.acknowledged,['12345678901'])
 const retry=await enqueue(db,{confirmed:true,items:[two]})
 assert.equal((await runJobs(db,retry.batch,run)).summary[0].state,'done')
 assert.equal(adds,2)
})

test('a fee on the receipt is already published and cannot be released or submitted again',async t=>{
 const db=createClient({url:'file::memory:'})
 t.after(()=>db.close())
 const items=[input('late')]
 const {batch}=await enqueue(db,{confirmed:true,items})
 const result=await runJobs(db,batch,async()=>({status:'published',itemId:'12345678901',feeReport:report(.25,.25,0,'publication')}))
 assert.equal(result.summary[0].state,'receipt')
 assert.match(result.summary[0].message,/0.25/)
 const {job}=(await db.execute('SELECT job FROM ready_publications')).rows[0]
 await assert.rejects(returnToReady(db,{id:'late',job}))
 assert.deepEqual((await enqueue(db,{confirmed:true,items})).accepted,[])
})
