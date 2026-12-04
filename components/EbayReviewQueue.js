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
     <button onClick={load}>Refresh</button>
    </div>
   </header>
   <div className={styles.workspace}>
    <aside className={styles.sidebar}>
     <label className={styles.search}>
      Capture batch
      <select value={pendingBatch ?? batch} onChange={event => selectBatch(event.target.value)} disabled={loading || switching || pendingBatch !== null}>
       <option value="">All batches &amp; inventory</option>
       {batch && !batchName && <option value={batch}>Selected capture batch</option>}
       {[...batches].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
     </label>
     <nav aria-label="Listing queue filters" className={styles.tabs}>
      {filters.map(([id, label, match]) => (
       <button key={id} aria-pressed={filter === id} disabled={switching || pendingBatch !== null} onClick={() => selectFilter(id, match)}>
        {label} <span>{scoped.filter(match).length}</span>
       </button>
      ))}
     </nav>
     <label className={styles.search}>
      Find a card
      <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Player, set, parallel, number"/>
     </label>
     {loading && <p role="status">Loading cards…</p>}
     <p className={styles.count}>{shown.length} {shown.length === 1 ? 'card' : 'cards'}</p>
     <div className={styles.cards}>
      {shown.map(item => (
       <button key={item.id} className={styles.card} aria-pressed={selected === item.id} disabled={switching || pendingBatch !== null} onClick={() => select(item.id)}>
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
     </div>
     {!loading && !shown.length && <p>No cards in this view.</p>}
    </aside>
    <div className={styles.review}>
     {error && <p role="alert" className={styles.error}>{error}</p>}
     {selected ? <Composer ref={editor} key={selected} cardId={selected} onUpdated={load}/> : !loading && shown.length > 0 && <p>Select a card to begin.</p>}
    </div>
   </div>
  </section>
 )
}

function matchesSearch(card, terms) {
 const details = [card.player, card.year, card.set, card.parallel, card.number, card.serial, card.batch].join(' ').toLowerCase()
 return terms.every(word => details.includes(word))
}
