'use client'

import Link from 'next/link'
import {useEffect,useState} from 'react'
import IdentificationCheck from './IdentificationCheck'
import FlagReview,{Photos} from './FlagReview'
import {flaggedCount} from '../lib/workflowCounts.mjs'
import {localGet} from '../lib/captureLocal.mjs'
import {useOwnerQueue} from './useOwnerQueue'
import styles from './WorkflowQueues.module.css'

function DeviceBatches({cloud}) {
 const [saved,setSaved]=useState([])
 const [failed,setFailed]=useState(false)
 useEffect(()=>{
  let active=true
  Promise.all([localGet('active'),localGet('paused')]).then(([current,paused])=>{
   if(!active)return
   setSaved([current,...(paused||[])].filter(batch=>batch?.cards?.length&&!batch.finished)
    .map(batch=>({...batch,paused:batch!==current})))
   setFailed(false)
  }).catch(()=>{if(active)setFailed(true)})
  return ()=>{active=false}
 },[cloud])
 if(failed)return <p className={styles.error}>Could not check drafts on this device. Open Capture in the original browser to retry.</p>
 if(!saved.length)return null
 return <section className={styles.rows} aria-label="Drafts on this device" style={{marginBottom:20}}>
  <h2>Saved on this device</h2>
  {saved.map(batch=>{
   const uploaded=cloud?.find(s=>s.id===batch.id)
   const photos=batch.cards.flatMap(c=>[c.front,c.back]).filter(Boolean)
   const pairs=batch.cards.filter(c=>c.front&&c.back).length
   const received=photos.filter(a=>a.received).length
   return <article className={styles.panel} key={batch.id}>
    <header className={styles.batchHeader}>
     <h2>{batch.name}</h2>
     <strong>{uploaded&&!uploaded.captureOpen?'Receipt pending on device':batch.submitRequested?'Waiting for upload':batch.paused?'Paused':'In progress'}</strong>
    </header>
    <p>{pairs} complete {pairs===1?'card':'cards'} · {photos.length} photos saved · {received} confirmed on this device</p>
    <p className={styles.note}>{batch.paused&&!batch.submitRequested?'Resume this saved batch in Capture to continue.':'Keep Capture open until you see the receipt. You can download a backup there.'}</p>
    <Link className={styles.inlineAction} href="/admin/capture">Open Capture</Link>
   </article>
  })}
  <h2>Cloud batches</h2>
 </section>
}

function Transcript({sid}){
 const {data,error,refresh,loading}=useOwnerQueue('/api/admin/workflow?'+new URLSearchParams({speech:sid}))
 return <section style={{padding:'12px 0',lineHeight:1.6}}>
  {loading?<p>Loading transcript…</p>:<p className={styles.note}>{error||data?.status}</p>}
  {data?.segments?.map((s,i)=><p key={i}><strong>{s.pair?'Card '+s.pair:s.uncertain?'Uncertain':s.intro?'Batch introduction':s.closing?'Batch closing note':'Unassigned'}</strong> · {s.from}–{s.to}s · {s.text}</p>)}
  {data?.segments?.length===0&&<p>No speech detected.</p>}
  {data?.photos&&<details><summary>Photo timing</summary>{data.photos.map(([front,back],i)=><p key={i}>Card {i+1} · Front {front??'–'}s · Back {back??'–'}s</p>)}</details>}
  {!data?.segments&&!loading&&<button onClick={refresh}>Refresh transcript</button>}
 </section>
}

