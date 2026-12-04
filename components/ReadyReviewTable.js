'use client'

import {useEffect, useRef, useState} from 'react'
import Link from 'next/link'
import {useOwnerQueue} from './useOwnerQueue'
import {bulkAttributeNames} from '@/lib/readyReview.mjs'
import styles from './ReadyReviewTable.module.css'

const endpoint='/api/admin/listings'
const inlineColumns=['Parallel/Variety','Insert Set','Serial Number']
const confidenceLabels={high:'Validated',medium:'Estimate',low:'Needs research'}
const unavailable=new Set(['published','publishing','uncertain','blocked'])
const currency=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'})

async function submit(action,body){
 const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...body})})
 const data=await response.json()
 if(!response.ok)throw Object.assign(Error(data.error||'Could not complete this card.'),{duplicates:data.duplicates,status:response.status})
 return data
}

function CardPhotos({row}){
 return <div className={styles.photos}>{['front','back'].map(side=>
  <a key={side} href={row[side]} target="_blank" rel="noreferrer" aria-label={'Open '+side+' of '+row.player}>
   <img src={row[side]} alt={side+' of '+row.player} width="42" height="58" loading="lazy"/>
  </a>)}</div>
}

export default function ReadyReviewTable({query}){
 const {data,error,loading,refresh}=useOwnerQueue('/api/admin/ebay-queue?view=ready')
 const [batch,setBatch]=useState(query.batch),[search,setSearch]=useState(query.q),[needsPrice,setNeedsPrice]=useState(false)
 const [selected,setSelected]=useState({}),[edits,setEdits]=useState({}),[results,setResults]=useState({})
 const [published,setPublished]=useState({}),[revisions,setRevisions]=useState({}),[expanded,setExpanded]=useState(null),[showAttributes,setShowAttributes]=useState(false)
 const [run,setRun]=useState(null),[summary,setSummary]=useState('')
 const running=useRef(false),selectAll=useRef(null)
 const cards=data?.cards||[]
 const batches=[...new Map(cards.filter(row=>row.batchId).map(row=>[row.batchId,row.batch])).entries()].sort((a,b)=>a[1].localeCompare(b[1]))
 const visible=cards.filter(row=>!published[row.id]&&(!batch||row.batchId===batch)&&(!needsPrice||(edits[row.id] ? edits[row.id].price : row.price)==null)&&[row.player,row.year,row.set,row.number,row.parallel,row.title].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
 const marked=cards.filter(row=>selected[row.id]&&!published[row.id])
 const changed=cards.filter(row=>edits[row.id]&&!published[row.id])
 const canSelect=row=>row.format==='fixed'&&!results[row.id]?.uncertain
 const eligible=visible.filter(canSelect)
 const all=eligible.length>0&&eligible.every(row=>selected[row.id])
 useEffect(()=>{if(selectAll.current)selectAll.current.indeterminate=!all&&eligible.some(row=>selected[row.id])},[all,eligible,selected])
 useEffect(()=>{
  if(!run&&!changed.length)return
  const warn=event=>{event.preventDefault();event.returnValue=''}
  window.addEventListener('beforeunload',warn)
  return()=>window.removeEventListener('beforeunload',warn)
 },[run,changed.length])
 function draft(row){return {title:row.title,price:row.price,attributes:{},...edits[row.id]}}
 function edit(row,key,value){
  setEdits(previous=>({...previous,[row.id]:{title:row.title,price:row.price,attributes:{},...previous[row.id],[key]:value}}))
  setResults(previous=>({...previous,[row.id]:null}))
 }
 function toggleVisible(){
  setSelected(previous=>({...previous,...Object.fromEntries(eligible.map(row=>[row.id,!all]))}))
 }
 function chooseBatch(value){
  setBatch(value)
  setSelected({})
  const params=new URLSearchParams(window.location.search)
  if(value)params.set('batch',value)
  else params.delete('batch')
  window.history.replaceState(null,'',window.location.pathname+(params.size?'?'+params:''))
 }
 async function processRows(rows,approve){
  if(running.current||rows.length===0)return
  running.current=true
  setSummary('')
  setRun({approve,total:rows.length,done:0})
  let count=0,failures=0,done=0,next=0
  try{
   async function worker(){
    while(next<rows.length){
     const row=rows[next++]
     const edited=draft(row)
     setResults(previous=>({...previous,[row.id]:{message:approve?'Checking eBay…':'Saving…'}}))
     let submitted=false
     try{
      const saved=await submit('prepareReady',{cardId:row.id,revision:revisions[row.id]??row.draftRevision,edits:edited,approve})
      if(saved.status!=='published'){
       setRevisions(previous=>({...previous,[row.id]:saved.revision}))
       if(approve){
        await submit('verify',{id:saved.id,revision:saved.revision})
        submitted=true
        const result=await submit('publish',{id:saved.id,revision:saved.revision,confirmed:true})
        if(result.status!=='published')throw Error('Publication was not confirmed.')
       }
      }
      if(approve||saved.status==='published'){
       setPublished(previous=>({...previous,[row.id]:true}))
       setSelected(previous=>({...previous,[row.id]:false}))
      }
      setEdits(previous=>{const pending={...previous};delete pending[row.id];return pending})
      setResults(previous=>({...previous,[row.id]:{message:approve?'Published':'Saved'}}))
      count++
     }catch(err){
      failures++
      const uncertain=submitted&&(!err.duplicates?.length)&&(/publication was not confirmed|remains reserved/i.test(err.message)||err.status>=500||err instanceof TypeError||err instanceof SyntaxError)
      setResults(previous=>({...previous,[row.id]:{message:uncertain?'Check eBay before retrying this card.':err.message,err:true,uncertain,matches:err.duplicates}}))
      if(uncertain)setSelected(previous=>({...previous,[row.id]:false}))
     }finally{
      done++
      setRun({approve,total:rows.length,done})
     }
    }
   }
   await Promise.all(Array.from({length:Math.min(2,rows.length)},worker))
   setSummary((approve?count+' published on eBay':count+' saved')+(failures?' · '+failures+' need attention. See the affected rows.':'.'))
  }finally{
   running.current=false
   setRun(null)
   refresh()
  }
 }
 const detailLink=row=>'/admin/ready/card?'+new URLSearchParams({card:row.id,...(row.batchId?{batch:row.batchId}:{})})
 const anySelectedMissingPrice=marked.some(row=>!Number.isFinite(draft(row).price)||draft(row).price<=0)
 return <section className={styles.page}>
  <header className={styles.heading}><div><h1>Ready</h1><p>Edit titles, prices, and card attributes in the table.</p></div><Link href="/admin/batches">View batches</Link></header>
  <div className={styles.filters}>
   <label>Batch<select value={batch} onChange={e=>chooseBatch(e.target.value)} disabled={!!run}><option value="">All batches &amp; inventory</option>{batch&&!batches.some(([id])=>id===batch)&&<option value={batch}>Selected batch</option>}{batches.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
   <label>Find a card<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
   <label className={styles.check}><input type="checkbox" checked={needsPrice} onChange={e=>setNeedsPrice(e.target.checked)}/> Needs a price</label>
   <label className={styles.check}><input type="checkbox" checked={showAttributes} onChange={e=>setShowAttributes(e.target.checked)}/> Show attribute columns</label>
   <span>{visible.length} {visible.length===1?'card':'cards'}</span>
  </div>
  <div className={styles.toolbar}>
   <div className={styles.actions}>
    <button disabled={!!run||!marked.length||anySelectedMissingPrice} className={styles.primary} onClick={()=>processRows(marked,true)}>Publish {marked.length ? marked.length+' ' : ''}selected on eBay</button>
    <button disabled={!!run||!changed.length} onClick={()=>processRows(changed,false)}>Save edits</button>
    {marked.length>0&&<button disabled={!!run} onClick={()=>setSelected({})}>Clear selection</button>}
   </div>
   <p>{anySelectedMissingPrice?'Enter an asking price for each selected card.':'Publishing approves the selected photos, prices, attributes, and eBay listing terms. Standard eBay fees may apply.'}</p>
   {run&&<p role="status">{run.approve?'Publishing':'Saving'} {run.done} of {run.total} · Keep this tab open.</p>}
   {summary&&<p role="status">{summary}</p>}
  </div>
  {error&&<p role="alert">{error} <button onClick={refresh}>Retry</button></p>}
  {!data&&loading&&<p role="status">Loading cards…</p>}
  {data&&!visible.length&&<p className={styles.empty}>No cards in this view.</p>}
  {visible.length>0&&<div className={styles.tableWrap}><table className={styles.table}>
   <thead><tr>
    <th scope="col"><input type="checkbox" ref={selectAll} checked={all} disabled={!!run||!eligible.length} onChange={toggleVisible} aria-label="Select all visible cards"/></th>
    <th scope="col">Front / Back</th><th scope="col">eBay title</th><th scope="col">Recommended</th><th scope="col">Asking price</th>{showAttributes&&inlineColumns.map(name=><th scope="col" key={name}>{name}</th>)}<th scope="col">Details</th>
   </tr></thead>
   <tbody>{visible.map(row=>{
    const value=draft(row), result=results[row.id], confidence=row.priceEvidence.level
    return <ReadyRow key={row.id} row={row} value={value} result={result} detailLink={detailLink(row)} confidence={confidence} showAttributes={showAttributes} expanded={expanded===row.id} onExpand={()=>setExpanded(expanded===row.id?null:row.id)}
     checked={!!selected[row.id]} toggle={()=>setSelected(previous=>({...previous,[row.id]:!previous[row.id]}))} busy={!!run} selectable={canSelect(row)}
     edit={(key,entry)=>edit(row,key,entry)}/>
   })}</tbody>
  </table></div>}
 </section>
}

function ReadyRow({row,value,result,detailLink,confidence,showAttributes,expanded,onExpand,checked,toggle,busy,selectable,edit}){
 return <>
  <tr data-selected={checked}>
   <td><input type="checkbox" checked={checked} disabled={busy||!selectable} onChange={toggle} aria-label={'Select '+row.player+' #'+row.number}/></td>
   <td><CardPhotos row={row}/></td>
   <td className={styles.titleCell}>
    <input value={value.title} aria-label={'eBay title for '+row.player} maxLength={80} onChange={e=>edit('title',e.target.value)} disabled={busy}/>
    {row.batch&&<small>{row.batch}</small>}
    {result&&<p className={result.err?styles.error:styles.rowStatus} role={result.err?'alert':undefined}>{result.message}</p>}
    {result?.matches?.map(match=><a key={match.id} href={'https://www.ebay.com/itm/'+match.id} target="_blank" rel="noreferrer">{match.title}</a>)}
   </td>
   <td className={styles.recommendation}><strong>{Number.isFinite(row.recommendedPrice)?currency.format(row.recommendedPrice):'—'}</strong>
    <span className={styles.confidence} data-level={confidence} title={row.priceEvidence.note}>{confidenceLabels[confidence]}</span></td>
   <td><label className={styles.amount}><span aria-hidden="true">$</span><input type="number" min="0.01" step="0.01" value={value.price??''} aria-label={'Asking price for '+row.player} disabled={busy}
     onChange={e=>edit('price',e.target.value===''?null:Number(e.target.value))}/></label></td>
   {showAttributes&&inlineColumns.map(name=><td key={name} className={styles.attributeCell}><input aria-label={name+' for '+row.player} maxLength={250} value={value.attributes[name]??row.attributes[name]??''} onChange={e=>edit('attributes',{...value.attributes,[name]:e.target.value})} disabled={busy}/></td>)}
   <td><div className={styles.details}><button aria-expanded={expanded} onClick={onExpand}>{expanded?'Close':'Edit'}</button><Link href={detailLink}>Full review</Link></div></td>
  </tr>
  {expanded&&<tr><td colSpan={showAttributes?9:6}><div className={styles.attributePanel}>
   <p>{row.priceEvidence.note}</p>
   {row.warnings?.length>0&&<p>{row.warnings.join(' · ')}</p>}
   <div className={styles.attributeFields}>{bulkAttributeNames.map(name=><label key={name}>{name}<input maxLength={250} value={value.attributes[name]??row.attributes[name]??''} onChange={e=>edit('attributes',{...value.attributes,[name]:e.target.value})} disabled={busy}/></label>)}</div>
  </div></td></tr>}
 </>
}
