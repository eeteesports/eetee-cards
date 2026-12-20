'use client'

import {useEffect,useState} from 'react'
import {prepareScan,uploadScan} from '../lib/scanUpload.mjs'
import {Field,Photos} from './FlagReview'
import {flags,isBase} from '../lib/flagFields.mjs'
import {readyTitle} from '../lib/readyTerms.mjs'
import styles from './WorkflowQueues.module.css'

const listings='/api/admin/listings'
async function api(url,method='GET',body) {
 const r=await fetch(url,{method,cache:'no-store',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})})
 const data=await r.json()
 if(!r.ok)throw Error(data.error||'Refresh and check this card.')
 return data
}

function Condition({item,run,busy}) {
 const [choices,setChoices]=useState(null)
 const [answers,setAnswers]=useState({})
 const conditionId=item.graded?'2750':'4000'
 async function load() {
  const data=await api(listings+'?conditions=1')
  const fields=data.itemConditions?.find(c=>String(c.conditionId)===conditionId)?.conditionDescriptors
  if(!fields?.length)throw Error('Could not load eBay condition options. Try again.')
  setChoices(fields)
 }
 async function save(){
  const detail=await api(listings+'?cardId='+encodeURIComponent(item.id))
  const {draft,card,sourceRevision}=detail
  if(card.revision!==item.revision||draft.revision!==(item.listingTerms?.revision||0))throw Error('The card changed. Refresh before reviewing.')
  const conditionDescriptors=choices.flatMap(c=>{
   const name=String(c.conditionDescriptorId),value=answers[name]
   if(!value)return []
   return [c.conditionDescriptorValues?.length?{name,value}:{name,additionalInfo:value}]
  })
  if(conditionDescriptors.filter(d=>d.value).length<(item.graded?2:1))throw Error('Choose the applicable condition details.')
  const data={...draft.data,conditionId,conditionDescriptors,checks:{}}
  if(!draft.id)data.price=item.price
  await api(listings,'POST',{action:'save',cardId:item.id,revision:draft.revision,sourceRevision,data})
 }
 return <>
  <p className={styles.note}>{item.graded?'Check the slab and confirm the grader and grade.':'Check the condition of this older card.'}</p>
  {!choices?<button type="button" disabled={busy} onClick={()=>run(load,false)}>Choose condition</button>:<>
   <div className={styles.inputGrid}>{choices.map(c=>{
    const key=String(c.conditionDescriptorId)
    const props={value:answers[key]||'',onChange:e=>setAnswers({...answers,[key]:e.target.value})}
    return <label key={key}>{c.conditionDescriptorName}{c.conditionDescriptorValues?.length?
     <select {...props}><option value="">Choose</option>{c.conditionDescriptorValues.map(v=>
      <option key={v.conditionDescriptorValueId} value={v.conditionDescriptorValueId}>{v.conditionDescriptorValueName}</option>)}</select>
     :<input maxLength={30} {...props}/>}</label>
   })}</div>
   <button type="button" className={styles.save} disabled={busy} onClick={()=>run(save)}>Save condition</button>
  </>}
 </>
}

function ScanField({item,side,run,clearError}) {
 const [file,setFile]=useState(null)
 const [scan,setScan]=useState(null)
 const [problem,setProblem]=useState('')
 useEffect(()=>{
  if(!file)return
  let cancelled=false,url
  prepareScan(file).then(prepared=>{
   if(cancelled)return
   url=URL.createObjectURL(prepared.blob)
   setScan({...prepared,url})
  }).catch(e=>{if(!cancelled)setProblem(e.message)})
  return ()=>{
   cancelled=true
   if(url)URL.revokeObjectURL(url)
  }
 },[file])
 function select(event) {
  clearError('')
  setProblem('')
  setScan(null)
  setFile(event.target.files[0]||null)
 }
 return <div className={styles.scanField}>
  {scan&&<Photos item={{action:'identification',player:'new photo',[side]:scan.url}} current/>}
  <div>
   <label>Larger {side} scan <input type="file" accept="image/jpeg,.jpeg,.jpg" onChange={select}/></label>
   {problem?<p role="alert" className={styles.error}>{problem}</p>:file&&<p className={styles.note} role="status">
    {scan?scan.width+' × '+scan.height+' · '+(scan.blob.size/1e6).toFixed(2)+' MB':'Preparing '+side+'…'}
   </p>}
   <button type="button" className={styles.save} disabled={!scan} onClick={()=>run(()=>uploadScan(item,side,scan.blob))}>Save {side} scan</button>
  </div>
 </div>
}

