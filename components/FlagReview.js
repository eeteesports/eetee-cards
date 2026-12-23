'use client'
import QueuePhotoEditor from './QueuePhotoEditor'

import {useRef,useState} from 'react'
import {isFrozenFractor,frozenStamp,frozenStamps,frozenRun} from '../lib/frozenFractor.mjs'
import {finishIndex,finishList,matchingFinish,labels,flags,isBase} from '../lib/flagFields.mjs'
import catalog from '../lib/releaseFinishes.json'
import styles from './WorkflowQueues.module.css'

const finishes=finishIndex(catalog)
const extraFields=['parallel','player','number','teams','year','brand','set','sport','family',
  'serial','printRun','jerseyNumber','rookie','autograph','memorabilia','graded','condition','league']

function Parallel({values,change}) {
 const entry=finishList(finishes,values)
 const value=values.parallel
 const selected=matchingFinish(entry,value)
 const [custom,setCustom]=useState(false)
 const free=custom||(!selected && !!value)
 const manual=<input aria-label="Parallel name" maxLength={180} placeholder="Enter the finish or choose Base"
   value={value} onChange={e=>change('parallel',e.target.value)}/>
 return <div className={styles.finish}>
  {entry ? <>
   <label>Parallel
    <select value={free?'custom':selected} onChange={e=>{
     const option=e.target.value
     setCustom(option==='custom')
     change('parallel',option==='custom'?'':option)
    }}>
     <option value="" disabled>Choose a finish</option>
     <option value="Base">Base / no parallel</option>
     {entry.names.map(name=><option key={name}>{name}</option>)}
     <option value="custom">Other · enter manually</option>
    </select>
   </label>
   {free && manual}
   <small>{entry.url?<a href={entry.url} target="_blank" rel="noreferrer">{entry.source}</a>:entry.source} · {entry.release}
   {free && value && !selected?' · Not on this list':''}</small>
  </> : <>
   <label>Parallel
    <input value={value} maxLength={180} placeholder="Type the finish or Base" onChange={e=>change('parallel',e.target.value)}/>
   </label>
   <small>Free text · No parallel list for this release. <button type="button" onClick={()=>change('parallel','Base')}>Use Base</button></small>
  </>}
 </div>
}

export function Field({name,values,change}) {
 if(name==='parallel')return <Parallel values={values} change={change}/>
 const props={value:values[name],onChange:e=>change(name,e.target.value)}
 if(isFrozenFractor(values.parallel)) {
  if(name==='serial') return <label>Serial number
   <select {...props} value={frozenStamp(values.serial)} required>
    <option value="" disabled>Choose stamp</option>
    {frozenStamps.map(stamp=><option key={stamp}>{stamp}</option>)}
   </select>
  </label>
  if(name==='printRun') return <label>Print run
   <input readOnly value={frozenRun}/>
   <small>Five copies. The /0 is part of the stamp.</small>
  </label>
 }
 if(flags.includes(name))return <label>{labels[name]}
  <select {...props}><option value="">Unknown</option><option value="yes">Yes</option><option value="no">No</option></select>
 </label>
 return <label>{labels[name]}
  <input {...props} maxLength={180} inputMode={['serial','printRun','jerseyNumber'].includes(name)?'numeric':'text'}
    placeholder={({teams:'Team name',family:'If applicable',serial:'e.g. 07', printRun:'e.g. 99',year:'2025-26'})[name]}/>
 </label>
}

