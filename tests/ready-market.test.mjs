import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@libsql/client'
import {lookupMarket,priceDisplay,marketEvidence,pricePending,priceChecks,priceKey} from '../lib/readyPricing.mjs'
import {sellerMarket,soldUnitUSD} from '../lib/readySales.mjs'

const card={player:'Test Player',year:'2024-25',brand:'Panini',set:'Donruss Optic',number:'90',parallel:'Blue'}
const title='2024-25 Panini Donruss Optic Test Player Blue #90'
const item=(id,price,source='active')=>({title,price,source,date:new Date().toISOString(),url:'https://www.ebay.com/itm/'+id})
const active=[item(1,1.99),item(2,2.99),item(3,3.99)]

test('a sparse check survives storage without becoming a valuation or a price',async t=>{
 const db=createClient({url:'file::memory:'})
 t.after(()=>db.close())
 const market={own:new Set(['1'])}
 const fetch=async()=>({items:[...active,active[2],{...item(4,5),title:title+' Velocity'}]})
 await pricePending(db,[card],fetch,market)
 const checks=await priceChecks(db,new Set(['ready_price_checks']),[card])
 const {outcome,pricing}=checks.get(priceKey(card))
 assert.equal(outcome,'insufficient')
 assert.equal(pricing.value,null)
 const view=priceDisplay(card,pricing)
 assert.equal(view.suggestedPrice,null)
 assert.match(view.priceBasis,/2 active asking prices · \$2.99–\$3.99/)
 assert.match(view.soldSearch,/LH_Sold=1/)
 assert.equal(view.priceLinks.length,2)
})

test('keep both samples, price from sufficient sales first, retain very wide ranges',async()=>{
 const sold=[item(4,6,'sold'),item(5,8,'sold')]
 const lookup=async items=>priceDisplay(card,await lookupMarket(card,async()=>({items})))
 const both=await lookup([...active,...sold])
 assert.equal(both.suggestedPrice,6.99)
 assert.match(both.priceBasis,/2 eBay sales.*\$6.00–\$8.00.*3 active asking prices.*\$1.99–\$3.99/)
 const one=await lookup([...active,sold[0]])
 assert.equal(one.suggestedPrice,2.99)
 assert.match(one.priceBasis,/1 eBay sale/)
 const wide=await lookup([...active,item(8,100)])
 assert.equal(wide.suggestedPrice,null)
 assert.match(wide.priceBasis,/\$100.00.*median/)
 assert.equal(priceDisplay(card,{comparables:active,checkedAt:Date.now()-8*86400000}).suggestedPrice,null)
 assert.equal((await lookup([item(1,1.65),item(2,2.99),item(3,4.95)])).suggestedPrice,2.99)
})

test('exclude false variants, number collisions, stale sales, self listings and duplicates',()=>{
 const wrong=[' Velocity',' Lazer',' Pigskin',' Preview',' #91',' Update',' X-Factor'].map((suffix,i)=>({...item(i+5,8),title:title+suffix}))
 const matches=marketEvidence(card,[...wrong,...active,{...active[0],url:active[0].url+'?tracking=1'},
  {...item(20,10,'sold'),date:'2020-01-01'},{...item(21,10,'sold'),date:''}],Date.now(),{own:new Set(['2'])})
 assert.deepEqual(matches.map(i=>i.price),[1.99,3.99])
 assert.equal(marketEvidence({...card,number:'25'},[{...active[0],title:title.replace('#90','')}]).length,0)
 assert.equal(marketEvidence({...card,number:'10',graded:true,grader:'PSA',grade:'10'},[{...active[0],title:title.replace('#90','PSA 10')}]).length,0)
})

test('paid sales use item prices only, never expose order details or retain a refunded match',async t=>{
 const order={orderPaymentStatus:'PAID',cancelStatus:{cancelState:'NONE_REQUESTED'},pricingSummary:{total:{value:'22'}}}
 const line={quantity:1,lineItemCost:{currency:'USD',value:'4.49'}}
 const price=soldUnitUSD(order,line)
 assert.equal(price,4.49)
 for(const changes of [{quantity:2},{appliedPromotions:[{}]},{lineItemCost:{currency:'EUR',value:'3'}}])assert.equal(soldUnitUSD(order,{...line,...changes}),null)
 assert.equal(soldUnitUSD({...order,paymentSummary:{refunds:[{}]}},line),null)
 assert.equal(soldUnitUSD({...order,orderPaymentStatus:'PENDING'},line),null)
 const db=createClient({url:'file::memory:'})
 t.after(()=>db.close())
 await db.execute('CREATE TABLE ebay_sales_workspace(id INTEGER,data TEXT)')
 const paid={created:new Date().toISOString(),payment:'PAID',cancellation:'NONE_REQUESTED',lines:[
  {status:'sold',quantity:1,copyCount:1,title,item:'123456789012',soldUnitUSD:price,private:'never share'}]}
 await db.execute({sql:'INSERT INTO ebay_sales_workspace VALUES (1,?)',args:[JSON.stringify({orders:[paid,{...paid,payment:'REFUNDED'}]})]})
 const market=await sellerMarket(db)
 assert.equal(market.sales.length,1)
 assert.doesNotMatch(JSON.stringify(market.sales),/never share/)
 const result=await lookupMarket(card,async()=>{throw Error('offline')},market)
 assert.match(priceDisplay(card,result,market).priceBasis,/paid sale.*\$4.49/)
 assert.equal(priceDisplay(card,result,{sales:[]}).priceBasis,'')
})

test('a single sold match does not suppress the fixed-price listing search',async t=>{
 const previous=global.fetch
 t.after(()=>{global.fetch=previous})
 global.fetch=async url=>{
  if(url.includes('oauth2'))return Response.json({access_token:'fixture',expires_in:3600})
  if(url.includes('item_sales'))return Response.json({itemSales:[{title,itemWebUrl:item(5).url,
   lastSoldPrice:{currency:'USD',value:'8.99'},lastSoldDate:new Date().toISOString()}]})
  return Response.json({itemSummaries:active.map((a,i)=>({title,itemWebUrl:a.url,condition:'Ungraded',
   price:{currency:'USD',value:String(a.price)},buyingOptions:['FIXED_PRICE']}))})
 }
 const result=await lookupMarket(card)
 assert.equal(result.comparables.length,4)
 assert.equal(result.ask,2.99)
})
