'use client'
import {forwardRef,useEffect,useImperativeHandle,useRef,useState} from 'react'
import {defaultPaymentPolicy,paymentPolicies} from '../lib/listingPaymentPolicy.mjs'
import styles from './ListingComposer.module.css'
const endpoint='/api/admin/listings',emptyChecks={images:false,identity:false,copy:false,attributes:false,terms:false},allChecks={images:true,identity:true,copy:true,attributes:true,terms:true}
async function api(body){const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),d=await r.json();if(!r.ok)throw Object.assign(Error(d.error||'Could not complete this action.'),{duplicates:d.duplicates});return d}
const priorityAttributes = [
 ['Season','Year / season'], ['Set','Set'], ['Player/Athlete','Player'],
 ['Card Number','Card number'], ['Parallel/Variety','Parallel'], ['Print Run','Print run'],
]
const routineAttributes = {Language:'english','Card Size':'standard',Material:'card stock','Original/Licensed Reprint':'original',Customized:'no'}
const autographDetails = ['Signed By','Autograph Format','Autograph Authentication','Autograph Authentication Number']
const normalized = value => String(value ?? '').trim().toLowerCase()
const dollars=(n,currency='USD')=>new Intl.NumberFormat('en-US',{style:'currency',currency}).format(n)
function quoteTotal(verification){if(verification?.feeReport)return verification.feeReport.total;const total=verification?.fees?.find(f=>f.name==='ListingFee');return total?.amount??null}
export function PhotoZoom({side,card,onClose}){
 const dialog=useRef(null),[current,setCurrent]=useState(side),[zoom,setZoom]=useState(1)
 useEffect(()=>{const el=dialog.current;el.showModal();return()=>el.close()},[])
 return <dialog ref={dialog} className={styles.zoomDialog} onCancel={e=>{e.preventDefault();onClose()}} aria-label="Zoomed card image"><header><h2>{card.metadata.player} · {current}</h2><button onClick={onClose} aria-label="Close image zoom">Close ×</button></header><nav aria-label="Image side">{['front','back'].map(s=><button key={s} aria-pressed={current===s} onClick={()=>{setCurrent(s);setZoom(1)}}>{s}</button>)}<label>Zoom <input type="range" min="1" max="4" step="0.1" value={zoom} onChange={e=>setZoom(Number(e.target.value))}/></label><button onClick={()=>setZoom(1)}>Fit</button></nav><div className={styles.zoomCanvas}><img src={card.images[current].url} alt={`${current} of ${card.metadata.player}, enlarged`} style={zoom===1?{width:'100%',height:'68vh',objectFit:'contain'}:{width:zoom*100+'%',maxWidth:'none',height:'auto'}}/></div></dialog>
}
export default forwardRef(function ListingComposer({cardId,onUpdated,editOnly=false,proposed},ref){
 const [loaded,setLoaded]=useState(null),[draft,setDraft]=useState(null),[form,setForm]=useState(null),[busy,setBusy]=useState(''),[error,setError]=useState(''),[saveState,setSaveState]=useState(''),[dirty,setDirty]=useState(false),[verification,setVerification]=useState(null),[policies,setPolicies]=useState(null),[conditions,setConditions]=useState(null),[duplicateCheck,setDuplicateCheck]=useState(null),[zoomSide,setZoomSide]=useState(null)
 const live=useRef(true),formRef=useRef(null),draftRef=useRef(null),loadedRef=useRef(null),lastSaved=useRef(''),tail=useRef(Promise.resolve()),timer=useRef(null),duplicatePanel=useRef(null)
 useEffect(()=>{live.current=true;let active=true;fetch(`${endpoint}?cardId=${encodeURIComponent(cardId)}&marketplace=ebay`).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);if(!active)return;const value={...d.draft.data,...(editOnly&&proposed?{title:proposed}:{}),attributes:{'Card Size':'','Material':'','Print Run':'',...d.draft.data.attributes},checks:d.sourceChanged||d.paymentPolicyCorrected?emptyChecks:(d.draft.data.checks||emptyChecks),duplicateAcknowledged:d.sourceChanged||editOnly&&proposed&&proposed!==d.draft.data.title?[]:(d.draft.data.duplicateAcknowledged||[])};loadedRef.current=d;draftRef.current=d.draft;formRef.current=value;lastSaved.current=d.paymentPolicyCorrected?'':JSON.stringify(value);setLoaded(d);setDraft(d.draft);setForm(value);if(d.draft.status==='verified'&&!d.sourceChanged)setVerification(d.draft.verified)}).catch(e=>active&&setError(e.message));return()=>{active=false;live.current=false;clearTimeout(timer.current)}},[cardId])
 useEffect(()=>{let active=true;fetch(`${endpoint}?conditions=1`).then(r=>r.ok?r.json():null).then(d=>active&&setConditions(d)).catch(()=>{});fetch(`${endpoint}?policies=1`).then(r=>r.ok?r.json():null).then(d=>active&&setPolicies(d)).catch(()=>{});return()=>{active=false}},[])
 const locked=draft&&['published','publishing','uncertain'].includes(draft.status)
 const titleToCheck=form?.title?.trim()
 const currentDuplicateCheck=duplicateCheck?.title===titleToCheck?duplicateCheck:null
 const duplicateMatches=currentDuplicateCheck?.matches||[]
 const duplicatePending=Boolean(titleToCheck&&!locked&&!currentDuplicateCheck)
 const unresolvedDuplicates=duplicateMatches.some(match=>match.sameCopy||!form?.duplicateAcknowledged?.includes(match.id))
 useEffect(()=>{
  if(!titleToCheck||locked)return
  const controller=new AbortController()
  const timer=setTimeout(async()=>{
   try{
    const query=new URLSearchParams({duplicates:'1',cardId,title:titleToCheck})
    const response=await fetch(endpoint+'?'+query,{cache:'no-store',signal:controller.signal})
    if(!response.ok)throw Error('Check unavailable')
    const data=await response.json()
    if(!controller.signal.aborted)setDuplicateCheck({title:titleToCheck,matches:data.matches})
   }catch{
    if(!controller.signal.aborted)setDuplicateCheck({title:titleToCheck,error:true})
   }
  },250)
  return()=>{clearTimeout(timer);controller.abort()}
 },[cardId,titleToCheck,locked])

 function queueSave(snapshot=formRef.current){if(!snapshot||!loadedRef.current||['published','publishing','uncertain'].includes(draftRef.current?.status))return Promise.resolve(draftRef.current);const json=JSON.stringify(snapshot);tail.current=tail.current.catch(()=>{}).then(async()=>{if(json===lastSaved.current&&draftRef.current?.id)return draftRef.current;if(live.current)setSaveState('Saving…');const d=await api({action:'save',cardId,revision:draftRef.current.revision,sourceRevision:loadedRef.current.sourceRevision,data:snapshot});draftRef.current=d;lastSaved.current=json;if(live.current){setDraft(d);setSaveState('Saved');if(JSON.stringify(formRef.current)===json)setDirty(false)}onUpdated?.();return d});return tail.current}
 useImperativeHandle(ref,()=>({flush:()=>{clearTimeout(timer.current);return loadedRef.current?.paymentPolicyCorrected&&!dirty||JSON.stringify(formRef.current)===lastSaved.current?tail.current:queueSave()}}))
 useEffect(()=>{clearTimeout(timer.current);if(!dirty||busy||locked)return;timer.current=setTimeout(()=>queueSave().catch(e=>{if(live.current){setError(e.message);setSaveState('Not saved')}}),900);return()=>clearTimeout(timer.current)},[form,dirty,busy,locked])
 function change(key,value){const previous=formRef.current,next={...previous,[key]:value,checks:emptyChecks}
  if(key==='title')next.duplicateAcknowledged=[]
  if(key==='price')next.priceSource='Your edited asking price'
  if(key==='format'&&value==='auction')next.includeStorefront=false
  if(key==='format'&&previous.paymentPolicySelection!=='manual'){next.paymentProfileId=defaultPaymentPolicy(value).id;next.paymentPolicySelection='automatic'}
  if(key==='paymentProfileId')next.paymentPolicySelection=value===defaultPaymentPolicy(previous.format).id?'automatic':'manual'
  formRef.current=next;setForm(next);setDirty(true);setVerification(null);setSaveState('Unsaved changes');setError('')}
 async function run(label,fn){clearTimeout(timer.current);setBusy(label);setError('');try{await fn()}catch(e){if(e.duplicates?.length){
  setDuplicateCheck({title:formRef.current.title.trim(),matches:e.duplicates})
  requestAnimationFrame(()=>duplicatePanel.current?.scrollIntoView({block:'nearest'}))
 }else setError(e.message)}finally{setBusy('')}}
 async function confirmCard(){const snapshot={...formRef.current,checks:allChecks};formRef.current=snapshot;setForm(snapshot);await run('Checking with eBay',async()=>{const d=await queueSave(snapshot),v=await api({action:'verify',id:d.id,revision:d.revision});setVerification(v);const verified={...d,status:'verified',verified:v};draftRef.current=verified;setDraft(verified);setDirty(false);onUpdated?.()})}
 async function publish(){await run('Listing on eBay',async()=>{try{const result=await api({action:'publish',id:draftRef.current.id,revision:draftRef.current.revision,confirmed:true}),published={...draftRef.current,status:'published',result};draftRef.current=published;setDraft(published);setVerification(null);onUpdated?.()}catch(e){const r=await fetch(`${endpoint}?cardId=${encodeURIComponent(cardId)}&marketplace=ebay`);if(r.ok){const current=await r.json();draftRef.current=current.draft;setDraft(current.draft);if(current.draft.status!=='verified')setVerification(null)}if(/Verify this draft again/i.test(e.message))setVerification(null);throw e}})}
 const selectedCondition=conditions?.itemConditions?.find(c=>String(c.conditionId)===form?.conditionId),descriptors=selectedCondition?.conditionDescriptors||[]
 function descriptor(name,value,free=false){const rest=form.conditionDescriptors.filter(c=>c.name!==String(name));change('conditionDescriptors',value?[...rest,{name:String(name),...(free?{additionalInfo:value}:{value})}]:rest)}
 const field=(key,label,props={})=><label>{label}<input value={form[key]??''} onChange={e=>change(key,e.target.value)} {...props}/></label>
 if(!form)return <section className={styles.composer}>{error?<p role="alert" className={styles.error}>{error}</p>:<p role="status">Loading listing details…</p>}</section>
 const metadata=loaded.card.metadata,total=quoteTotal(verification),actual=draft?.result?.feeReport,policyGroups=[['shippingProfileId','Shipping policy','shipping','fulfillmentPolicyId'],['paymentProfileId','Payment policy','payment','paymentPolicyId'],['returnProfileId','Return policy','returns','returnPolicyId']]
 const attribute = (name,label=name) => <label key={name}>{label}<input aria-label={label}
  value={form.attributes[name] ?? ''}
  onChange={event=>change('attributes',{...form.attributes,[name]:event.target.value})}
 /></label>
 const attributes=form.attributes, signed=normalized(attributes.Autographed)==='yes'
 const graded=form.conditionId==='2750'
 const exceptions=Object.entries(routineAttributes).filter(([name,expected])=>normalized(attributes[name])&&normalized(attributes[name])!==expected)
 const locationException=!['midlothian, virginia','midlothian, va'].includes(normalized(form.location))||form.postalCode!=='23113'
 const hiddenAttributes=new Set([...priorityAttributes.map(([name])=>name),...autographDetails,'Professional Grader','Grade'])
 const otherAttributes=[...new Set([...Object.keys(attributes),...Object.keys(routineAttributes),'Autographed'])].filter(name=>!hiddenAttributes.has(name))
 const review=loaded.parallelReview,reference=review?.reference,copy=review?.copy
 const releaseMatches=copy&&[[attributes.Season,copy.year],[attributes.Set,copy.set],[attributes.Manufacturer,copy.brand],[attributes.Sport,copy.sport]].every(([a,b])=>normalized(a)===normalized(b))
 const finish=attributes['Parallel/Variety']?.trim()||review?.candidate||''
 const verifiedFinish=reference&&releaseMatches&&
  [[attributes['Player/Athlete'],copy.player],[attributes['Card Number'],copy.number],[metadata.family||copy.family,reference.family],[attributes.Sport,reference.sport],[finish,reference.parallel]].every(([a,b])=>normalized(a)===normalized(b))
 const verifiedRun=verifiedFinish&&reference.printRun&&normalized(attributes['Print Run'])===normalized(reference.printRun)
 const referenceListsFinish=finish&&releaseMatches&&review.options.some(name=>normalized(name)===normalized(finish))
 const finishMessage=verifiedFinish?'Exact checklist match.'
  : referenceListsFinish?'Listed in the set reference. Exact-copy verification is pending.'
  : review?.candidate&&normalized(finish)===normalized(review.candidate)?'Visual suggestion: '+finish+'. Exact checklist match pending.'
  : finish?'No exact checklist match recorded for this finish.'
  : review?.confirmed?'Base / no parallel recorded.':'No parallel entered.'
 return <article className={styles.composer} aria-label="Card listing review"><header className={styles.cardHeading}><div><p>{metadata.year} {metadata.brand} {metadata.set} · #{metadata.number}</p><h2>{metadata.player}</h2></div><span role="status">{busy||saveState||(draft.id?'Saved draft':'Ready to review')}</span></header>{error&&<p role="alert" className={styles.error}>{error}</p>}{loaded.availabilityError&&draft.status!=='published'&&<p className={styles.error}>{loaded.availabilityError}</p>}{loaded.sourceChanged&&<p className={styles.notice}>The card or photos changed since the saved draft. Review them against these current images.</p>}{loaded.paymentPolicyCorrected&&<p className={styles.notice}>Updated this draft to eetee Payments BIN. Review fees again before listing.</p>}
 {!locked&&duplicateMatches.length>0&&<section className={styles.dupNotice} ref={duplicatePanel} aria-label="Matching eBay listings">
  <h3>{duplicateMatches.some(match=>match.sameCopy)?'This copy is already listed or scheduled':'Matching eBay listings'}</h3>
  {duplicateMatches.map(match=><div key={match.id}>
   <a href={'https://www.ebay.com/itm/'+match.id} target="_blank" rel="noreferrer">{match.title} ↗</a>
   {!match.sameCopy&&<label className={styles.duplicateCheck}><input type="checkbox" disabled={!!busy} checked={form.duplicateAcknowledged.includes(match.id)} onChange={e=>change('duplicateAcknowledged',e.target.checked?[...form.duplicateAcknowledged,match.id]:form.duplicateAcknowledged.filter(id=>id!==match.id))}/> I checked that this is a different physical copy.</label>}
  </div>)}
 </section>}
 {!locked&&duplicatePending&&<p className={styles.hint} role="status">Checking active and scheduled eBay listings…</p>}
 {!locked&&currentDuplicateCheck?.error&&<p className={styles.hint}>The early duplicate check is unavailable. eBay listings will be checked when you confirm.</p>}

 <div className={styles.photos}>{['front','back'].map(side=><button key={side} onClick={()=>setZoomSide(side)} aria-label={`Zoom ${side} image`}><img src={loaded.card.images[side].url} alt={`${side} of ${metadata.player}`}/><span>{side} · click to zoom</span></button>)}</div>
 {draft.status==='published'&&<section className={styles.receipt}><h3>Listed on eBay</h3><a href={draft.result?.url} target="_blank" rel="noreferrer">View listing ↗</a><p>{actual?.total!=null?`Actual listing fee reported by eBay: ${dollars(actual.total,actual.currency)}`:draft.result?.fees?.length?`Publication fee response: ${draft.result.fees.map(f=>f.name+' '+dollars(f.amount,f.currency)).join(' · ')}`:'eBay returned no positive listing fees at publication.'}</p><p>Publication fees can differ from the earlier validation estimate.</p></section>}
 {['publishing','uncertain'].includes(draft.status)&&<p className={styles.notice}>Publication status needs reconciliation in eBay Seller Hub before another submission.</p>}
 <fieldset className={styles.fields} disabled={!!busy||!!locked}><section><h3>Listing copy</h3>{field('title',`Listing title · ${form.title.length}/80`,{maxLength:80,readOnly:editOnly})}<div className={styles.attributes}>{priorityAttributes.map(([name,label])=>attribute(name,label))}</div>
 <p className={styles.hint}>{finishMessage}{attributes['Print Run']?.trim()&&(verifiedRun?' Checklist confirms the print run.':' Print run has no matching checklist evidence.')}</p>
 {signed&&<section><h3>Autograph details</h3><div className={styles.attributes}>{autographDetails.map(name=>attribute(name))}</div></section>}
 {(exceptions.length>0||locationException)&&<section className={styles.notice}><h3>Check these listing details</h3>
  {exceptions.map(([name])=><p key={name}>{name} · {attributes[name]}</p>)}
  {locationException&&<p>Item location · {[form.location,form.postalCode].filter(Boolean).join(' ')||'Missing'}</p>}
 </section>}<label>Description<textarea rows={4} maxLength={10000} value={form.description} onChange={e=>change('description',e.target.value)}/></label>{!editOnly&&<><div className={styles.row}><label>{form.format==='auction'?'Starting bid':'Asking price'} (USD)<input type="number" min="0.01" step="0.01" value={form.price??''} onChange={e=>change('price',e.target.value===''?null:Number(e.target.value))}/></label><label>Format<select value={form.format} onChange={e=>change('format',e.target.value)}><option value="fixed">Buy It Now</option><option value="auction">Auction</option></select></label>{form.format==='auction'&&<label>Duration<select value={form.duration} onChange={e=>change('duration',Number(e.target.value))}>{[3,5,7,10].map(n=><option key={n} value={n}>{n} days</option>)}</select></label>}</div>{loaded.card.capture?.basis&&<p className={styles.hint}>{loaded.card.capture.basis}</p>}<p className={styles.hint}>{form.priceSource}. {loaded?.card?.capture?'Offers are disabled for batch recommendations.':'Offers are enabled for your review on BIN listings above $2.'}</p>{form.format==='auction'&&<div className={styles.row}><label>Auction start<select value={form.startMode||''} onChange={e=>change('startMode',e.target.value)}><option value="">Choose start</option><option value="now">When published</option><option value="scheduled">Scheduled time</option></select></label>{form.startMode==='scheduled'&&<label>Start in your local time<input type="datetime-local" value={form.startAt?new Date(Date.parse(form.startAt)-new Date(form.startAt).getTimezoneOffset()*60000).toISOString().slice(0,16):''} onChange={e=>change('startAt',e.target.value?new Date(e.target.value).toISOString():'')}/></label>}</div>}</>}</section>
 <section><h3>Condition & item attributes</h3><div className={styles.row}><label>Card condition<select aria-label="Card condition" value={form.conditionId} onChange={e=>{const next={...formRef.current,conditionId:e.target.value,conditionDescriptors:[],checks:emptyChecks};formRef.current=next;setForm(next);setDirty(true);setVerification(null)}}><option value="4000">Ungraded</option><option value="2750">Professionally graded</option></select></label>{field('conditionDescription','Condition notes')}</div>{graded&&<h3>Grading details</h3>}{graded&&(attributes['Professional Grader']||attributes.Grade)&&<p className={styles.hint}>Saved grading details · {[attributes['Professional Grader'],attributes.Grade].filter(Boolean).join(' ')}</p>}{descriptors.map(c=>{const name=String(c.conditionDescriptorId),current=form.conditionDescriptors.find(v=>v.name===name),values=c.conditionDescriptorValues||[];return <label key={name}>{c.conditionDescriptorName}{values.length?<select aria-label={c.conditionDescriptorName} value={current?.value||''} onChange={e=>descriptor(name,e.target.value)}><option value="">Choose {c.conditionDescriptorName}</option>{values.map(v=><option key={v.conditionDescriptorValueId} value={String(v.conditionDescriptorValueId)}>{v.conditionDescriptorValueName}</option>)}</select>:<input maxLength={30} aria-label={c.conditionDescriptorName} value={current?.additionalInfo||''} onChange={e=>descriptor(name,e.target.value,true)}/>}</label>})}{!conditions&&<button type="button" onClick={()=>run('Loading conditions',async()=>{const r=await fetch(`${endpoint}?conditions=1`),d=await r.json();if(!r.ok)throw Error(d.error);setConditions(d)})}>Load eBay condition choices</button>}<details><summary>All other item specifics</summary><div className={styles.attributes}>{otherAttributes.map(name=>attribute(name))}</div><button type="button" onClick={()=>{const name=window.prompt('Attribute name')?.trim();if(name&&!Object.hasOwn(attributes,name))change('attributes',{...attributes,[name]:''})}}>+ Add attribute</button></details><p className={styles.hint}>Leave unsupported attributes blank. </p></section>
 <section><h3>Shipping & listing terms</h3><div className={styles.row}>{policyGroups.map(([key,label,group,idKey])=><label key={key}>{label}<select aria-label={label} value={form[key]} onChange={e=>change(key,e.target.value)}>{policies?.[group]?.length?policies[group].map(p=><option key={p[idKey]} value={p[idKey]}>{p.name}</option>):(group==='shipping'?[['271539890012','Standard Envelope · up to $20'],['271651693012','USPS Ground Advantage']]:group==='payment'?paymentPolicies.map(({id,name})=>[id,name]):[['271540455012','Existing return policy']]).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>)}</div><div className={styles.row}>{[['length','Length (in)'],['width','Width (in)'],['height','Thickness (in)'],['weightOz','Weight (oz)']].map(([key,label])=><label key={key}>{label}<input type="number" min="0.01" step="0.01" value={form.package?.[key]??''} onChange={e=>change('package',{...form.package,[key]:e.target.value===''?null:Number(e.target.value)})}/></label>)}</div><details><summary>Item location</summary><div className={styles.row}>{field('location','Item location')}{field('postalCode','Postal code')}</div></details><a href="/api/ebay/connect">Connect / reconnect eBay ↗</a></section>

 </fieldset>
 {!locked&&!editOnly&&<footer className={styles.actions}>{verification&&!dirty?<section className={styles.feeReview}><p className={styles.kicker}>2 · REVIEW FEES & CONFIRM</p><h3>eBay validation estimate: {total==null?'No total returned':dollars(total,verification.feeReport?.currency||'USD')}</h3><p>{verification.allowance?.storeLevel?`Your ${verification.allowance.storeLevel} Store has monthly zero-insertion-fee allowances. `:''}eBay’s validation estimate may omit allowance or promotional discounts. The amount returned when published can be lower, including $0.00. This is not a posted charge. Selling fees apply separately if the card sells.</p><p>{form.format==='auction'?`${form.duration}-day auction · starting bid`:'Buy It Now'} {dollars(form.price)} · {form.title}</p>{verification.warnings?.map((w,i)=><p key={i}>{w}</p>)}<details><summary>eBay fee details</summary>{(verification.feeReport?.entries||verification.fees||[]).map((f,i)=><p key={i}>{f.name}: {dollars(f.amount,f.currency)}{f.promotionalDiscount!=null?` · discount reported ${dollars(f.promotionalDiscount,f.currency)}`:''}</p>)}<p>ListingFee is the total; its components are not added again.</p><a href="https://www.ebay.com/help/selling/listings/listing-tips/free-listings?id=4163" target="_blank" rel="noreferrer">eBay allowance rules ↗</a></details><button className={styles.primary} disabled={!!busy||duplicatePending||unresolvedDuplicates} onClick={publish}>Confirm & list on eBay</button><p className={styles.hint}>This publishes the listing and reserves this copy from new eetee checkouts.</p></section>:<div><p className={styles.hint}>Confirming covers the photos, identity, copy, attributes and listing terms above. eBay validation uploads these two photos and listing details before showing its fee estimate.</p><div className={styles.row}><button className={styles.primary} disabled={!!busy||!!loaded.availabilityError||duplicatePending||unresolvedDuplicates} onClick={confirmCard}>1 · Confirm card & review fees</button><button disabled={!!busy} onClick={()=>run('Saving draft',()=>queueSave())}>Save draft</button></div></div>}</footer>}{zoomSide&&<PhotoZoom side={zoomSide} card={loaded.card} onClose={()=>setZoomSide(null)}/>}</article>
})