export function Photos({item,current=false,refresh}) {
 const [stamp,setStamp]=useState(0)
 const id=!item.unavailable&&(item.cardId||(item.action==='identification'&&item.id))
 const saved=()=>{setStamp(Date.now());refresh?.()}
 const dialog=useRef(null)
 const [side,setSide]=useState(null)
 const [zoom,setZoom]=useState(false)
 const url=key=>item.action==='identification'?item[key]:current
  ? '/api/admin/cards/'+encodeURIComponent(item.cardId)+'/image?'+new URLSearchParams({side:key,v:item.revision})
  : '/api/admin/capture/image?'+new URLSearchParams({id:item[key]})
 const preview=side=>id?'/api/admin/cards/'+encodeURIComponent(id)+'/image?'+new URLSearchParams({side,scan:1,v:stamp||item.revision}):item.source ? '/api/admin/inventory/image?'+new URLSearchParams({source:item.source,id:item.copyId,side,v:item.revision}) : url(side)
 const sides=['front','back'].filter(key=>item.action==='identification'?item[key]:current||item[key])
 const alt=key=>key+' of '+(item.player||item.label||'unidentified card')
 function show(key) {
  setZoom(false);setSide(key)
  if(!id&&!dialog.current.open)dialog.current.showModal()
 }
 return <div className={styles.issuePhotos}>
  {sides.map(key=><button key={key} type="button" aria-label={'Enlarge '+alt(key)} onClick={()=>show(key)}>
   <img alt={alt(key)} src={preview(key)} loading="lazy" decoding="async" onError={e=>{
    const image=e.currentTarget
    if(image.getAttribute('src')!==url(key)) image.src=url(key)
   }}/><span>{key}</span>
  </button>)}
  {id&&side&&<QueuePhotoEditor cardId={id} label={item.player||item.label} side={side} sides={sides} onSaved={saved} onClose={()=>setSide(null)}/>}
  <dialog ref={dialog} className={styles.viewer} aria-label="Card photos" onClose={()=>setSide(null)}>
   <div className={styles.actions}>
    {sides.map(key=><button type="button" key={key} aria-pressed={key===side} onClick={()=>show(key)}>{key==='front'?'Front':'Back'}</button>)}
    <button type="button" onClick={()=>setZoom(!zoom)}>{zoom?'Fit':'Zoom'}</button>
    <button type="button" onClick={()=>dialog.current.close()}>Close</button>
   </div>
   <div>{sides.includes(side) && <img loading="lazy" data-zoom={zoom} src={url(side)} alt={alt(side)}/>}</div>
  </dialog>
 </div>
}

