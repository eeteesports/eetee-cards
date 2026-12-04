'use client'

import {useState, useEffect, useCallback, useRef} from 'react'
import Link from 'next/link'
import {useRouter} from 'next/navigation'
import Composer from './ListingComposer'
import styles from './EbayReviewQueue.module.css'

const needsAttention = card => ['blocked', 'uncertain', 'publishing'].includes(card.status)
const toList = card => card.status !== 'published' && !needsAttention(card)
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
     <p>Review card attributes and set or confirm the asking price.</p>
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
     {batchView ? <BatchReview cards={shown} busy={savingBatch} setBusy={setSavingBatch} onSaved={load} onOpen={id => {setSelected(id);setBatchView(false)}}/> : selected ? <Composer ref={editor} key={selected} cardId={selected} onUpdated={load}/> : !loading && shown.length > 0 && <p>Select a card to begin.</p>}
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
const canSaveDraft = card => ['needs_review','draft','verified'].includes(card.status)
const validPrice = price => Number.isFinite(Number(price)) && Number(price) >= 0.01

async function listingResponse(response) {
 const data = await response.json()
 if (!response.ok) throw Error(data.error || 'Could not save this draft.')
 return data
}

async function saveBatchDraft(card, price) {
 const params = new URLSearchParams({cardId:card.id,marketplace:'ebay'})
 const detail = await listingResponse(await fetch(listingEndpoint + '?' + params,{cache:'no-store'}))
 const {draft,sourceRevision,availabilityError,sourceChanged} = detail
 if (availabilityError) throw Error(availabilityError)
 if (sourceChanged || ['published','publishing','uncertain'].includes(draft.status)) throw Error('Card or draft changed. Check details.')
 if (Number(draft.data.price) !== Number(card.price)) throw Error('Asking price changed. Refresh and review it.')
 if (draft.id && Number(draft.data.price) === price) return
 const data = {...draft.data,price,priceSource:'Batch review asking price',checks:{images:false,identity:false,copy:false,attributes:false,terms:false}}
 await listingResponse(await fetch(listingEndpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'save',cardId:card.id,revision:draft.revision,sourceRevision,data})}))
}

function BatchReview({cards,busy,setBusy,onSaved,onOpen}) {
 const [prices,setPrices] = useState({})
 const [selected,setSelected] = useState({})
 const [results,setResults] = useState({})
 const [message,setMessage] = useState('')
 const priceFor = item => prices[item.id] ?? (item.price == null ? '' : item.price.toFixed(2))
 const eligible = cards.filter(item => canSaveDraft(item) && validPrice(priceFor(item)))
 const chosen = cards.filter(item => selected[item.id] && canSaveDraft(item))

 async function save() {
  setBusy(true)
  setMessage('Saving '+chosen.length+' drafts…')
  const outcomes = {}
  try {
   for (let start=0; start<chosen.length; start+=4) {
    await Promise.all(chosen.slice(start,start+4).map(async item => {
     try {await saveBatchDraft(item,Number(priceFor(item))); outcomes[item.id]={ok:true,text:'Draft saved'}}
     catch(error) {outcomes[item.id]={ok:false,text:error.message}}
    }))
   }
   const saved = Object.keys(outcomes).filter(id=>outcomes[id].ok)
   setSelected(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>!saved.includes(id))))
   setPrices(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>!saved.includes(id))))
   setResults(previous=>({...previous,...outcomes}))
   setMessage(saved.length+' drafts saved · '+(chosen.length-saved.length)+' need attention')
   await onSaved()
  } finally {setBusy(false)}
 }

 if (!cards.length) return null
 return <section aria-label="Batch listing review" className="mt-4">
  <div className="flex flex-wrap items-center gap-3 py-3">
   <button type="button" disabled={busy || !eligible.length} onClick={() => setSelected(Object.fromEntries(eligible.map(item=>[item.id,true])))}>Select priced cards</button>
   <button type="button" disabled={busy || !chosen.length} onClick={() => setSelected({})}>Clear selection</button>
   <button type="button" disabled={busy || !chosen.length || chosen.some(item=>!validPrice(priceFor(item)))} onClick={save}>Save {chosen.length} selected drafts</button>
   <span role="status">{message}</span>
  </div>
  <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white text-slate-900">
   <table className="w-full min-w-[650px] text-left text-sm">
    <thead className="bg-slate-50"><tr>{['Select','Photos','Card attributes','Asking price','Draft status'].map(label=><th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr></thead>
    <tbody>{cards.map(item=><tr key={item.id} className="border-t border-slate-200">
     <td className="p-3"><input type="checkbox" aria-label={'Select '+item.player} checked={!!selected[item.id]} disabled={busy || !canSaveDraft(item)} onChange={event=>{const checked=event.target.checked;setSelected(previous=>({...previous,[item.id]:checked}))}}/></td>
     <td className="p-3"><div className="flex gap-2">{['front','back'].filter(side=>item[side]).map(side=><a key={side} href={item[side]} target="_blank" rel="noreferrer"><img src={item[side]} alt={side+' of '+item.player} loading="lazy" className="h-20 w-14 object-contain"/></a>)}</div></td>
     <th scope="row" className="p-3 font-normal"><strong>{item.player}</strong><br/>{item.year} {item.set} · #{item.number}<br/>{[item.parallel,item.serial].filter(Boolean).join(' · ')}</th>
     <td className="p-3"><input className="w-24 rounded border border-slate-300 px-2 py-1" type="number" min="0.01" step="0.01" aria-label={'Asking price for '+item.player} disabled={busy || !canSaveDraft(item)} value={priceFor(item)} onChange={event=>{
      const value=event.target.value
      setPrices(previous=>({...previous,[item.id]:value}))
      setSelected(previous=>({...previous,[item.id]:true}))
     }}/></td>
     <td className="p-3"><div>{results[item.id]?.text || statusLabels[item.status] || item.status}</div>{item.blockers?.map(blocker=><small key={blocker} className="block">{blocker}</small>)}<button type="button" disabled={busy} onClick={()=>onOpen(item.id)}>Details</button></td>
    </tr>)}</tbody>
   </table>
  </div>
 </section>
}
