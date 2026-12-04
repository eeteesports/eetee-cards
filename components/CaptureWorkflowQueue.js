'use client'

import Link from 'next/link'
import {useOwnerQueue} from './useOwnerQueue'
import styles from './WorkflowQueues.module.css'

function Batch({batch, focused}) {
 const query = new URLSearchParams({batch:batch.id})
 const counts = [
  ['Received', batch.cards], ['Handed off', batch.handedOff],
  ['Photos prepared', batch.photosPrepared], ['Identified', batch.identified],
  ['Price estimated', batch.priceEstimated], ['In inventory', batch.imported]
 ]
 return (
  <article className={styles.panel}>
   <header className={styles.batchHeader}>
    <h2>{focused ? batch.name : <Link className={styles.inlineAction} href={'/admin/batches?' + query}>{batch.name}</Link>}</h2>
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
      {batch.flagged > 0 && <Link href={'/admin/flags?' + query}>{batch.flagged} flagged</Link>}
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
    <Link className={styles.inlineAction} href={'/admin/inventory?' + new URLSearchParams({batch:item.batchId,copy:item.copyId})}>Open exact card</Link>
   </div>
  </article>
 )
}

function BatchCards({cards}){
 if(!cards?.length)return null
 return <section className={styles.batchCards}>
  <h2>{cards.length} captured cards</h2>
  <div className={styles.batchCardGrid}>{cards.map((card,index)=><article className={styles.panel} key={card.id}>
   <h3>{card.player||'Card '+(index+1)}{card.number?' · #'+card.number:''}</h3>
   <div className={styles.issuePhotos}>{['front','back'].filter(side=>card[side]).map(side=>{
    const href='/api/admin/capture/image?'+new URLSearchParams({id:card[side]})
    return <a key={side} href={href} target="_blank" rel="noreferrer"><img loading="lazy" alt={side+' of '+(card.player||'card '+(index+1))} src={href}/></a>
   })}</div>
   <p className={styles.note}>{card.issue||card.disposition||(card.state==='staged'?'In processing':'Awaiting handoff')}</p>
  </article>)}</div>
 </section>
}

export default function CaptureWorkflowQueue({mode, batch = ''}) {
 const flagged = mode === 'flagged'
 const {data,error,loading,refresh} = useOwnerQueue(flagged ? '/api/admin/workflow?view=' + (batch ? 'batch-flags' : 'flagged') : '/api/admin/workflow'+(batch?'?'+new URLSearchParams({batch}):''), 20000)
 const issues = data?.issues.filter(item => !batch || item.batchId === batch)
 return (
  <section className={styles.page}>
   <header className={styles.heading}>
    <div><h1>{flagged ? 'Flags' : 'Batches'}</h1>
     <p>{flagged ? 'Resolve photo, pairing, and identification issues.' : 'Open a batch to see its cards and processing progress.'}</p>
    </div>
    <div className={styles.actions}>
     <Link href={flagged ? '/admin/ready' : '/admin/scan'}>{flagged ? 'Go to Ready' : 'Capture cards'}</Link>
     <button onClick={refresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
    </div>
   </header>
   {error && <p role="alert" className={styles.error}>{error}</p>}
   {!data && loading && <p role="status">Loading {flagged ? 'flagged cards' : 'batches'}…</p>}
   {flagged && <>
    {batch && <Link className={styles.inlineAction} href="/admin/flags">Show flags from all batches</Link>}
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
    {batch && <p><Link className={styles.inlineAction} href="/admin/batches">All batches</Link></p>}
    <div className={styles.rows}>{data?.batches.filter(item => !batch || item.id === batch).map(item => <Batch key={item.id} batch={item} focused={Boolean(batch)}/>)}</div>
    {batch && <BatchCards cards={data?.detail}/>}
    {batch && data && !data.batches.some(item=>item.id===batch) && <p className={styles.panel}>This batch was not found.</p>}
    {data?.batches.length === 0 && <p className={styles.panel}>No capture batches received yet.</p>}
    {!batch && data?.inventoryBatches.length>0 && <section className={styles.batchCards}>
     <h2>Inventory batches</h2>
     <div className={styles.batchCardGrid}>{data.inventoryBatches.map(item=><article key={item.name} className={styles.panel}>
      <h3><Link className={styles.inlineAction} href={'/admin/inventory?'+new URLSearchParams({batchName:item.name})}>{item.name}</Link></h3>
      <span className={styles.note}>{item.cards} {item.cards===1?'card':'cards'}</span>
     </article>)}</div>
    </section>}
   </>}
  </section>
 )
}
