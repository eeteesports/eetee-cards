import 'server-only'
import {sellerToken} from './listingEbay'
import {lineCardCount} from './salesRollup.mjs'

const endpoint='https://api.ebay.com/sell/fulfillment/v1/order'
const day=86400000
const eastern=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const unfulfilled=new Set(['NOT_STARTED','IN_PROGRESS'])
const money=value=>({value:Number.isFinite(Number(value?.value))?Number(value.value):null,currency:value?.currency||'USD'})

async function getOrders(token,filter) {
 const orders=[]
 for(let offset=0;offset<5000;offset+=200){
  const params=new URLSearchParams({filter,limit:'200',offset:String(offset)})
  const response=await fetch(endpoint+'?'+params,{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(12000)})
  if(!response.ok)throw Error('eBay order data unavailable.')
  const data=await response.json()
  if(!Array.isArray(data.orders)&&data.total!==0)throw Error('Incomplete eBay order data.')
  orders.push(...(data.orders||[]))
  if(!data.next)return orders
 }
 throw Error('Too many orders to verify a complete dashboard.')
}

function cleanOrder(order) {
 const paid=['PAID','PARTIALLY_REFUNDED'].includes(order.orderPaymentStatus)
 const canceled=order.cancelStatus?.cancelState==='CANCELED'
 const pendingCancel=order.cancelStatus?.cancelState==='IN_PROGRESS'
 const destination=order.fulfillmentStartInstructions?.find(item=>item.shippingStep?.shipTo)?.shippingStep?.shipTo?.contactAddress
 const shippingDue=(order.lineItems||[]).flatMap(item=>item.lineItemFulfillmentInstructions?.shipByDate||[]).sort()[0]||null
 return {
  id:order.orderId,createdAt:order.creationDate,paid,canceled,pendingCancel,
  fulfilled:order.orderFulfillmentStatus==='FULFILLED',
  toShip:paid&&!canceled&&!pendingCancel&&unfulfilled.has(order.orderFulfillmentStatus),
  due:shippingDue,country:destination?.countryCode?.toUpperCase()||null,state:destination?.stateOrProvince||null,
  total:money(order.pricingSummary?.priceSubtotal),
  items:(order.lineItems||[]).map(item=>({title:item.title,quantity:item.quantity}))
 }
}

let cached=null
let inFlight=null
export async function sellerOrders(){
 if(cached&&Date.now()-cached.loadedAt<60000)return cached
 if(inFlight)return inFlight
 inFlight=(async()=>{
  const now=Date.now(),token=await sellerToken()
  const [recent,open]=await Promise.all([
   getOrders(token,'creationdate:['+new Date(now-89*day).toISOString()+'..]'),
   getOrders(token,'orderfulfillmentstatus:{NOT_STARTED|IN_PROGRESS}')
  ])
  const range=Array.from({length:14},(_,i)=>({date:eastern.format(now-(13-i)*day),count:0,subtotal:0}))
  const byDate=new Map(range.map(item=>[item.date,item]))
  for(const raw of recent){
   const order=cleanOrder(raw)
   if(!order.createdAt||!order.paid||order.canceled)continue
   const bucket=byDate.get(eastern.format(new Date(order.createdAt)))
   if(bucket){
    bucket.count++
    if(order.total.currency==='USD')bucket.subtotal+=(order.total.value||0)
   }
  }
  const queue=new Map()
  for(const order of [...recent,...open].map(cleanOrder))if(order.id)queue.set(order.id,order)
  const coverageStart=new Date(now-89*day).toISOString()
  const dashboardOrders=[...queue.values()].filter(order=>order.createdAt>=coverageStart).map(order=>{
   const count=order.items.reduce((total,item)=>{
    const result=lineCardCount(item)
    return {cards:total.cards+result.cards,unmeasured:total.unmeasured+result.unmeasured}
   },{cards:0,unmeasured:0})
   return {createdAt:order.createdAt,paid:order.paid,canceled:order.canceled,country:order.country,state:order.state,...count}
  })
  cached={
   loadedAt:Date.now(),
   toShip:[...queue.values()].filter(order=>order.toShip).sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')),
   cancellationRequests:[...queue.values()].filter(order=>order.pendingCancel).length,
   recent:[...queue.values()].sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,50),
   range,dashboardOrders,coverageStart
  }
  return cached
 })()
 try{return await inFlight}finally{inFlight=null}
}
