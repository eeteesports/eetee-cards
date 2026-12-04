import 'server-only'
import {getTurso} from './db'
import {initializeStorefrontOrders} from './storefrontOrders'
import {sellerOrders} from './activeOrders'
import {aggregateDestinations} from './salesRollup.mjs'
import {ebayQueue} from './ebayQueue'
import {listingCopyEvidence} from './listingCopyEvidence'

const localDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
function dayKey(value){
 const date=new Date(value)
 return Number.isFinite(date.getTime())?localDay.format(date):''
}
function startDates(now){
 const date=dayKey(now)
 const monday=new Date(date+'T12:00:00Z')
 monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7)
 return {week:dayKey(monday),month:date.slice(0,7)+'-01'}
}
const totals=orders=>orders.reduce((counts,order)=>({
 orders:counts.orders+1,cards:counts.cards+order.cards,unmeasured:counts.unmeasured+order.unmeasured
}),{orders:0,cards:0,unmeasured:0})

export async function ownerDashboard(){
 const now=Date.now(),db=getTurso(),{week,month}=startDates(now)
 await initializeStorefrontOrders()
 const [inventory,storefront,live,queue,evidence,locks]=await Promise.all([
  db.execute("SELECT copy_id,json_extract(data,'$.ownership') AS ownership,json_extract(data,'$.created') AS added,json_extract(data,'$.publicId') AS public_id FROM inventory_lookup_copies"),
  db.execute("SELECT created_at,manifest,payment FROM storefront_orders WHERE status='paid'"),
  sellerOrders().catch(()=>null),ebayQueue().catch(()=>null),listingCopyEvidence(db),
  db.execute("SELECT copy_id FROM storefront_copy_locks WHERE status='sold'")
 ])
 const ebay=(live?.dashboardOrders||[]).filter(order=>order.paid&&!order.canceled)
 const web=storefront.rows.map(row=>{
  const payment=JSON.parse(row.payment||'{}'), manifest=JSON.parse(row.manifest)
  return {createdAt:Number(row.created_at),paid:true,canceled:false,cards:new Set(manifest.physicalIds||[]).size,unmeasured:0,country:payment.address?.country?.toUpperCase(),state:payment.address?.state}
 })
 const orders=[...ebay,...web]
 const unique=new Map(inventory.rows.map(row=>[row.copy_id,row]))
 const entries=[...unique.values()]
 const soldIds=new Set(locks.rows.map(row=>row.copy_id))
 const batchQueue=queue?.cards.filter(row=>!['blocked','published','publishing','uncertain'].includes(row.status)&&!row.externalListing)
 return {
  inventory:{owned:entries.filter(row=>row.ownership==='owned'&&evidence.get(row.public_id)?.state!=='sold'&&!soldIds.has(row.public_id)&&!soldIds.has(row.copy_id)).length,week:entries.filter(row=>dayKey(row.added)>=week).length,month:entries.filter(row=>dayKey(row.added)>=month).length},
  sales:{month:totals(orders.filter(order=>dayKey(order.createdAt)>=month)),total:totals(orders),ebay:ebay.length,website:web.length,ebaySince:dayKey(live?.coverageStart),
   firstDate:orders.map(order=>dayKey(order.createdAt)).filter(Boolean).sort()[0]||null},
  destinations:aggregateDestinations(orders),
  ready:batchQueue?.length??null,shipping:live?.toShip.length??null,ordersLive:Boolean(live)
 }
}