function ReviewForm({item,onSaved}) {
 // Keep the original revision alongside the local draft through background refreshes.
 const [draft,setDraft]=useState(null)
 const [resetKey,setResetKey]=useState(0)
 function reset(){setDraft(null);setError('');setResetKey(k=>k+1)}
 const [busy,setBusy]=useState(false)
 const [expanded,setExpanded]=useState(false)
 const [error,setError]=useState('')
 const values=draft?.values||item.values
 const checks=draft?.checks||{}
 const stale=!!draft && draft.revision!==item.revision
 const {fields,pair,photo}=item.questions
 const releaseChanged=['brand','set','year','sport'].some(k=>values[k]!==item.values[k])
 const primary=[...fields]
 if(releaseChanged && !primary.includes('parallel')) primary.push('parallel')
 if(isFrozenFractor(values.parallel)) {
  for(const key of ['serial','printRun'])if(!primary.includes(key))primary.push(key)
 }
 if(values.serial && !isFrozenFractor(values.parallel))primary.push('jerseyNumber')
 if(values.graded==='yes')primary.push('grader','grade')
 const extras=extraFields.filter(name=>!primary.includes(name))
 function edit(patch) {
  setError('')
  setDraft(current=>({values,checks,revision:item.revision,...current,...patch}))
 }
 function change(key,value) {
  const next={...values,[key]:value}
  if(key==='player')next.jerseyNumber=''
  // If the owner changes the release, require a new finish decision instead
  // of carrying one release's selection into another.
  if(['brand','set','year','sport'].includes(key) && finishList(finishes,next)!==finishList(finishes,values)) next.parallel=''
  if(isFrozenFractor(next.parallel) && !isFrozenFractor(values.parallel)){
   next.serial=frozenStamp(values.serial)
   next.printRun=String(frozenRun)
  } else if(!isFrozenFractor(next.parallel) && isFrozenFractor(values.parallel)){
   const wasFrozen=isFrozenFractor(item.values.parallel)||!!frozenStamp(item.values.serial)
   next.serial=wasFrozen?'':item.values.serial
   next.printRun=wasFrozen?'':item.values.printRun
  }
  edit({values:next})
 }
 const field=name=><Field key={name+(name==='parallel'?':'+resetKey:'')} name={name} values={values} change={change}/>
 async function save(event) {
  event.preventDefault()
  if(busy||stale)return
  setBusy(true);setError('')
  try{
   if(releaseChanged && !values.parallel)throw Error('Choose a finish for the corrected release.')
   const response=await fetch('/api/admin/workflow',{method:'PATCH',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({copyId:item.copyId,revision:draft?.revision||item.revision,values,checks})})
   const result=await response.json().catch(()=>{throw Error('Could not verify the save. Refresh to check this card.')})
   if(!response.ok || result.copyId!==item.copyId)throw Error(result.error||'Could not verify this save. Refresh to check.')
   onSaved(item,values.player,result)
  }catch(err){setError(err.message||'Save failed. Please retry.')}
  finally{setBusy(false)}
 }
 return <form onSubmit={save} className={styles.reviewForm}>
  <fieldset disabled={busy || stale}>
   <legend>{item.issue}</legend>
   {pair&&<><p className={styles.note}>Front · {item.sides?.[0]||'Unknown'} &nbsp; Back · {item.sides?.[1]||'Unknown'}</p>
    <label className={styles.check}><input type="checkbox" checked={!!checks.pair} onChange={e=>edit({checks:{...checks,pair:e.target.checked}})}/>Both photos show this card</label></>}
   {photo&&<>{item.evidence && item.evidence!==item.issue && <p className={styles.note}>{item.evidence}</p>}
    <p className={styles.note}>Open a photo if you want to make changes. Save below updates card details only.</p></>}
   <div className={styles.inputGrid}>{primary.map(field)}</div>
   {extras.length>0 && <details className={styles.more} onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>Other card details</summary>
    {expanded && <div className={styles.inputGrid}>{extras.map(field)}</div>}
   </details>}
   <div className={styles.actions}>
    <button className={styles.save} type="submit" disabled={pair&&!checks.pair}>{busy?'Saving…':'Save card details'}</button>
    {draft && <button type="button" onClick={reset}>Reset</button>}
   </div>
  </fieldset>
  {stale && <p className={styles.error} role="alert">This card changed while you were editing. <button type="button" onClick={reset}>Load latest details</button></p>}
  {error && <p role="alert" className={styles.error}>{error}</p>}
 </form>
}

export default function FlagReview({item,onSaved,refresh}) {
 const values=item.values
 return <article className={styles.panel+' '+styles.issue} data-flag={item.copyId}>
  <Photos item={item} refresh={refresh}/>
  <div className={styles.cardSummary}>
   <h2>{item.player || 'Unidentified card'} {item.number?'· #'+item.number:''}</h2>
   {values&&<p>{[values.year,values.set||values.brand,values.sport].filter(Boolean).join(' ')}</p>}
   {values && <p className={styles.note}>{[values.teams,values.family,values.parallel&&!isBase(values.parallel)?values.parallel:''].filter(Boolean).join(' · ')}</p>}
   <p className={styles.note}>{item.batch}</p>
   {(item.questions?.photo||item.unavailable)&&item.hasInventory!==false && <button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('eetee-open-fix-card',{detail:{cardId:item.cardId,side:'front',onSaved:refresh}}))}>Edit photos</button>}
  </div>
  {values?<ReviewForm item={item} onSaved={onSaved}/>:<div>
    <p>{item.issue}</p><p className={styles.note}>This capture needs a verified physical copy and both photos before it can be cleared.</p>
  </div>}
 </article>
}
