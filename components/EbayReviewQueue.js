'use client'

import {useState, useEffect, useCallback, useRef} from 'react'
import Link from 'next/link'
import {useRouter} from 'next/navigation'
import Composer from './ListingComposer'
import styles from './EbayReviewQueue.module.css'

import {toList,needsAttention,readyCount} from '../lib/workflowCounts.mjs'
const reviewed = card => card.status === 'verified'
const filters = [
 ['unlisted', 'To review', toList],
 ['price', 'Needs price', item => toList(item) && item.price == null],
 ['verified', 'Fee review', reviewed],
 ['blocked', 'Attention', needsAttention],
 ['all', 'All', () => true]
]
const statusLabels = {
 verified: 'Ready for fee review',
 published: 'Listed',
 draft: 'Draft saved',
 needs_review: 'To review',
 blocked: 'Needs attention',
 uncertain: 'Check listing status',
 publishing: 'Publishing'
}

export default function EbayReviewQueue({query}) {
 const {batch, card, q} = query
 const [cards, setCards] = useState([])
 const [loading, setLoading] = useState(true)
 const [error, setError] = useState('')
 const [search, setSearch] = useState(q)
 const [filter, setFilter] = useState(card ? 'all' : 'unlisted')
 const [selected, setSelected] = useState()
 const [switching, setSwitching] = useState(false)
 const [pendingBatch, setPendingBatch] = useState(null)
 const [batchView,setBatchView] = useState(!card)
 const [savingBatch,setSavingBatch] = useState(false)
 const editor = useRef(null)
 const router = useRouter()

 const load = useCallback(async () => {
  try {
   const response = await fetch('/api/admin/ebay-queue', {cache: 'no-store'})
   const data = await response.json()
   if (!response.ok) throw Error(data.error)

   const scoped = data.cards.filter(item => (!item.externalListing || item.id === card) && (item.status !== 'published' || item.id === card) && (!batch || item.batchId === batch))
   const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
   const firstMatch = scoped.find(item => toList(item) && matchesSearch(item, terms))
   setCards(data.cards)
   window.dispatchEvent(new CustomEvent('eetee-workflow-updated',{detail:{counts:{ready:readyCount(data.cards)},refresh:false}}))
   setSelected(current => current === null ? null : (
    scoped.find(item => item.id === current)?.id ||
    scoped.find(item => item.id === card)?.id ||
    firstMatch?.id ||
    null
   ))
   setError('')
  } catch (err) {
   setError(err.message)
  } finally {
   setLoading(false)
  }
 }, [batch, card, q])

 useEffect(() => {
  load()
  window.addEventListener('eetee-card-updated', load)
  return () => window.removeEventListener('eetee-card-updated', load)
 }, [load])

 const batches = new Map(cards.filter(item => item.batchId).map(item => [item.batchId, item.batch || 'Capture batch']))
 const batchName = batches.get(batch)
 const scoped = cards.filter(item => (!item.externalListing || item.id === card) && (item.status !== 'published' || item.id === card) && (!batch || item.batchId === batch))
 const [, , matchesFilter] = filters.find(([id]) => id === filter)
 const terms = search.toLowerCase().split(/\s+/).filter(Boolean)
 const shown = scoped.filter(item => matchesFilter(item) && matchesSearch(item, terms))

 async function flushEdits(action) {
  setSwitching(true)
  try {
   await editor.current?.flush()
   action()
   setError('')
  } catch (err) {
   setError('Could not save your edits. ' + err.message)
  } finally {
   setSwitching(false)
  }
 }

 function select(id) {
  if (id === selected) return
  flushEdits(() => {
   setSelected(id)
   window.scrollTo({top: 0, behavior: 'instant'})
  })
 }

 function selectFilter(id, match) {
  if (id === filter) return
  const candidates = scoped.filter(item => match(item) && matchesSearch(item, terms))
  if (candidates.some(item => item.id === selected)) {
   setFilter(id)
   return
  }
  flushEdits(() => {
   setFilter(id)
   setSelected(candidates[0]?.id ?? null)
  })
 }

 function selectBatch(id) {
  flushEdits(() => {
   setPendingBatch(id)
   router.push(id ? '/admin/ready?batch=' + encodeURIComponent(id) : '/admin/ready')
  })
 }

 return (
  <section className={styles.page}>
   <header>
    <div>
     <h1>Ready</h1>
     {batchName && <p className={styles.batchName}>{batchName}</p>}
     <p>Review the cards, set listing terms, and publish to eBay.</p>
    </div>
    <div className={styles.headerActions}>
     <Link href="/admin/processing">Batch processing</Link>
     <button disabled={switching || savingBatch} onClick={() => flushEdits(() => setBatchView(!batchView))}>{batchView ? 'Card detail' : 'Batch review'}</button>
     <button disabled={savingBatch} onClick={load}>Refresh</button>
    </div>
   </header>
   <div className={batchView ? undefined : styles.workspace}>
    <aside className={styles.sidebar}>
     <label className={styles.search}>
      Capture batch
      <select value={pendingBatch ?? batch} onChange={event => selectBatch(event.target.value)} disabled={loading || switching || savingBatch || pendingBatch !== null}>
       <option value="">All batches &amp; inventory</option>
       {batch && !batchName && <option value={batch}>Selected capture batch</option>}
       {[...batches].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
     </label>
     <nav aria-label="Listing queue filters" className={styles.tabs}>
      {filters.map(([id, label, match]) => (
       <button key={id} aria-pressed={filter === id} disabled={switching || savingBatch || pendingBatch !== null} onClick={() => selectFilter(id, match)}>
        {label} <span>{scoped.filter(match).length}</span>
       </button>
      ))}
     </nav>
     <label className={styles.search}>
      Find a card
      <input disabled={savingBatch} value={search} onChange={event => setSearch(event.target.value)} placeholder="Player, set, parallel, number"/>
     </label>
     {loading && <p role="status">Loading cards…</p>}
     <p className={styles.count}>{shown.length} {shown.length === 1 ? 'card' : 'cards'}</p>
     {!batchView && <div className={styles.cards}>
      {shown.map(item => (
       <button key={item.id} className={styles.card} aria-pressed={selected === item.id} disabled={switching || savingBatch || pendingBatch !== null} onClick={() => select(item.id)}>
        <img src={item.front} alt="" loading="lazy"/>
        <span>
         <strong>{item.player}</strong>
         <small>{item.year} {item.set} · #{item.number}</small>
         <small>{item.parallel || 'Base / finish to review'}{item.serial ? ' · ' + item.serial : ''}</small>
         <b>{item.price == null ? 'Needs a price' : '$' + item.price.toFixed(2)}</b>
         <em>{statusLabels[item.status] || item.status}</em>
        </span>
       </button>
      ))}
     </div>}
     {!loading && !shown.length && <p>No cards in this view.</p>}
    </aside>
    <div className={styles.review}>
     {error && <p role="alert" className={styles.error}>{error}</p>}
     <div hidden={!batchView}><BatchReview cards={shown} busy={savingBatch} setBusy={setSavingBatch} onSaved={load} onOpen={id => {setSelected(id);setBatchView(false)}}/></div>
     {!batchView && (selected ? <Composer ref={editor} key={selected} cardId={selected} onUpdated={load}/> : !loading && shown.length > 0 && <p>Select a card to begin.</p>)}
    </div>
   </div>
  </section>
 )
}

function matchesSearch(card, terms) {
 const details = [card.player, card.year, card.set, card.parallel, card.number, card.serial, card.batch].join(' ').toLowerCase()
 return terms.every(word => details.includes(word))
}


const listingEndpoint = '/api/admin/listings'
const dollars = value => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(value)
const editable = card => ['needs_review','draft','verified'].includes(card.status)
const money = /^(?:[0-9]+(?:\.[0-9]{1,2})?|\.[0-9]{1,2})$/
const asInput = value => value == null ? '' : Number(value).toFixed(2)

function localStart(value) {
 const date = new Date(value)
 return value && Number.isFinite(date.getTime())
  ? new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16) : ''
}

