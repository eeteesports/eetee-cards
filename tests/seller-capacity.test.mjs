import {test} from 'node:test'
import assert from 'node:assert/strict'
import {monthStart,summarizeLedger,sellerCapacity,feeNotice} from '../lib/sellerCapacity.mjs'
import {listingFeeReport} from '../lib/listingFeeReport.mjs'
const usd=value=>({'#text':String(value),'@_currencyID':'USD'})
const row=(amount=.25,discount=.25,format='fixed',total=amount)=>({
 data:{format,categoryId:'261328'},feeReport:listingFeeReport({Fees:{Fee:[
  {Name:'InsertionFee',Fee:usd(amount),PromotionalDiscount:usd(discount)},
  {Name:'ListingFee',Fee:usd(total),PromotionalDiscount:usd(discount)}
 ]}})
})
const items=['FixedPriceItem','Chinese'].map((ListingType,i)=>({ItemID:String(i),ListingType,PrimaryCategory:{CategoryID:'261328'}}))
const ledger=Array.from({length:325},(_,i)=>({RefNumber:String(i),ItemID:String(+(i>=298)),AccountDetailsEntryType:'FeeInsertion',NetDetailAmount:usd(0)}))
const account={storeLevel:'Basic',ledger:summarizeLedger(ledger,items,'Basic')}
test('count insertion events including repeats, distinguish selling limits, reject partial data',async()=>{
 assert.deepEqual(account.ledger,{count:325,fixed:298,auction:27,paid:0,unknown:0,remaining:{fixed:10702,auction:223}})
 assert.equal(summarizeLedger(ledger,[],'Basic').remaining,null)
 assert.equal(summarizeLedger([{...ledger[0],NetDetailAmount:usd(.25)}],items,'Basic').remaining,null)
 assert.throws(()=>summarizeLedger([...ledger,ledger[0]],items,'Basic'))
 assert.equal(monthStart(Date.parse('2026-12-01T07:59:00Z')),'2026-11-01T07:00:00.000Z')
 const snapshot=await sellerCapacity(async(name,xml)=>{
  if(name==='GetMyeBaySelling')return {Summary:{QuantityLimitRemaining:'4382',AmountLimitRemaining:usd(38450.73)},ActiveList:{PaginationResult:{TotalNumberOfEntries:'474'}}}
  if(name==='GetAccount')return {PaginationResult:{TotalNumberOfPages:2},AccountEntries:{AccountEntry:xml.includes('<PageNumber>1')?ledger.slice(0,200):ledger.slice(200)}}
  return {PaginationResult:{TotalNumberOfPages:1},ItemArray:{Item:items}}
 },async()=>account)
 assert.deepEqual(snapshot.ledger,account.ledger)
 assert.deepEqual([snapshot.active,snapshot.quantity,snapshot.amount],[474,4382,38450.73])
 const unavailable=await sellerCapacity(async()=>{throw Error()},async()=>account)
 assert.equal(unavailable.ledger,null)
 assert.equal(unavailable.quantity,null)
})
test('verify discounts, missing discounts, mixed formats, upgrades and actual receipts',()=>{
 const batch=Array(22).fill(row())
 assert.match(feeNotice(batch,account),/fees \$0.00.*\$5.50 before \$5.50/)
 assert.match(feeNotice([row(.25,0)],account),/fees \$0.00/)
 assert.match(feeNotice([row(0,.25)],null,true),/reported \$0.00/)
 assert.match(feeNotice([row(.25,.25)],null,true),/reported \$0.25/)
 assert.match(feeNotice([row(.25,.25,'fixed',.75)],account),/separately at \$0.50/)
 assert.match(feeNotice([row(),row(),row(.25,.25,'auction')],{storeLevel:'Basic',ledger:{remaining:{fixed:1,auction:1}}}),/fees \$0.25/)
 assert.match(feeNotice([row()],null),/unverified/)
 assert.match(feeNotice([{}],null),/did not return/)
 assert.equal(row('',0).feeReport.entries.length,0)
})
