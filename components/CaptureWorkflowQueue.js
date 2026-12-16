'use client'

import Link from 'next/link'
import {useEffect,useState} from 'react'
import FlagReview from './FlagReview'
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
  {data?.segments?.map((s,i)=><p key={i}><strong>{s.pair?'Card '+s.pair:s.uncertain?'Uncertain':s.intro?'Batch introduction':'Unassigned'}</strong> · {s.from}–{s.to}s · {s.text}</p>)}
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
   {batch.queued && <p role="status">All {batch.imagesReceived} photos verified in private storage. Processing will start automatically when the database is available.</p>}
   {batch.captureOpen ? <p>{batch.imagesReceived} images received <span className={styles.note}>· Capture open</span></p> : (
    <>
     {batch.hasVoice&&<div className={styles.actions}><button aria-expanded={voiceOpen} onClick={()=>setVoiceOpen(!voiceOpen)}>{voiceOpen?'Hide voice hints':'View voice hints'}</button></div>}
     {voiceOpen&&<Transcript sid={batch.id}/>}
     <dl className={styles.metrics}>{counts.map(([label,count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
     <div className={styles.actions}>
      {batch.processing > 0 && <span>{batch.processing} still processing</span>}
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

export default function CaptureWorkflowQueue({mode, batch = ''}) {
 const flagged = mode === 'flagged'
 const {data,error,loading,refresh} = useOwnerQueue(flagged ? '/api/admin/workflow?view=' + (batch ? 'batch-flags' : 'flagged') : '/api/admin/workflow', 20000)
 const [saved,setSaved]=useState({})
 const [notice,setNotice]=useState('')
 const remaining=data?.issues.filter(item=>!item.revision||saved[item.copyId]!==item.revision)
 const issues = remaining?.filter(item => !batch || item.batchId === batch)
 const count=remaining && flaggedCount(remaining,data.corrections)
 useEffect(()=>{
  if(!flagged || batch || count==null)return
  window.dispatchEvent(new CustomEvent('eetee-workflow-updated',{detail:{counts:{flagged:count},refresh:false}}))
 },[flagged,batch,count])
 function onSaved(item,player,result) {
  setSaved(current=>({...current,[item.copyId]:item.revision}))
  setNotice(player+' saved'+(result.disposition==='Pricing research'?' · Needs pricing':result.disposition==='Bundle'?' · For bundles':result.disposition==='Hold'?' · On hold':''))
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
     <p>{flagged ? 'Check the photos, confirm or correct the highlighted details, then save.' : 'Track finished web capture batches from receipt through inventory and pricing.'}</p>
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
    {issues && <p className={styles.total}>{batch?issues.length:count} {(batch?issues.length:count)===1?'card':'cards'} to review{batch?' in this batch':''}</p>}
    <div className={styles.rows}>{issues?.map(item => <FlagReview key={item.copyId} item={item} onSaved={onSaved} refresh={refresh}/>)}</div>
    {!batch && data?.corrections.length > 0 && <section className={styles.rows} aria-label="Other cards requiring review">
     {data.corrections.map(item => <article key={item.key} className={styles.panel}>
      <h2>{item.label}{item.side ? ' · ' + item.side : ''}</h2>
      {item.detail && <p>{item.detail}</p>}
      <div className={styles.actions}>
       <button onClick={()=>window.dispatchEvent(new CustomEvent('eetee-open-fix-card',{detail:{cardId:item.cardId,side:item.side||'front',onSaved:refresh}}))}>Open exact card</button>
       <Link href={item.href}>{item.hrefLabel || 'Open request history'}</Link>
      </div>
     </article>)}
    </section>}
    {issues?.length === 0 && (batch || data?.corrections.length===0) && <p className={styles.panel}>No flags {batch ? 'in this batch' : 'to review'}.</p>}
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
