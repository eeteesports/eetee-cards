'use client'
import {useEffect,useState} from 'react'
import {feeNotice} from '../lib/sellerCapacity.mjs'

export default function ListingFees({rows,busy,onPending}){
 const [account,setAccount]=useState(null)
 const [refresh,setRefresh]=useState(0)
 useEffect(()=>{
  const controller=new AbortController()
  setAccount(null)
  onPending(true)
  fetch('/api/admin/listings?capacity=1',{cache:'no-store',signal:controller.signal})
   .then(r=>r.ok?r.json():null).catch(()=>null).then(data=>{
    if(controller.signal.aborted)return
    setAccount(data||{})
    onPending(false)
   })
  return ()=>controller.abort()
 },[refresh,onPending])
 if(!account)return <p role="status">Checking eBay selling limits and monthly insertions…</p>
 const {active,quantity,amount,ledger,storeLevel,at}=account
 const over=quantity!=null&&rows.length>quantity||amount!=null&&rows.reduce((a,r)=>a+Math.round(r.data.price*100),0)>Math.round(amount*100)
 return <div aria-live="polite">
  <strong>{feeNotice(rows,account)}</strong>
  <p>{storeLevel&&storeLevel+' Store · '}{active!=null&&active+' active · '}
   {quantity!=null&&quantity.toLocaleString()+' items remaining · '}
   {amount!=null&&amount.toLocaleString('en-US',{style:'currency',currency:'USD'})+' selling capacity remaining'}
   {amount==null&&quantity==null&&'Selling limits unavailable'}</p>
  {over&&<p role="alert">Selection exceeds eBay’s remaining selling limit. Reduce your selection before publishing.</p>}
  <p>{ledger?'This month · '+ledger.count+' insertions · '+ledger.fixed+' fixed · '+ledger.auction+' auction'+(ledger.unknown?' · '+ledger.unknown+' unclassified':' · $'+ledger.paid.toFixed(2)+' charged')+'. ':'Monthly ledger unavailable. '}
   {ledger?.remaining?'Estimated free sports-card listings left before this batch · '+ledger.remaining.fixed.toLocaleString()+' fixed price · '+ledger.remaining.auction+' auction.':'Free listing balance unverified. Check Seller Hub before publishing.'}</p>
  <small>{at&&'Checked '+new Date(at).toLocaleString()+' · '}Estimate uses posted insertions, including renewals, and <a href="https://www.ebay.com/help/selling/listings/creating-managing-listing/listing-tips?id=4163" target="_blank" rel="noreferrer">eBay Store rules</a>. eBay confirms fees at publication. Selling fees are separate. </small>
  <button type="button" disabled={busy} onClick={()=>setRefresh(n=>n+1)}>Refresh eBay totals</button>
 </div>
}