function initialTerms(card) {
 const draft = card.listingTerms || {}
 const auction = draft.format === 'auction'
 return {
  format: auction ? 'auction' : 'fixed',
  bin: asInput(auction ? card.suggestedPrice : card.price),
  bid: auction ? asInput(draft.price) : '0.99',
  offers: draft.bestOfferEnabled === true,
  startMode: auction && draft.startMode === 'scheduled' ? 'scheduled' : 'now',
  startAt: localStart(draft.startAt),
  duration: draft.duration || 7,
 }
}

function termsError(terms) {
 const auction = terms.format === 'auction'
 const value = (auction ? terms.bid : terms.bin).trim()
 if(!money.test(value) || Number(value)<0.01 || Number(value)>1000000) return auction ? 'Enter a valid starting bid.' : 'Enter a valid Buy It Now price.'
 if(auction && terms.startMode === 'scheduled' && !(Date.parse(terms.startAt)>=Date.now()+600000))
  return 'Schedule at least 10 minutes ahead.'
 return ''
}

async function listingRequest(url,body) {
 const response = await fetch(url,body ? {
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
 } : {cache:'no-store'})
 const data = await response.json()
 if(!response.ok) throw Error(data.error || 'Could not complete the listing action. Check Details for the current state.')
 return data
}

