'use client'

import {useState} from 'react'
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

export default function IdentificationCheck({item,refresh}) {
 const [values,setValues]=useState(()=>({
  ...item,teams:item.teams?.join(' / ')||'',
  ...Object.fromEntries(item.checks.fields.map(k=>[k,flags.includes(k)?'':k==='teams'?item.teams?.join(' / ')||'':item[k]??''])),
 }))
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [files,setFiles]=useState({})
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
 async function attach(side) {
  const response=await fetch(item[side],{method:'POST',headers:{'Content-Type':'image/jpeg'},body:files[side]})
  const result=await response.json()
  if(!response.ok||result.cardId!==item.id||result.side!==side||!result.scan)
   throw Error(result.error||'Could not verify this scan.')
 }
 return <article className={styles.panel+' '+styles.issue}>
  <Photos item={item} current/>
  <div className={styles.cardSummary}><h2>{readyTitle(item)}</h2><p>{item.batch}</p>
   <button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('eetee-open-fix-card',{detail:{cardId:item.id,side:'front',onSaved:refresh}}))}>Edit card</button>
  </div>
  <div className={styles.reviewForm}><fieldset disabled={busy}>
   {!!fields.length&&<>
    <legend>Confirm or correct the highlighted details.</legend>
    <div className={styles.inputGrid}>{fields.map(name=><Field key={name} name={name} values={values} change={(k,v)=>setValues({...values,[k]:v})}/>)}</div>
    <button type="button" className={styles.save} onClick={()=>run(confirm)}>Save details</button>
   </>}
   {missing&&<p>Missing {item.front?'back':'front'} photo. The copy stays out of Ready until both sides are available.</p>}
   {!!small.length&&<p>Attach a larger matching JPEG for each side below. Minimum 500 pixels on the long edge, up to 3 MB.</p>}
   {small.map(side=><div key={side} className={styles.actions}>
    <label>Larger {side} scan <input type="file" accept="image/jpeg" onChange={e=>setFiles({...files,[side]:e.target.files[0]})}/></label>
    <button type="button" className={styles.save} disabled={!files[side]} onClick={()=>run(()=>attach(side))}>Save {side} scan</button>
   </div>)}
   {condition&&!fields.length&&<Condition item={item} run={run} busy={busy}/>}
   {busy&&<p role="status">Working…</p>}
   {error&&<p role="alert" className={styles.error}>{error}</p>}
  </fieldset></div>
 </article>
}