function Batch({batch}) {
 const [voiceOpen,setVoiceOpen]=useState(false)
 const query = new URLSearchParams({batch:batch.id})
 const counts = [
  ['Received', batch.cards], ['Handed off', batch.handedOff],
  ['Photos prepared', batch.photosPrepared], ['Identified', batch.identified],
  ['Price estimated', batch.priceEstimated], ['In inventory', batch.imported]
 ]
 return (
  <article className={styles.panel}>
   <header className={styles.batchHeader}>
    <h2>{batch.name}</h2>
    <time dateTime={new Date(batch.createdAt).toISOString()} className={styles.note}>
     {new Date(batch.createdAt).toLocaleDateString()}
    </time>
   </header>
   {batch.queued && <p role="status">All {batch.imagesReceived} photos verified in private storage. Waiting for handoff. Unfinished work resumes overnight.</p>}
   {batch.captureOpen ? <p>{batch.imagesReceived} images received <span className={styles.note}>· Capture open</span></p> : (
    <>
     {batch.hasVoice&&<div className={styles.actions}><button aria-expanded={voiceOpen} onClick={()=>setVoiceOpen(!voiceOpen)}>{voiceOpen?'Hide voice hints':'View voice hints'}</button></div>}
     {voiceOpen&&<Transcript sid={batch.id}/>}
     <dl className={styles.metrics}>{counts.map(([label,count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
     <div className={styles.actions}>
      {batch.processing > 0 && <span>{batch.processing} still processing{batch.pricing?' · '+batch.pricing+' checking prices':''}</span>}
      {batch.ready > 0 && <Link href={'/admin/ready?' + query}>{batch.ready} ready for review{batch.withoutPrice > 0 ? ' · ' + batch.withoutPrice + ' need a price' : ''}</Link>}
      {batch.listed > 0 && <span>{batch.listed} listed</span>}
      {batch.flagged > 0 && <Link href={'/admin/flagged?' + query}>{batch.flagged} flagged</Link>}
      {batch.bundles > 0 && <span>{batch.bundles} for bundles</span>}
      {batch.blocked > 0 && <span>{batch.blocked} on hold during processing</span>}
      {batch.reviewed > 0 && <Link href={'/admin/inventory?' + query}>Batch inventory</Link>}
     </div>
    </>
   )}
  </article>
 )
}

function Correction({item,refresh,onResolved}) {
 const [confirmed,setConfirmed]=useState(false)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const {cardId,key,revision,action}=item
 const separate=action==='separate-copy'
 function openEditor(){
  setConfirmed(false)
  window.dispatchEvent(new CustomEvent('eetee-open-fix-card',{detail:{cardId,side:item.side||'front',onSaved:refresh}}))
 }
 async function save(event){
  event.preventDefault()
  if(!confirmed||busy)return
  setBusy(true);setError('')
  try{
   const response=await fetch('/api/admin/workflow',{method:'PATCH',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,key,cardId,revision,confirmed})})
   const result=await response.json().catch(()=>({}))
   if(!response.ok||result.cardId!==cardId||result.key!==key||result.action!==action)
    throw Error(result.error||'Could not verify this save. Refresh and check the card.')
   onResolved(item,separate?'Separate copy confirmed. Existing listing unchanged.':'Crop review complete.')
  }catch(err){setError(err.message||'Save failed. Please retry.')}
  finally{setBusy(false)}
 }
 if(action==='publication'){
  const held=item.state==='fee'
  async function release(){
   setBusy(true)
   try{
    const r=await fetch('/api/admin/ebay-queue',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({action:'release',id:cardId,job:item.job})})
    if(!r.ok)throw Error((await r.json()).error)
    await refresh()
    window.dispatchEvent(new Event('eetee-workflow-updated'))
   }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <article className={styles.panel}>
   <h2>{item.label}</h2>
   <p>{held?'Held before submission.':item.state==='receipt'?'Already published. Check the eBay account ledger.':'Check Seller Hub. This copy remains reserved.'} {item.message}</p>
   {held?<button type="button" disabled={busy} onClick={release}>Return to Ready without publishing</button>:
    <a href="https://www.ebay.com/sh/lst/active" target="_blank" rel="noreferrer">Open Seller Hub</a>}
   {error&&<p role="alert">{error}</p>}
  </article>
 }
 if(action==='identification')return <IdentificationCheck item={item} refresh={refresh}/>
 const links=<div className={styles.actions}>
  <button type="button" disabled={busy} onClick={openEditor}>{action==='crop-reviewed'?'Edit photos':'Open exact card'}</button>
  <Link href={item.href} target={separate?'_blank':undefined} rel={separate?'noreferrer':undefined}>{item.hrefLabel || 'Open request history'}</Link>
 </div>
 if(!action)return <article className={styles.panel}>
  {cardId&&<Photos item={item} current refresh={refresh}/>}
  <h2>{item.label}{item.side ? ' · ' + item.side : ''}</h2>
  {item.request&&<p>{item.request}</p>}
  {item.detail&&<p>{item.detail}</p>}
  {links}
 </article>
 return <article className={styles.panel+' '+styles.issue}>
  <Photos item={item} current refresh={refresh}/>
  <div className={styles.cardSummary}>
   <h2>{item.label}</h2>
   {item.request&&<p>{item.request}</p>}
   <p className={styles.note}>{separate?'The existing eBay listing and quantity will stay the same.':'Check both sides. Edit the crop if needed, then save the review.'}</p>
   {links}
  </div>
  <form className={styles.reviewForm} onSubmit={save}>
   <fieldset disabled={busy}>
    <legend>{item.detail}</legend>
    <label className={styles.check}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
     {separate?'I have a second physical copy of this card.':'I checked the crop and all four edges are visible.'}
    </label>
    <button type="submit" className={styles.save} disabled={!confirmed}>{busy?'Saving…':'Save'}</button>
   </fieldset>
   {error&&<p role="alert" className={styles.error}>{error}</p>}
  </form>
 </article>
}

export default function CaptureWorkflowQueue({mode, batch = ''}) {
 const flagged = mode === 'flagged'
 const {data,error,loading,refresh} = useOwnerQueue(flagged ? '/api/admin/workflow?view=' + (batch ? 'batch-flags' : 'flagged') : '/api/admin/workflow')
 const [saved,setSaved]=useState({})
 const [notice,setNotice]=useState('')
 const remaining=data?.issues.filter(item=>!item.revision||saved[item.copyId]!==item.revision)
 const issues = remaining?.filter(item => !batch || item.batchId === batch)
 const corrections=data?.corrections.filter(item=>(!batch||item.batchId===batch)&&(!item.revision||saved[item.key]!==item.revision))
 const count=issues && flaggedCount(issues,corrections)
 useEffect(()=>{
  if(!flagged || batch || count==null)return
  window.dispatchEvent(new CustomEvent('eetee-workflow-updated',{detail:{counts:{flagged:count},refresh:false}}))
 },[flagged,batch,count])
 function onSaved(item,player,result) {
  onResolved(item,player+' saved'+(result.disposition==='Pricing research'?' · Needs pricing':result.disposition==='Bundle'?' · For bundles':result.disposition==='Hold'?' · On hold':''))
 }
 function onResolved(item,message) {
  setSaved(current=>({...current,[item.copyId||item.key]:item.revision}))
  setNotice(message)
  window.dispatchEvent(new Event('eetee-workflow-updated'))
  refresh()
 }
 useEffect(()=>{
  if(!notice)return
  const timer=setTimeout(()=>setNotice(''),3600)
  return ()=>clearTimeout(timer)
 },[notice])
 return (
  <section className={styles.page}>
   <header className={styles.heading}>
    <div><h1>{flagged ? 'Flagged' : 'Processing'}</h1>
     <p>{flagged ? 'Check the photos, confirm or correct the highlighted details, then save.' : 'Processing starts after upload. Select Refresh to see the latest results.'}</p>
    </div>
    <div className={styles.actions}>
     <Link href={flagged ? '/admin/ready' : '/admin/capture'}>{flagged ? 'Go to Ready' : 'Capture cards'}</Link>
     <button onClick={refresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
    </div>
   </header>
   {error && <p role="alert" className={styles.error}>{error}</p>}
   {!flagged && <DeviceBatches cloud={data?.batches}/>}
   {!data && loading && <p role="status">Loading {flagged ? 'flagged cards' : 'batches'}…</p>}
   {flagged && <>
    {batch && <Link className={styles.inlineAction} href="/admin/flagged">Show flags from all batches</Link>}
    {notice && <div role="status" className={styles.saved}>{notice}</div>}
    {issues && <p className={styles.total}>{count} {(count)===1?'card':'cards'} to review{batch?' in this batch':''}</p>}
    <div className={styles.rows}>{issues?.map(item => <FlagReview key={item.copyId} item={item} onSaved={onSaved} refresh={refresh}/>)}</div>
    {corrections?.length > 0 && <section className={styles.rows} aria-label="Other cards requiring review">
     {corrections.map(item => <Correction key={item.key+':'+item.revision} item={item} refresh={refresh} onResolved={onResolved}/>)}
    </section>}
    {issues?.length === 0 && corrections?.length===0 && <p className={styles.panel}>No flags {batch ? 'in this batch' : 'to review'}.</p>}
    <nav aria-label="Correction tools" className={styles.tools}>
     <Link href="/admin/card-tasks">Fix requests</Link>
     <Link href="/admin/image-reviews">Image review</Link>
     <Link href="/admin/image-audit">Image audit</Link>
    </nav>
   </>}
   {!flagged && <>
    <div className={styles.rows}>{data?.batches.map(item => <Batch key={item.id} batch={item}/>)}</div>
    {data?.batches.length === 0 && <p className={styles.panel}>No batches have reached the server yet.</p>}
   </>}
  </section>
 )
}