async function verifySelected(card,terms) {
 const qs = new URLSearchParams({cardId:card.id,marketplace:'ebay'})
 const detail = await listingRequest(listingEndpoint+'?'+qs)
 const {draft,sourceRevision,availabilityError,sourceChanged} = detail
 if(availabilityError) throw Error(availabilityError)
 const text = value => String(value??'').trim().replace(/\s+/g,' ').toLowerCase()
 const changed = ['player','year','set','number','parallel','serial'].some(key=>text(card[key])!==text(detail.card.metadata[key]))
 if(sourceChanged || changed || ['published','publishing','uncertain'].includes(draft.status) || Number(draft.revision)!==(card.listingTerms?.revision||0))
  throw Error('This card or its draft changed. Refresh and check Details.')
 const auction = terms.format === 'auction'
 const price = Number(auction ? terms.bid : terms.bin)
 const ground = (auction || price>20) && draft.data.shippingProfileId === '271539890012'
 const error = termsError(terms)
 if(error) throw Error(error)
 const data = {
  ...draft.data,format:terms.format,price,duration:terms.duration,
  ...(draft.data.format!==terms.format?{paymentPolicySelection:'automatic'}:{}),
  ...(auction ? {bestOfferEnabled:terms.offers} : {}),
  ...(ground ? {shippingProfileId:'271651693012',package:{...draft.data.package,height:2,weightOz:5}} : {}),
  startMode:auction ? terms.startMode : '',
  startAt:auction && terms.startMode==='scheduled' ? new Date(terms.startAt).toISOString() : '',
  priceSource:auction ? 'Starting bid set in Ready' : 'Buy It Now price confirmed in Ready',
  checks:{images:true,identity:true,copy:true,attributes:true,terms:true},
 }
 const saved = await listingRequest(listingEndpoint,{action:'save',cardId:card.id,revision:draft.revision,sourceRevision,data})
 const checked = await listingRequest(listingEndpoint,{action:'verify',id:saved.id,revision:saved.revision})
 return {card,data,checked}
}

async function eachSelected(items,work) {
 const results = []
 for(let start=0;start<items.length;start+=2) {
  const batch = items.slice(start,start+2)
  results.push(...await Promise.all(batch.map(async item=>{
   try{return {item,value:await work(item)}}
   catch(error){return {item,error:error.message}}
  })))
 }
 return results
}

function AuctionFields({terms,update}) {
 return <div className="mt-2 grid gap-2 sm:grid-cols-2">
  <label>Duration<select value={terms.duration} onChange={event=>update({duration:Number(event.target.value)})}>
   {[3,5,7,10].map(days=><option key={days} value={days}>{days} days</option>)}
  </select></label>
  <label>Start<select value={terms.startMode} onChange={event=>update({startMode:event.target.value})}>
   <option value="now">When published</option><option value="scheduled">Schedule</option>
  </select></label>
  {terms.startMode==='scheduled'&&<label className="sm:col-span-2">Start date and time (local)
   <input type="datetime-local" value={terms.startAt} onChange={event=>update({startAt:event.target.value})}/>
  </label>}
  <label className="sm:col-span-2 flex items-center gap-2"><input type="checkbox" checked={terms.offers} onChange={event=>update({offers:event.target.checked})}/>Allow Best Offer</label>
 </div>
}

