'use client'

import {useState} from 'react'
import {useOwnerQueue} from './useOwnerQueue'
import styles from './WorkflowQueues.module.css'

const ordersUrl='https://www.ebay.com/sh/ord/?filter=status:ALL_ORDERS'
const shippingUrl='https://www.ebay.com/sh/ord/?filter=status:AWAITING_SHIPMENT'
const money=(n,code='USD')=>new Intl.NumberFormat('en-US',{style:'currency',currency:code}).format(n)
function orderLink(order){return 'https://www.ebay.com/mesh/ord/details?orderid='+encodeURIComponent(order.id)}
function orderStatus(order){return order.canceled?'Canceled':order.pendingCancel?'Cancellation requested':order.fulfilled?'Shipped':order.toShip?'Ready to ship':order.paid?'Paid':'Awaiting payment'}
function date(value){return value?new Date(value).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'America/New_York'}):'—'}
function Trend({range}){
 const last=range.slice(-7),previous=range.slice(0,-7),max=Math.max(1,...last.map(day=>day.count))
 const count=last.reduce((sum,day)=>sum+day.count,0),prior=previous.reduce((sum,day)=>sum+day.count,0)
 const subtotal=last.reduce((sum,day)=>sum+day.subtotal,0)
 return <section className={styles.panel}>
  <h2>Sales over the last 7 days</h2>
  <p><strong>{count} paid {count===1?'order':'orders'}</strong> · {prior} the prior week</p>
  <p>{money(subtotal)} item subtotal</p>
  <div className={styles.trend} aria-label="Paid orders by day">
   {last.map(day=><div key={day.date} className={styles.trendDay} title={day.date+' · '+day.count+' paid orders'}>
    <span>{day.count}</span><i style={{height:Math.max(3,day.count/max*48)}} aria-hidden="true"/><small>{date(day.date+'T12:00:00Z')}</small>
   </div>)}
  </div>
 </section>
}
export default function ActiveOrders({view,onView}){
 const {data,loading,error,refresh}=useOwnerQueue('/api/admin/orders')
 const rows=view==='shipping'?data?.toShip:data?.recent
 const [limit,setLimit]=useState(15)
 return <>
  <div className={styles.sellerOverview}>
   <section className={styles.panel}><h2>Shipping</h2>
    <p>{data?<><strong>{data.toShip.length}</strong> paid {data.toShip.length===1?'order':'orders'} to ship</>:loading?'Checking for paid orders…':'Check shipping in Seller Hub.'}</p>
    <div className={styles.actions}>
     {data&&<button onClick={()=>onView('shipping')}>View orders to ship</button>}
     <a href={shippingUrl} target="_blank" rel="noreferrer">Open shipping labels in Seller Hub</a>
    </div>
    {data?.cancellationRequests>0&&<p>{data.cancellationRequests} cancellation {data.cancellationRequests===1?'request':'requests'} to review.</p>}
   </section>
   {data&&<Trend range={data.range}/>}
  </div>
  {error&&<p role="status" className={styles.error}>{error} <button onClick={refresh}>Retry orders</button></p>}
  {view!=='listings'&&<section className={styles.panel}>
   <header className={styles.batchHeader}><h2>{view==='shipping'?'Orders to ship':'Recent orders'}</h2><a href={view==='shipping'?shippingUrl:ordersUrl} target="_blank" rel="noreferrer">Open on eBay</a></header>
   {!data&&loading&&<p role="status">Loading orders…</p>}
   {rows&&rows.length===0&&<p>No orders in this view.</p>}
   {rows?.length>0&&<div className={styles.ordersTable}><table><thead><tr><th>Order</th><th>Items</th><th>Order status</th><th>Ship by</th><th>Item subtotal</th></tr></thead>
    <tbody>{rows.slice(0,limit).map(o=><tr key={o.id}>
     <td><a href={orderLink(o)} target="_blank" rel="noreferrer">{o.id}</a><small>{date(o.createdAt)}</small></td>
     <td>{o.items.map((item,index)=><div key={index}>{item.quantity>1?item.quantity+' × ':''}{item.title}</div>)}</td>
     <td>{orderStatus(o)}</td><td>{o.toShip?date(o.due):'—'}</td><td>{o.total.value==null?'—':money(o.total.value,o.total.currency)}</td>
    </tr>)}</tbody></table></div>}
   {rows?.length>limit&&<button onClick={()=>setLimit(limit+15)}>Show more orders</button>}
  </section>}
 </>
}
