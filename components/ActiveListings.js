'use client'

import {useEffect,useState} from 'react'
import {useOwnerQueue} from './useOwnerQueue'
import ActiveOrders from './ActiveOrders'
import styles from './WorkflowQueues.module.css'

const currency = (amount,code) => new Intl.NumberFormat('en-US',{style:'currency',currency:code}).format(amount)
const sellerHub = 'https://www.ebay.com/sh/lst/active'

export default function ActiveListings() {
 const {data,error,loading,refresh} = useOwnerQueue('/api/admin/active')
 const [view,setView] = useState('listings')
 useEffect(()=>{if(new URLSearchParams(window.location.search).get('view')==='shipping')setView('shipping')},[])
 const [search,setSearch] = useState('')
 const [format,setFormat] = useState('')
 const [page,setPage] = useState(0)
 const term = search.trim().toLowerCase()
 const listings = data?.listings.filter(item => (!format || item.format === format) && (!term || item.title.toLowerCase().includes(term) || item.id.includes(term))) || []
 const pageSize = 50
 const currentPage = Math.min(page,Math.max(0,Math.ceil(listings.length/pageSize)-1))
 return (
  <section className={styles.page}>
   <header className={styles.heading}>
    <div><h1>Active</h1><p>eBay listings, orders, and shipping.</p></div>
    <div className={styles.actions}>
     <a href={sellerHub} target="_blank" rel="noreferrer">Open Seller Hub</a>
     <button disabled={loading} onClick={refresh}>{loading ? 'Refreshing…' : 'Refresh'}</button>
    </div>
   </header>
   <nav className={styles.sellerTabs} aria-label="Seller workspace">
    {[['listings','Listings'],['orders','Orders'],['shipping','To ship']].map(([id,label])=><button key={id} aria-pressed={view===id} onClick={()=>setView(id)}>{label}</button>)}
   </nav>
   <ActiveOrders view={view} onView={setView}/>
   {view==='listings'&&<>
   {error && <p role="alert" className={styles.error}>{error}</p>}
   {!data && loading && <p role="status">Loading active listings…</p>}
   {data && <>
    <div className={styles.fields}>
     <label>Find a listing<input type="search" value={search} onChange={e => {setSearch(e.target.value);setPage(0)}}/></label>
     <label>Format<select value={format} onChange={e => {setFormat(e.target.value);setPage(0)}}><option value="">All formats</option><option>Buy It Now</option><option>Auction</option></select></label>
     <p className={styles.note}>{listings.length} of {data.listings.length} active · Checked {new Date(data.loadedAt).toLocaleTimeString()}</p>
    </div>
    <div className={styles.listings}>
     {listings.slice(currentPage*pageSize,(currentPage+1)*pageSize).map(item => (
      <article key={item.id} className={styles.panel + ' ' + styles.listing}>
       {item.photo ? <img className={styles.thumbnail} src={item.photo} alt="" loading="lazy"/> : <span aria-hidden="true"/>}
       <div><a href={'https://www.ebay.com/itm/'+item.id} target="_blank" rel="noreferrer">{item.title}</a><small>{item.id}</small></div>
       <div><strong>{item.price==null?'—':currency(item.price,item.currency)}</strong><small>{item.format}</small></div>
       {item.format==='Auction' && item.endAt && <small className={styles.ending}>Ends {new Date(item.endAt).toLocaleString()}</small>}
      </article>
     ))}
    </div>
    {listings.length===0 && <p className={styles.panel}>{data.listings.length===0 ? 'No active listings returned by eBay.' : 'No active listings match your filters.'}</p>}
    {listings.length>pageSize && <nav className={styles.tools} aria-label="Listing pages">
     <button disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Previous</button>
     <span>Page {currentPage+1} of {Math.ceil(listings.length/pageSize)}</span>
     <button disabled={(currentPage+1)*pageSize>=listings.length} onClick={()=>setPage(currentPage+1)}>Next</button>
    </nav>}
   </>}
   </>}
  </section>
 )
}