function ReadyPhoto({item,side,disabled,onSaved}) {
 const [small,setSmall]=useState(false)
 const [file,setFile]=useState(null)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const url=item[side]
 async function attach(){
  if(!file||busy)return
  setBusy(true);setError('')
  try{
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'image/jpeg'},body:file})
   const result=await response.json()
   if(!response.ok||result.cardId!==item.id||result.side!==side||!result.scan)
    throw Error(result.error||'Could not verify the scan. Refresh this card.')
   setFile(null)
   await onSaved()
  }catch(e){setError(e.message||'Could not save the scan.')}
  finally{setBusy(false)}
 }
 return <div>
  <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={side+' of '+item.player} loading="lazy" className="h-20 w-14 object-contain"
   onLoad={e=>setSmall(Math.max(e.currentTarget.naturalWidth,e.currentTarget.naturalHeight)<500)}/></a>
  {small&&item.catalogPhoto&&!url.includes('&scan=')&&<details className="mt-1 max-w-[12rem] text-xs">
   <summary className="cursor-pointer text-amber-900">Small {side}</summary>
   <p>Attach a larger JPEG of this exact {side} for listing review. Minimum 500 px, up to 3 MB.</p>
   <input type="file" accept="image/jpeg" className="my-2 block w-full" aria-label={'Larger '+side+' scan for '+item.player}
    disabled={disabled||busy} onChange={e=>{setError('');setFile(e.target.files[0]||null)}}/>
   {file&&<button type="button" className="font-semibold underline" disabled={busy||disabled} onClick={attach}>{busy?'Saving…':'Save '+side+' scan'}</button>}
   {error&&<p role="alert">{error}</p>}
  </details>}
 </div>
}

async function confirmFinish(item) {
 const url='/api/admin/cards/'+encodeURIComponent(item.id)
 const card=await listingRequest(url)
 if(!item.parallel || card.id!==item.id || ['player','year','set','number','parallel'].some(k=>String(card.metadata[k]??'')!==String(item[k]??'')))
  throw Error('Card details changed. Refresh before confirming.')
 // Save just the suggested finish as an explicit edit, including when the
 // display text already matches. Do not change a draft or its listing terms.
 const response=await fetch(url,{method:'PATCH',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({metadata:card.metadata,revision:card.revision,changedFields:['parallel']})})
 const saved=await response.json()
 if(!response.ok||saved.card?.id!==item.id||saved.card?.metadata.parallel!==item.parallel)
  throw Error(saved.error||'Could not confirm the parallel. Refresh and check the card.')
}

