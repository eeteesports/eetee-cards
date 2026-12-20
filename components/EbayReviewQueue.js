'use client'

import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {lotAmount,lotTeam} from '../lib/teamLotTerms.mjs'
import proTeams from '../data/team-logos.json'
import {createPortal} from 'react-dom'
import QueuePhotoEditor from './QueuePhotoEditor'
import {publicationRequest} from '../lib/readyPublication.mjs'
import {titleKey as matchKey} from '../lib/listingDuplicates.mjs'
import Composer from './ListingComposer'
import {auctionInstant,destination,destinations,easternTime,holding,initialTerms,parallelLabel,readyBadges,readyTitle,termsError} from '../lib/readyTerms.mjs'
import {matches,normalize} from '../lib/inventoryLookup.mjs'
import {readyCount,toList} from '../lib/workflowCounts.mjs'
import styles from './EbayReviewQueue.module.css'

const endpoint='/api/admin/listings'
const money=(amount,currency='USD')=>new Intl.NumberFormat('en-US',{style:'currency',currency}).format(amount)
const filters=[
 ['all','To review',()=>true],
 ['price','Needs price',card=>card.price==null && card.listingTerms?.format!=='auction'],
 ['suggested','Recommended',card=>card.suggestedPrice!=null],
 ['drafts','Drafts',card=>!!card.listingTerms],
]
const formats=[['fixed','Buy It Now'],['auction','Auction'],['teamlot','Team Lots'],['keep','Don’t List']]
const without=(obj,ids)=>Object.fromEntries(Object.entries(obj).filter(([id])=>!ids.has(id)))
const dateLabel=iso=>new Date(iso).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' ET'
async function request(url,body) {
 const r=await fetch(url,body?{method:'POST',keepalive:body.action==='run',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'})
 const data=await r.json()
 if(!r.ok)throw Error(data.error||'Could not verify this change. Refresh to check its status.')
 return data
}

async function prepare(card,terms) {
 const problem=termsError(terms)
 if(problem)throw Error(problem)
 const kind=destination(terms),auction=kind==='auction'
 const price=holding(kind)?null:Number(kind==='teamlot'?lotAmount(terms):auction?terms.bid:terms.bin)
 const title=terms.title.trim()||card.title
 const team=kind==='teamlot'?lotTeam(card,title,Object.keys(proTeams)):null
 if(kind==='teamlot'&&!team)throw Error('Confirm the team in the card details first.')
 const summary={card,terms,kind,price,title,team}
 if(['ebay','auction','both','site'].includes(kind)){
  // An edited title must not wait on a live seller query. The worker
  // checks it again and returns any new matches to the top of Ready.
  const matches=matchKey(title)===matchKey(card.title)?card.matches||[]:kind==='site'?
   (await request(endpoint+'?'+new URLSearchParams({duplicates:'1',cardId:card.id,title}))).matches:[]
  if(matches.some(m=>m.sameCopy))throw Error('This physical copy is already listed or scheduled.')
  summary.matches=matches
  if(kind!=='site')return {...summary,queued:true,data:{duration:terms.duration,bestOfferEnabled:terms.offers,
    startAt:auction&&terms.startMode==='scheduled'?auctionInstant(terms.startAt):null}}
 }
 const detail=await request(endpoint+'?'+new URLSearchParams({cardId:card.id}))
 const {draft,sourceRevision,availabilityError}=detail
 if(availabilityError)throw Error(availabilityError)
 const changed=['player','year','set','number','parallel','serial'].some(k=>normalize(card[k])!==normalize(detail.card.metadata[k]))
 if(changed || card.revision!==detail.card.revision || (detail.card.decision?.revision||0)!==card.decisionRevision ||
    !['draft','verified'].includes(draft.status) || draft.revision!==(card.listingTerms?.revision||0))
   throw Error('Card or draft changed. Refresh and review it again.')
 return {...summary,local:{action:'decide',kind,price,title,cardId:card.id,revision:draft.revision,
  decisionRevision:card.decisionRevision,sourceRevision}}
}

async function applyChoice({local,terms,matches=[]}){
 const problem=termsError(terms)
 if(problem)throw Error(problem)
 const result=await request(endpoint,{...local,confirmed:true,acknowledged:matches.map(m=>m.id)})
 if(result.cardId!==local.cardId||result.kind!==local.kind)throw Error('Refresh before retrying.')
 return result
}

const queueAction=body=>request('/api/admin/ebay-queue',body)

async function each(items,work) {
 const results=[]
 for(let i=0;i<items.length;i+=2) {
  results.push(...await Promise.all(items.slice(i,i+2).map(async item=>{
   try{return {item,value:await work(item)}}catch(error){return {item,error:error.message}}
  })))
 }
 return results
}

function Dialog({name,children,close,busy,wide=false}) {
 const ref=useRef()
 useEffect(()=>{
  const el=ref.current,overflow=document.body.style.overflow
  document.body.style.overflow='hidden'
  el.showModal()
  return ()=>{el.close();document.body.style.overflow=overflow}
 },[])
 return <dialog ref={ref} aria-label={name} data-wide={wide} className={styles.dialog}
  onCancel={e=>{e.preventDefault();if(!busy)close()}}>
  {children}
 </dialog>
}

function Auction({item,terms,save,close}) {
 const [t,set]=useState({...terms,format:'auction'})
 const change=patch=>set(current=>({...current,...patch}))
 const [date,time]=t.startAt.split('T')
 const error=termsError({...t,title:undefined})
 return <Dialog name="Auction settings" close={close}>
  <form onSubmit={e=>{e.preventDefault();if(!error)save(t)}}>
   <h2>Auction settings</h2>
   <p>{terms.title}</p>
   <div className={styles.auctionGrid}>
    <label>Starting bid ($)<input type="text" inputMode="decimal" required value={t.bid} onChange={e=>change({bid:e.target.value})}/></label>
    <label>Duration<select value={t.duration} onChange={e=>change({duration:+e.target.value})}>
     {[3,5,7,10].map(d=><option key={d} value={d}>{d} days</option>)}
    </select></label>
    <label className={styles.full}>Start<select value={t.startMode} onChange={e=>change({startMode:e.target.value})}>
     <option value="scheduled">Schedule on eBay</option><option value="now">When published</option>
    </select></label>
    {t.startMode==='scheduled'&&<>
     <label>Start date<input type="date" required min={easternTime(Date.now()).slice(0,10)} value={date} onChange={e=>change({startAt:e.target.value+'T'+time})}/></label>
     <label>Time (Eastern)<input type="time" required value={time} onChange={e=>change({startAt:date+'T'+e.target.value})}/></label>
    </>}
    <label className={styles.full+' '+styles.check}><input type="checkbox" checked={t.offers} onChange={e=>change({offers:e.target.checked})}/>Allow Best Offer</label>
   </div>
   {error&&<p role="alert" className={styles.error}>{error}</p>}
   <div className={styles.actions}><button type="button" onClick={close}>Cancel</button><button type="submit" disabled={!!error} className={styles.primary}>Apply auction settings</button></div>
  </form>
 </Dialog>
}

function Failures({items}){
 return items.length>0?<div role="alert" className={styles.error}>{items.map(f=><p key={f.id}><strong>{f.title}</strong> · {f.stage} · {f.error}</p>)}</div>:null
}
function Confirmation({entries,failed,busy,publish,close}) {
 const ebay=entries.filter(e=>e.queued)
 const [answers,setAnswers]=useState({})
 const pending=entries.some(e=>e.matches?.length&&!answers[e.card.id])
 const accepted=entries.filter(e=>answers[e.card.id]!=='skip')
 const kept=entries.filter(e=>holding(e.kind)).length
 const lots=entries.filter(e=>e.kind==='teamlot').length
 const saleCount=accepted.length-kept-lots
 const label=[saleCount?'Publish '+saleCount:'',lots?'Move '+lots+' to Team Lots':'',kept?'Keep '+kept:''].filter(Boolean).join(' · ')
 return <Dialog name="Confirm decisions" close={close} busy={busy} wide>
  <h2>Confirm decisions</h2>
  <Failures items={failed}/>
  {entries.some(e=>e.kind==='both')&&<p>Cards listed in both places appear on eetee.cards with a Buy on eBay link. Each copy has one checkout.</p>}
  {kept>0&&<p>Kept cards stay in inventory and are removed from sale on eetee.cards.</p>}
  {lots>0&&<p>Team Lots keeps these cards in inventory at the prices below. They won’t be listed individually.</p>}
  <ul className={styles.summary}>{[...entries].sort((a,b)=>(b.matches?.length||0)-(a.matches?.length||0)).map(({card,kind,price,title,data,matches,team})=>
   <li key={card.id}><strong>{title}</strong><div>{destinations[kind]}
    {kind==='teamlot'?' · '+team+' · '+money(price):kind==='auction'?' · '+data.duration+' days · '+money(price)+' starting bid · '+(data.startAt?dateLabel(data.startAt):'Start immediately')+' · Offers '+(data.bestOfferEnabled?'on':'off'):price!=null?' · Buy It Now '+money(price):''}
   </div>
   {!!matches?.length&&<fieldset className={styles.duplicate} disabled={busy}>
    <legend>You already have this card listed. Is this a different copy?</legend>
    {matches.map(m=><a key={m.id} href={'https://www.ebay.com/itm/'+m.id} target="_blank" rel="noreferrer">{m.title} · {m.id} ↗</a>)}
    <label><input type="radio" name={card.id} checked={answers[card.id]==='yes'} onChange={()=>setAnswers(v=>({...v,[card.id]:'yes'}))}/>
      {kind==='both'||kind==='ebay'?' Yes, this is a separate, distinguishable copy for a new listing.':' Yes, this is a separate physical copy.'}</label>
    <label><input type="radio" name={card.id} checked={answers[card.id]==='skip'} onChange={()=>setAnswers(v=>({...v,[card.id]:'skip'}))}/> Skip this card and keep it in Ready</label>
   </fieldset>}
  </li>)}</ul>
  {ebay.length>0&&<p>eBay checks run in the background. Listings with a positive fee quote stop in Flagged. If eBay can’t confirm your limits, the card stays in Ready.</p>}
  <div className={styles.actions}>
   <button disabled={busy} onClick={close}>Back to edit</button>
   <button className={styles.primary} disabled={busy||pending} onClick={()=>publish(accepted)}>{busy?'Saving…':label||'Keep in Ready'}</button>
  </div>
 </Dialog>
}

function ReadyPhotos({item,open}){
 const [peek,setPeek]=useState(null)
 const dismiss=()=>setPeek(null)
 function preview(event,side){
  if(event.pointerType!=='mouse'||!window.matchMedia('(any-hover:hover)').matches)return
  const box=event.currentTarget.getBoundingClientRect()
  const right=window.innerWidth-box.right>box.left
  const room=(right?window.innerWidth-box.right:box.left)-28
  if(room<160)return
  const height=Math.min(window.innerHeight-32,490)
  const top=Math.max(16,Math.min(window.innerHeight-height-16,(box.top+box.bottom-height)/2))
  setPeek({side,style:{top,maxHeight:height,maxWidth:Math.min(room,430),
    [right?'left':'right']:(right?box.right:window.innerWidth-box.left)+12}})
 }
 useEffect(()=>{
  if(!peek)return
  const key=e=>{if(e.key==='Escape')dismiss()}
  window.addEventListener('keydown',key)
  window.addEventListener('scroll',dismiss,true)
  window.addEventListener('blur',dismiss)
  window.addEventListener('resize',dismiss)
  return ()=>{
   window.removeEventListener('keydown',key)
   window.removeEventListener('scroll',dismiss,true)
   window.removeEventListener('blur',dismiss)
   window.removeEventListener('resize',dismiss)
  }
 },[peek])
 return <>
  <div className={styles.photos}>{['front','back'].map(side=>
   <button key={side} type="button" aria-label={'Enlarge '+side+' of '+item.player} onPointerEnter={e=>preview(e,side)} onPointerLeave={dismiss} onPointerDown={dismiss}
    onClick={()=>{dismiss();open('photo',side)}}>
    <img src={item[side]} alt={side+' of '+item.player} loading="lazy" decoding="async"/>
    <span>{side}</span>
   </button>)}</div>
  {peek&&createPortal(<img alt="" aria-hidden="true" className={styles.peek} style={peek.style} src={item[peek.side]}/>,document.body)}
 </>
}

function ReadyRow({item,terms,selected,disabled,update,toggle,open,error}) {
 const fixed=terms.format==='fixed',auction=terms.format==='auction'
 const lot=terms.format==='teamlot',priced=fixed||lot
 const issue=error||(selected?termsError(terms):'')
 const finish=parallelLabel(item.parallel)
 return <article className={styles.row} data-selected={selected} aria-label={item.title}>
  <input className={styles.select} aria-label={'Select '+item.title} type="checkbox" checked={selected} disabled={disabled} onChange={toggle}/>
  <ReadyPhotos item={item} open={open}/>
  <div className={styles.identity}>
   {lot?<strong>{terms.title||item.title}</strong>:<label className={styles.title}>
    <span>Proposed eBay listing title <b data-limit={terms.title.length===80}>{terms.title.length}/80</b></span>
    <textarea aria-label={'Proposed eBay listing title for '+item.player} maxLength={80} rows={2} disabled={disabled}
     value={terms.title} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}
     onChange={e=>update({title:e.target.value.replace(/[\r\n]+/g,' ').slice(0,80)})}/>
   </label>}
   <div className={styles.badges}>{item.badges.map(b=><span key={b.label} title={b.title} data-badge={b.label}>{b.label}{b.detail?' '+b.detail:''}</span>)}</div>
   {finish&&<div className={styles.parallel}><span>Parallel</span> {finish}</div>}
   <div className={styles.basis}>
    {item.suggestedPrice!=null&&<b>{money(item.suggestedPrice)} suggested{item.priceSource?' from '+item.priceSource:''}{lot?' individually':''}</b>}
    {item.priceBasis&&<div>{item.priceBasis}</div>}
    {item.priceNote&&<div>{item.priceNote}</div>}
    {item.soldSearch&&<div className={styles.comps}>
     <a href={item.soldSearch} target="_blank" rel="noreferrer">Search eBay sold</a>
     <a href={item.activeSearch} target="_blank" rel="noreferrer">Active listings</a>
     {item.priceLinks?.length>0&&<details>
      <summary>Examples</summary>
      {item.priceLinks.map(link=><a key={link.url} href={link.url} target="_blank" rel="noreferrer" title={link.title}>{link.label}</a>)}
     </details>}
    </div>}
   </div>
   {item.listingTerms&&!lot&&<small>Saved draft</small>}
   {item.matches?.length>0&&<p className={styles.error}>Existing eBay listing · Confirm a separate copy in Review decisions.</p>}
   {item.feedback&&!item.matches?.length&&<p className={styles.error}>{item.feedback}</p>}
  </div>
  <div className={styles.decision}>
   <div role="group" className={styles.formats} aria-label={'Listing format for '+item.player}>
    {formats.map(([key,label])=><button type="button" key={key} disabled={disabled} aria-pressed={key===terms.format}
     onClick={()=>key==='auction'?open('auction'):update({format:key})}>{label}</button>)}
   </div>
   {lot&&<small>{lotTeam(item,terms.title||item.title,Object.keys(proTeams))||'Confirm team'} · No individual listing</small>}
   {auction&&<button type="button"  className={styles.settings} disabled={disabled} onClick={()=>open('auction')}>
    {money(+terms.bid)} · {terms.duration} days · Offers {terms.offers?'on':'off'}<br/>
    {terms.startMode==='scheduled'?dateLabel(auctionInstant(terms.startAt)):'When published'} · <u>Edit</u>
   </button>}
   {terms.format==='keep'&&<label className={styles.reason}>Reason
    <select disabled={disabled} value={terms.reason} onChange={e=>update({reason:e.target.value})}>
     <option value="hold">Hold for later</option>
     <option value="collection">Personal collection</option>
    </select>
   </label>}
   {fixed&&terms.ebay&&<button className={styles.link} type="button" disabled={disabled} onClick={()=>open('detail')}>eBay draft</button>}
  </div>
  <div className={styles.price}>
   <label>List price
    <span data-disabled={!priced}><b>$</b><input aria-label={'List price for '+item.player} type="text" inputMode="decimal" autoComplete="off"
     value={lot?terms.lot:fixed?terms.bin:''} placeholder={lot?'1.00':fixed?'':'N/A'} disabled={!priced||disabled} onChange={e=>update(lot?{lot:e.target.value}:{bin:e.target.value,lot:e.target.value})}/></span>
   </label>
   {lot&&<small>Per card · defaults to $1</small>}
   {fixed&&item.siteAsk!=null&&<button disabled={disabled} className={styles.link} onClick={()=>update({bin:item.siteAsk.toFixed(2),lot:item.siteAsk.toFixed(2)})}>Use site price {money(item.siteAsk)}</button>}
  </div>
  <fieldset className={styles.locations} disabled={disabled||!fixed}><legend>Location</legend>
   <label><input type="checkbox" checked={auction||fixed&&terms.ebay} onChange={e=>update({ebay:e.target.checked})}/>eBay</label>
   <label><input type="checkbox" checked={fixed&&terms.site} onChange={e=>update({site:e.target.checked})}/>eetee.cards</label>
  </fieldset>
  {issue&&<div role="alert" className={styles.rowError}>{issue}{error&&auction&&<button className={styles.link} onClick={()=>open('detail')}>eBay draft</button>}</div>}
 </article>
}

export default function EbayReviewQueue({query}) {
 const [cards,setCards]=useState([])
 const [pricing,setPricing]=useState([])
 const [loading,setLoading]=useState(true)
 const [search,setSearch]=useState(query.q)
 const [batch,setBatch]=useState(query.batch)
 const [combined,setCombined]=useState([])
 const [jobs,setJobs]=useState([])
 const [outcomes,setOutcomes]=useState([])
 const queuedIds=useRef(new Set())
 const [filter,setFilter]=useState('all')
 const [selected,setSelected]=useState({})
 const [edits,setEdits]=useState({})
 const [errors,setErrors]=useState({})
 const [message,setMessage]=useState('')
 const [loadError,setLoadError]=useState('')
 const [busy,setBusy]=useState(false)
 const [failures,setFailures]=useState([])
 const [verified,setVerified]=useState([])
 const [modal,setModal]=useState(null)
 const editor=useRef()
 const fetchNumber=useRef(0)
 const load=useCallback(async(quiet=false)=>{
  const index=++fetchNumber.current
  if(quiet!==true)setLoading(true)
  try{
   const response=await request('/api/admin/ebay-queue')
   if(index!==fetchNumber.current)return
   setPricing(response.pricing||[])
   setCombined(response.combined||[])
   const received=response.jobs||[]
   const currentIds=new Set(received.map(j=>j.id))
   setJobs(prev=>[...received,...prev.filter(j=>queuedIds.current.has(j.id)&&!currentIds.has(j.id))])
   const records=response.cards.filter(c=>!queuedIds.current.has(c.id)&&toList(c)&&!c.externalListing&&!c.checks)
   const recovered={}
   try{
    for(const card of records){
     const value=sessionStorage.getItem(titleKey(card))
     if(value!=null && value!==card.title && value.length<=80)recovered[card.id]={title:value}
    }
   }catch{}
   setEdits(previous=>({...recovered,...previous}))
   setCards(records.map(c=>{
    const title=c.title||readyTitle(c),badges=readyBadges(c)
    return {...c,title,badges,search:normalize([title,readyTitle(c),c.serial,c.batch,c.teams,...badges.map(b=>b.label)].join(' '))}
   }))
   setLoadError('')
   window.dispatchEvent(new CustomEvent('eetee-workflow-updated',{detail:{counts:{ready:readyCount(records)},refresh:false}}))
  }catch(e){setLoadError(e.message)}
  finally{if(index===fetchNumber.current)setLoading(false)}
 },[])
 useEffect(()=>{
  load()
  window.addEventListener('eetee-card-updated',load)
  return ()=>window.removeEventListener('eetee-card-updated',load)
 },[load])
 const batches=useMemo(()=>new Map([...cards,...combined].filter(c=>c.batchId).map(c=>[c.batchId,c.batch||'Capture batch'])),[cards,combined])
 const additions=combined.filter(c=>!c.pending&&(!batch||batch===c.batchId))
 const pendingCombinations=combined.filter(c=>c.pending&&(!batch||batch===c.batchId))
 const scoped=useMemo(()=>cards.filter(c=>!batch||c.batchId===batch),[cards,batch])
 const current=filters.find(([id])=>filter===id)[2]
 const shown=scoped.filter(c=>current(c)&&matches(c.search,search))
 const defaults=useMemo(()=>new Map(cards.map(c=>[c.id,initialTerms(c)])),[cards])
 const terms=c=>({...defaults.get(c.id),...edits[c.id]})
 const pending=pricing.filter(c=>!batch||batch===c.batchId).length
 const chosen=shown.filter(c=>selected[c.id])
 const eligible=shown.filter(c=>!termsError(terms(c)))
 const disabled=busy||!!verified.length||!!loadError||loading
 const invalid=chosen.filter(c=>termsError(terms(c))).length
 const titleKey=item=>'ready-title:'+item.id+':'+item.revision+':'+(item.listingTerms?.revision||0)
 const close=()=>setModal(null)
 useEffect(()=>{
  if(!query.card||!cards.length)return
  document.getElementById('ready-'+query.card)?.scrollIntoView({block:'center'})
 },[query.card,!!cards.length])
 function update(item,patch) {
  if('title' in patch)try{sessionStorage.setItem(titleKey(item),patch.title)}catch{}
  setEdits(prev=>({...prev,[item.id]:{...prev[item.id],...patch}}))
  setSelected(prev=>({...prev,[item.id]:true}))
  setErrors(prev=>without(prev,new Set([item.id])))
 }
 async function review() {
  if(disabled||invalid||!chosen.length)return
  setBusy(true);setMessage('Checking '+chosen.length+' selected…')
  try{
   const results=await each(chosen,c=>prepare(c,terms(c)))
   const valid=results.filter(r=>r.value).map(r=>r.value)
   const failed=results.filter(r=>r.error)
   setErrors(Object.fromEntries(failed.map(r=>[r.item.id,r.error])))
   setFailures(failed.map(({item,error})=>({id:item.id,title:terms(item).title||item.title,error,stage:'Excluded from submission'})))
   setVerified(valid)
   setMessage('')

  }finally{setBusy(false)}
 }
 async function runBatch(batchId,submitted){
  try{
   let next
   do{
    next=await queueAction({action:'run',batch:batchId})
    const ids=new Set(next.summary.map(j=>j.id))
    for(const id of ids)queuedIds.current.delete(id)
    setJobs(prev=>prev.filter(j=>!ids.has(j.id)))
    setOutcomes(prev=>[...next.summary,...prev.filter(j=>!ids.has(j.id))].slice(0,200))
   }while(next.more&&next.summary.length)
  }catch{
   setMessage('Background work may still be running. Refresh to see saved results. Unstarted listings remain queued for the nightly run.')
  }finally{
   for(const item of submitted)queuedIds.current.delete(item.id)
   await load(true)
   window.dispatchEvent(new Event('eetee-workflow-updated'))
  }
 }
 async function publish(accepted){
  if(busy||!verified.length)return
  setBusy(true)
  const remote=accepted.filter(e=>e.queued)
  const local=accepted.filter(e=>e.local)
  const failures=verified.filter(e=>!accepted.includes(e)).map(e=>({id:e.card.id,title:e.title,error:'Kept in Ready',stage:'Skipped'}))
  const ids=new Set()
  try{
   if(remote.length){
    const items=remote.map(e=>publicationRequest(e.card,e.terms,e.matches))
    try{
     const queued=await queueAction({action:'enqueue',items,confirmed:true})
     const pending=[]
     for(const e of remote){
      if(queued.accepted.includes(e.card.id)){
       ids.add(e.card.id)
       pending.push({id:e.card.id,title:e.title,state:'queued'})
      }else failures.push({id:e.card.id,title:e.title,stage:'Excluded',error:'Already queued or held. Refresh to check status.'})
     }
     setJobs(prev=>[...prev.filter(j=>!ids.has(j.id)),...pending])
     setOutcomes(prev=>prev.filter(j=>!ids.has(j.id)))
     for(const item of pending)queuedIds.current.add(item.id)
     if(pending.length)void runBatch(queued.batch,pending)
    }catch(e){
     for(const item of remote)failures.push({id:item.card.id,title:item.title,stage:'Queue receipt unavailable',error:e.message})
    }
   }
   const results=await each(local,applyChoice)
   for(const {item,value,error} of results){
    if(value)ids.add(item.card.id)
    else failures.push({id:item.card.id,title:item.title,stage:'Decision unconfirmed',error})
   }
   for(const e of accepted)if(ids.has(e.card.id))try{sessionStorage.removeItem(titleKey(e.card))}catch{}
   setCards(prev=>prev.filter(c=>!ids.has(c.id)))
   setSelected(prev=>without(prev,new Set(verified.map(e=>e.card.id))))
   setEdits(prev=>without(prev,ids))
   setVerified([])
   setFailures(prev=>[...prev,...failures])
   const done=results.filter(r=>r.value).length
   setMessage(done?done+' inventory or site decisions saved.':'')
   window.dispatchEvent(new CustomEvent('eetee-workflow-updated',{detail:{counts:{ready:cards.length-ids.size},refresh:!!done}}))
   if(failures.some(f=>f.stage!=='Skipped'))void load(true)
  }finally{setBusy(false)}
 }
 const running=jobs.filter(j=>['queued','running'].includes(j.state))
 const heldJobs=jobs.filter(j=>['fee','receipt','uncertain'].includes(j.state))
 async function closeDetail(){
  if(busy)return
  setBusy(true)
  try{await editor.current?.flush();close();await load()}
  catch(e){setMessage(e.message)}
  finally{setBusy(false)}
 }
 return <section className={styles.page}>
  <div className={styles.heading}>
   <div><h1>Ready <span>{cards.length}</span></h1><p>Choose a sale format, move cards to Team Lots, or keep them. Photos are checked automatically.</p></div>
   <button onClick={load} disabled={loading||busy}>{loading?'Loading…':'Refresh'}</button>
  </div>
  {running.length>0&&<details className={styles.notice}><summary role="status">{running.length} queued or publishing in the background · Keep reviewing</summary>
   {running.map(j=><p key={j.id}>{j.title}</p>)}</details>}
  {heldJobs.length>0&&<p className={styles.error}><a href="/admin/flagged"><u>{heldJobs.length} publication checks in Flagged</u></a></p>}
  {outcomes.length>0&&<details open={outcomes.some(j=>j.state!=='done')} className={styles.notice}>
   <summary>{outcomes.filter(j=>j.state==='done').length} published · {outcomes.filter(j=>j.state!=='done').length} need attention</summary>
   {outcomes.map(j=><p key={j.id}>{j.title} · {j.state==='done'?'Published':j.message}</p>)}
  </details>}
  {additions.length>0&&<details>
   <summary>{additions.length} {additions.length===1?'card was':'cards were'} added to existing eBay listings in the past 7 days</summary>
   <ul>{additions.map((c,i)=><li key={i}><a href={'https://www.ebay.com/itm/'+c.item} target="_blank" rel="noreferrer">{c.title}</a> · Quantity after update {c.quantity} · ${Number(c.price).toFixed(2)} each</li>)}</ul>
  </details>}
  {pendingCombinations.map((c,i)=><p key={i} role="status">Checking eBay quantity for {c.title}. This copy is reserved until confirmed.</p>)}
  <div className={styles.filters}>
   <label>Capture batch<select value={batch} disabled={busy} onChange={e=>setBatch(e.target.value)}>
    <option value="">All batches &amp; inventory</option>
    {batch&&!batches.has(batch)&&<option value={batch}>Selected batch</option>}
    {[...batches].sort((a,b)=>a[1].localeCompare(b[1])).map(([id,name])=><option key={id} value={id}>{name}</option>)}
   </select></label>
   <label>Find a card<input type="search" disabled={busy} value={search} placeholder="Player, set, parallel, number, badge" onChange={e=>setSearch(e.target.value)}/></label>
   <nav aria-label="Listing queue filters" className={styles.tabs}>
    {filters.map(([id,label,match])=><button key={id} aria-pressed={filter===id} disabled={busy} onClick={()=>setFilter(id)}>{label} <span>{scoped.filter(match).length}</span></button>)}
   </nav>
  </div>
  {loadError&&<p role="alert" className={styles.error}>{loadError}</p>}
  <div className={styles.toolbar}>
   <div className={styles.controls}>
    <button disabled={disabled||!eligible.length} onClick={()=>setSelected(Object.fromEntries(eligible.map(c=>[c.id,true])))}>Select eligible ({eligible.length})</button>
    <button disabled={busy||!Object.values(selected).some(Boolean)} onClick={()=>setSelected({})}>Clear</button>
    <span>{chosen.length} selected of {shown.length} shown{invalid?' · '+invalid+' incomplete':''}</span>
   </div>
   <button className={styles.primary} disabled={disabled||!chosen.length||!!invalid} onClick={review}>Review decisions{chosen.length?' ('+chosen.length+')':''}</button>
  </div>
  {pending>0&&<p className={styles.notice}>{pending} {pending===1?'card is':'cards are'} still in Processing for price research. Refresh to see completed checks.</p>}
  {!verified.length&&<Failures items={failures}/>}
  {message&&<p role="status" className={styles.notice}>{message}</p>}
  {!loading&&!shown.length&&!loadError&&<p className={styles.empty}>{cards.length?'No cards match these filters.':'No cards waiting for a listing decision.'}</p>}
  {!!shown.length&&<section className={styles.list} aria-label="Cards awaiting decisions">
   {shown.map(item=><div id={'ready-'+item.id} key={item.id}>
    <ReadyRow item={item} terms={terms(item)} disabled={disabled} selected={!!selected[item.id]} error={errors[item.id]}
     toggle={e=>setSelected({...selected,[item.id]:e.target.checked})} update={patch=>update(item,patch)}
     open={(type,side)=>setModal({type,item,side})}/>
   </div>)}
  </section>}
  {modal?.type==='photo'&&<QueuePhotoEditor side={modal.side} cardId={modal.item.id} label={modal.item.player} onSaved={()=>{setVerified([]);setMessage('Photo saved for '+modal.item.player+'. Review decisions again to recheck the card.');setErrors(prev=>without(prev,new Set([modal.item.id])));setFailures(prev=>prev.filter(f=>f.id!==modal.item.id));load()}} onClose={close}/>}
  {modal?.type==='auction'&&<Auction item={modal.item} terms={terms(modal.item)} save={t=>{update(modal.item,t);close()}} close={close}/>}
  {modal?.type==='detail'&&<Dialog name="eBay draft" close={closeDetail} busy={busy} wide>
   <div className={styles.draftHeader}><strong>eBay draft · Final terms come from Ready</strong><button disabled={busy} onClick={closeDetail}>Back to Ready</button></div>
   <Composer ref={editor} cardId={modal.item.id} onUpdated={load} editOnly proposed={terms(modal.item).title}/>
  </Dialog>}
  {!!verified.length&&<Confirmation entries={verified} failed={failures} busy={busy} publish={publish} close={()=>{setVerified([]);setMessage('')}}/>}
 </section>
}