export default function IdentificationCheck({item,refresh}) {
 const [values,setValues]=useState(()=>({
  ...item,teams:item.teams?.join(' / ')||'',
  ...Object.fromEntries(item.checks.fields.map(k=>[k,flags.includes(k)?'':k==='teams'?item.teams?.join(' / ')||'':item[k]??''])),
 }))
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const {fields,small,condition,missing}=item.checks
 async function run(work,reload=true) {
  if(busy)return
  setBusy(true);setError('')
  try{
   await work()
   if(reload){
    window.dispatchEvent(new Event('eetee-workflow-updated'))
    await refresh()
   }
  }catch(e){setError(e.message)}
  finally{setBusy(false)}
 }
 async function confirm() {
  const url='/api/admin/cards/'+encodeURIComponent(item.id)
  const card=await api(url)
  if(card.id!==item.id || card.revision!==item.revision ||
   ['player','number','year','set','parallel'].some(k=>String(card.metadata[k]??'')!==String(item[k]??'')))
   throw Error('Card details changed. Refresh and try again.')
  const metadata={...card.metadata}
  for(const key of fields) {
   const value=String(values[key]??'').trim()
   if(!value||/^(unknown|uncertain|unidentified card|\?)$/i.test(value)) throw Error('Fill in the highlighted details first.')
   metadata[key]=flags.includes(key)?value==='yes':key==='teams'?value.split('/').map(s=>s.trim()).filter(Boolean):
    key==='parallel'&&isBase(value)?'':value
  }
  const result=await api(url,'PATCH',{metadata,revision:item.revision,changedFields:fields})
  if(result.card?.id!==item.id)throw Error('Could not verify this change. Refresh to check the card.')
 }
 return <article className={styles.panel+' '+styles.issue}>
  <Photos item={item} current refresh={refresh}/>
  <div className={styles.cardSummary}><h2>{readyTitle(item)}</h2><p>{item.batch}</p>
   {!!small.length&&item.copyId&&<p>Copy {item.copyId}</p>}
   <button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('eetee-open-fix-card',{detail:{cardId:item.id,side:'front',onSaved:refresh}}))}>Edit card</button>
  </div>
  <div className={styles.reviewForm}><fieldset disabled={busy}>
   {!!fields.length&&<>
    <legend>Confirm or correct the highlighted details.</legend>
    <div className={styles.inputGrid}>{fields.map(name=><Field key={name} name={name} values={values} change={(k,v)=>setValues({...values,[k]:v})}/>)}</div>
    <button type="button" className={styles.save} onClick={()=>run(confirm)}>Save details</button>
   </>}
   {missing&&<p>Missing {item.front?'back':'front'} photo. The copy stays out of Ready until both sides are available.</p>}
   {item.checks.unavailable?.length>0&&<p>Couldn’t read the {item.checks.unavailable.join(' and ')} photo. Refresh to retry before taking another photo.</p>}
   {item.checks.pair&&<p>The front and back are identical. Replace the incorrect side before listing.</p>}
   {!!small.length&&<p>The {small.join(' and ')} {small.length===1?'photo is':'photos are'} too small. Use a larger original or retake just {small.length===1?'this side':'these sides'}. Choose a JPEG of this exact copy, at least 500 pixels on the long edge. Large photos resize automatically and location data is removed. Compare each preview before saving.</p>}
   {small.map(side=><ScanField key={side} item={item} side={side} run={run} clearError={setError}/>)}
   {condition&&!fields.length&&<Condition item={item} run={run} busy={busy}/>}
   {busy&&<p role="status">Working…</p>}
   {error&&<p role="alert" className={styles.error}>{error}</p>}
  </fieldset></div>
 </article>
}