function BatchReview({cards,busy,setBusy,onSaved,onOpen}) {
 const [edits,setEdits]=useState({})
 const [selected,setSelected]=useState({})
 const [verified,setVerified]=useState([])
 const [results,setResults]=useState({})
 const [message,setMessage]=useState('')
 const getTerms=card=>({...initialTerms(card),...edits[card.id]})
 const eligible=cards.filter(card=>editable(card)&&!termsError(getTerms(card)))
 const chosen=cards.filter(card=>selected[card.id]&&editable(card))
 const checking=verified.length>0
 const disabled=busy||checking

 function update(card,patch) {
  setEdits(previous=>({...previous,[card.id]:{...initialTerms(card),...previous[card.id],...patch}}))
  setSelected(previous=>({...previous,[card.id]:true}))
 }

 async function confirmParallel(item) {
  setBusy(true);setMessage('')
  try {
   await confirmFinish(item)
   setMessage(item.player+' · '+item.parallel+' confirmed.')
   await onSaved()
  } catch(e){setMessage(e.message)}
  finally{setBusy(false)}
 }

 async function review() {
  setBusy(true);setMessage('Checking '+chosen.length+' selected listings with eBay…')
  try {
   const outcomes=await eachSelected(chosen,card=>verifySelected(card,getTerms(card)))
   const valid=outcomes.filter(item=>item.value).map(item=>item.value)
   setVerified(valid)
   setResults(previous=>({...previous,...Object.fromEntries(outcomes.map(({item,error})=>[item.id,{message:error || 'Verified by eBay'}]))}))
   setMessage(valid.length+' verified · '+(outcomes.length-valid.length)+' need attention')
   await onSaved()
  } finally {setBusy(false)}
 }

 async function publish() {
  setBusy(true);setMessage('Submitting '+verified.length+' listings to eBay…')
  try {
   const outcomes=await eachSelected(verified,({checked,data})=>{
    if(data.startMode==='scheduled' && Date.parse(data.startAt)<Date.now()+600000)
     throw Error('Choose a later auction start and verify again.')
    return listingRequest(listingEndpoint,{action:'publish',id:checked.id,revision:checked.revision,confirmed:true})
   })
   const sent=outcomes.filter(item=>item.value)
   const sentIds=new Set(sent.map(({item})=>item.card.id))
   setSelected(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>!sentIds.has(id))))
   setEdits(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>!sentIds.has(id))))
   setResults(previous=>({...previous,...Object.fromEntries(outcomes.map(({item,value,error})=>[item.card.id,{
    message:error || (item.data.startMode==='scheduled'?'Scheduled on eBay':'Published on eBay'),url:value?.url,
   }]))}))
   setVerified([])
   setMessage(sent.length+' submitted · '+(outcomes.length-sent.length)+' need attention')
   await onSaved()
  } finally {setBusy(false)}
 }

 const fees=verified.map(({checked})=>checked.feeReport?.total)
 const currency=verified[0]?.checked.feeReport?.currency || 'USD'
 const total=fees.every(Number.isFinite)&&verified.every(({checked})=>(checked.feeReport?.currency||'USD')===currency)
  ? new Intl.NumberFormat('en-US',{style:'currency',currency}).format(fees.reduce((sum,amount)=>sum+amount,0)) : null

 return <section aria-label="Batch listing review" className="mt-4">
  <div className="flex flex-wrap items-center gap-3 py-3">
   <button type="button" disabled={disabled||!eligible.length} onClick={()=>setSelected(Object.fromEntries(eligible.map(item=>[item.id,true])))}>Select all with listing terms</button>
   <button type="button" disabled={disabled||!chosen.length} onClick={()=>setSelected({})}>Clear selection</button>
   <button type="button" className="rounded-md bg-sky-800 px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={disabled||!chosen.length||chosen.some(card=>termsError(getTerms(card)))} onClick={review}>Review &amp; publish{chosen.length?' '+chosen.length:''}</button>
   <span role="status">{message}</span>
  </div>
  {chosen.length>0&&!checking&&<p className="mb-3 text-sm">Review the selected photos and card details. Next, check eBay’s fees before publishing.</p>}
  {checking&&<section className="mb-4 rounded-lg border border-slate-300 bg-white p-4 text-slate-900" aria-label="Confirm eBay publication">
   <h2 className="font-semibold">Confirm {verified.length} eBay {verified.length===1?'listing':'listings'}</h2>
   <ul className="my-2 space-y-2">{verified.map(({card,data,checked})=><li key={card.id}>
    <strong>{data.title}</strong> · {data.format==='auction' ? `${data.duration}-day auction · ${dollars(data.price)} start · ${data.bestOfferEnabled?'offers on':'offers off'}` : `Buy It Now · ${dollars(data.price)}`}
    {data.startMode==='scheduled'&&' · '+new Date(data.startAt).toLocaleString()}
    {data.shippingProfileId==='271651693012'&&' · USPS Ground Advantage'}
    {checked.warnings?.length>0&&<details><summary>eBay validation notes</summary>{checked.warnings.map((warning,i)=><p key={i}>{warning}</p>)}</details>}
   </li>)}</ul>
   <p>Estimated insertion fees {total || 'unavailable'}. eBay calculates the actual fees at publication.</p>
   <div className="mt-3 flex flex-wrap gap-3">
    <button type="button" className="rounded-md bg-sky-800 px-4 py-2 font-semibold text-white" disabled={busy} onClick={publish}>Publish {verified.length} on eBay</button>
    <button type="button" disabled={busy} onClick={()=>{setVerified([]);setMessage('')}}>Edit selection</button>
   </div>
  </section>}
  {Object.entries(results).filter(([,result])=>result.url).map(([id,result])=><p key={id}><a href={result.url} target="_blank" rel="noreferrer">{result.message} ↗</a></p>)}
  {!!cards.length&&<div className="overflow-x-auto rounded-lg border border-slate-200 bg-white text-slate-900">
   <table className="w-full min-w-[640px] text-left text-sm">
    <thead className="bg-slate-50"><tr>{['Select','Photos','Card','Listing terms','Status'].map(label=><th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr></thead>
    <tbody>{cards.map(item=>{
     const terms=getTerms(item)
     const auction=terms.format==='auction'
     const unavailable=disabled||!editable(item)
     return <tr key={item.id} className="border-t border-slate-200 align-top">
      <td className="p-3"><input type="checkbox" aria-label={'Select '+item.player} checked={!!selected[item.id]} disabled={unavailable} onChange={event=>setSelected({...selected,[item.id]:event.target.checked})}/></td>
      <td className="p-3"><div className="flex gap-2">{['front','back'].filter(side=>item[side]).map(side=><ReadyPhoto key={item[side]} item={item} side={side} disabled={unavailable} onSaved={onSaved}/>)}</div></td>
      <th scope="row" className="p-3 font-normal"><strong>{item.player}</strong><br/>{item.year} {item.set} · #{item.number}<br/>{item.parallel || item.finishLabel || 'Finish to review'}{item.serial&&' · '+item.serial}</th>
      <td className="p-3">
       <fieldset disabled={unavailable} className="w-full min-w-[13rem] [&_input:not([type=checkbox])]:block [&_input:not([type=checkbox])]:w-full [&_input:not([type=checkbox])]:rounded [&_input:not([type=checkbox])]:border [&_input:not([type=checkbox])]:px-2 [&_input:not([type=checkbox])]:py-1 [&_select]:block [&_select]:w-full [&_select]:rounded [&_select]:border [&_select]:px-2 [&_select]:py-1">
        <div role="group" aria-label={'Listing format for '+item.player} className="mb-2 inline-flex rounded-md border border-slate-300 p-0.5">
         {[['fixed','Buy It Now'],['auction','Auction']].map(([format,label])=><button type="button" key={format} aria-pressed={terms.format===format} className={terms.format===format?'rounded bg-slate-800 px-2 py-1 font-semibold text-white':'px-2 py-1'} onClick={()=>update(item,{format})}>{label}</button>)}
        </div>
        <label>{auction?'Starting bid':'Buy It Now price'} (USD)<input type="number" min="0.01" step="0.01"
         aria-label={(auction?'Starting bid for ':'Buy It Now price for ')+item.player} value={auction?terms.bid:terms.bin}
         onChange={event=>update(item,{[auction?'bid':'bin']:event.target.value})}/></label>
        {item.priceBasis&&<p className="mt-1 text-xs text-slate-600">{item.suggestedPrice!=null?dollars(item.suggestedPrice)+' suggested · ':''}{item.priceBasis}</p>}
        {auction&&<AuctionFields terms={terms} update={patch=>update(item,patch)}/>}
       </fieldset>
       {selected[item.id]&&editable(item)&&termsError(terms)&&<p className="mt-1 text-xs text-red-800">{termsError(terms)}</p>}
      </td>
      <td className="p-3"><div>{results[item.id]?.message || statusLabels[item.status] || item.status}</div>
       {item.blockers?.map(blocker=><small key={blocker} className="block">{blocker}</small>)}
       {item.warnings?.map(warning=>item.parallelSuggested&&item.parallel&&warning==='Confirm suggested parallel'
        ? <button type="button" key={warning} className="block text-xs font-semibold text-emerald-800 underline" disabled={unavailable} onClick={()=>confirmParallel(item)}>Confirm {item.parallel}</button>
        : <small key={warning} className="block">{warning}</small>)}
       <button type="button" disabled={disabled} onClick={()=>onOpen(item.id)}>Details</button>
      </td>
     </tr>
    })}</tbody>
   </table>
  </div>}
 </section>
}
