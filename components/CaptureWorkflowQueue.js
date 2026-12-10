'use client'

import Link from 'next/link'
import {useOwnerQueue} from './useOwnerQueue'
import styles from './WorkflowQueues.module.css'

function Batch({batch}) {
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
   {batch.captureOpen ? <p>{batch.imagesReceived} images received <span className={styles.note}>· Capture open</span></p> : (
    <>
     <dl className={styles.metrics}>{counts.map(([label,count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
     <div className={styles.actions}>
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

function Flag({item}) {
 return (
  <article className={styles.panel + ' ' + styles.issue}>
   <div className={styles.issuePhotos}>{['front','back'].filter(side => item[side]).map(side => {
    const url = '/api/admin/capture/image?' + new URLSearchParams({id:item[side]})
    return <a key={side} href={url} target="_blank" rel="noreferrer"><img src={url} alt={side + ' of ' + (item.player || 'unidentified card')} loading="lazy"/></a>
   })}</div>
   <div>
    <h2>{item.player || 'Unidentified card'} {item.number ? '· #' + item.number : ''}</h2>
    <p className={styles.note}>{item.batch}</p>
    <p>{item.issue}</p>
    {item.hasInventory!==false&&<Link className={styles.inlineAction} href={'/admin/inventory?' + new URLSearchParams({batch:item.batchId,copy:item.copyId})}>Open exact card</Link>}
   </div>
  </article>
 )
}

export default function CaptureWorkflowQueue({mode, batch = ''}) {
 const flagged = mode === 'flagged'
 const {data,error,loading,refresh} = useOwnerQueue(flagged ? '/api/admin/workflow?view=' + (batch ? 'batch-flags' : 'flagged') : '/api/admin/workflow', 20000)
 const issues = data?.issues.filter(item => !batch || item.batchId === batch)
 return (
  <section className={styles.page}>
   <header className={styles.heading}>
    <div><h1>{flagged ? 'Flagged' : 'Processing'}</h1>
     <p>{flagged ? 'Resolve photo, pairing, and identification issues.' : 'Track finished web capture batches from receipt through inventory and pricing.'}</p>
    </div>
    <div className={styles.actions}>
     <Link href={flagged ? '/admin/ready' : '/admin/capture'}>{flagged ? 'Go to Ready' : 'Capture cards'}</Link>
     <button onClick={refresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
    </div>
   </header>
   {error && <p role="alert" className={styles.error}>{error}</p>}
   {!data && loading && <p role="status">Loading {flagged ? 'flagged cards' : 'batches'}…</p>}
   {flagged && <>
    {batch && <Link className={styles.inlineAction} href="/admin/flagged">Show flags from all batches</Link>}
    <div className={styles.rows}>{issues?.map(item => <Flag key={item.copyId} item={item}/>)}</div>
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
    {data?.batches.length === 0 && <p className={styles.panel}>No capture batches received yet.</p>}
   </>}
  </section>
 )
}
