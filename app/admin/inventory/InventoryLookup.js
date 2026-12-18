'use client'
import {useState,useMemo,useEffect,useRef,useCallback} from 'react'
import {isPersonalCollection} from '@/lib/collectionScope.mjs'
import {listingState,matches,searchText,normalize} from '@/lib/inventoryLookup.mjs'
import styles from './inventory.module.css'
const release=c=>[c.season,c.brand,c.set].filter(Boolean).join(' ')
const applyDisposition=(card,{status,giftVersion})=>({
 ...card,ownership:status,giftVersion,listing:listingState({ownership:status,decision:card.decision})
})
const variant=c=>[c.family,c.parallel,c.serial,c.rookie?'RC':''].filter(Boolean).join(' · ')
export default function InventoryLookup({scope='inventory'}){
 const [data,setData]=useState({records:[],syncedAt:null}),[error,setError]=useState(''),[loading,setLoading]=useState(true)
 const [query,setQuery]=useState(''),[set,setSet]=useState(''),[parallel,setParallel]=useState(''),[number,setNumber]=useState(''),[listing,setListing]=useState(''),[ownership,setOwnership]=useState(''),[page,setPage]=useState(0),[active,setActive]=useState(null)
 const [batch,setBatch]=useState('')
 const [change,setChange]=useState(null),[saving,setSaving]=useState(false),[departureFeedback,setDepartureFeedback]=useState(null)
 const inFlight=useRef(false),dialog=useRef(null),mutation=useRef(0)
 async function reopen(card){
  setSaving(true)
  setDepartureFeedback(null)
  try{
   const endpoint='/api/admin/listings'
   const r=await fetch(endpoint+'?cardId='+encodeURIComponent(card.publicId),{cache:'no-store'})
   const detail=await r.json()
   if(!r.ok)throw Error(detail.error)
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    action:'decide',cardId:card.publicId,kind:'reopened',confirmed:true,revision:detail.draft.revision,decisionRevision:card.decision.revision
   })})
   const result=await response.json()
   if(!response.ok)throw Error(result.error)
   dialog.current.close()
   setDepartureFeedback({message:card.player+' returned to review. No listing published.'})
   window.dispatchEvent(new Event('eetee-workflow-updated'))
   await refresh()
  }catch(error){setDepartureFeedback({message:error.message,error:true});dialog.current?.close()}
  finally{setSaving(false)}
 }
 async function saveDisposition(){
  const {card,status}=change
  setSaving(true);setDepartureFeedback(null)
  try{
   const response=await fetch('/api/admin/inventory',{method:'PATCH',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({sourceId:card.sourceId,copyId:card.id,status,giftVersion:card.giftVersion})})
   const result=await response.json()
   if(!response.ok)throw Error(result.error||'Could not update inventory.')
   mutation.current++
   loadedRevision.current=null
   setData(current=>({...current,records:current.records.map(record=>record.key===card.key?applyDisposition(record,result):record)}))
   setChange(null)
   setDepartureFeedback({message:card.player+' #'+card.number+(result.status==='owned'?' is back on hand.':' marked '+result.status+'.')})
  }catch(error){setDepartureFeedback({message:error.message,error:true})}
  finally{setSaving(false)}
 }

 const loadedRevision=useRef(null)
 const refresh=useCallback(async(checkOnly=false)=>{
  if(inFlight.current)return;inFlight.current=true;setLoading(true)
  const startedAt=mutation.current
  try{
   async function fetchPage(offset){const r=await fetch('/api/admin/inventory?offset='+offset,{cache:'no-store'});if(r.status===401){window.location.assign('/login?callbackUrl=%2Fadmin%2Finventory');throw Error('Sign in to continue.')}const d=await r.json();if(!r.ok)throw Error(d.error);return d}
   async function marker(){
    const r=await fetch('/api/admin/inventory?check=1',{cache:'no-store'})
    if(!r.ok)return null
    return r.json()
   }
   if(checkOnly===true && loadedRevision.current!=null){
    const state=await marker()
    if(state && state.revision===loadedRevision.current){
     setData(old=>({...old,syncedAt:state.syncedAt}));setError('');return
    }
   }
   for(let attempt=0;attempt<2;attempt++){
    const first=await fetchPage(0),all=[...first.records];let changed=false
    for(let offset=1000;offset<(first.total||0);offset+=1000){const d=await fetchPage(offset);if(first.revision==null?d.syncedAt!==first.syncedAt:d.revision!==first.revision){changed=true;break}all.push(...d.records)}
    if(first.revision!=null && (await marker())?.revision!==first.revision)changed=true
    if(changed){if(attempt===0)continue;throw Error('Inventory changed while loading. Refresh to get the newest snapshot.')}
    // Ignore snapshots that predate a save. Later refreshes must pick up changes on other devices.
    if(startedAt!==mutation.current)return
    loadedRevision.current=first.revision
    all.sort((a,b)=>String(b.created).localeCompare(String(a.created))||a.id.localeCompare(b.id));setData({...first,records:all.filter(c=>scope==='pc'?isPersonalCollection(c):!isPersonalCollection(c))});setError(first.error||'');break
   }
  }catch(e){setError(e.message||'Refresh failed. Showing the last loaded inventory.')}finally{inFlight.current=false;setLoading(false)}
 },[scope])
 useEffect(()=>{refresh();const tick=()=>{if(!document.hidden)refresh(true)};const timer=setInterval(tick,60000);window.addEventListener('focus',tick);return()=>{clearInterval(timer);window.removeEventListener('focus',tick)}},[refresh])
 useEffect(()=>{const params=new URLSearchParams(window.location.search);setQuery(params.get('q')||'');setBatch(params.get('batch')||'');if(params.get('listing')==='teamlot')setListing('teamlot');if(params.get('copy'))setQuery(params.get('copy'))},[])
 const indexed=useMemo(()=>data.records.map(c=>({...c,search:searchText(c)})),[data.records])
 const sets=useMemo(()=>[...new Set(data.records.map(c=>[c.brand,c.set].filter(Boolean).join(' ')).filter(Boolean))].sort(),[data.records])
 const parallels=useMemo(()=>[...new Set(data.records.map(c=>c.parallel).filter(Boolean))].sort(),[data.records])
 const shown=useMemo(()=>{
  const filtered=indexed.filter(c=>(!batch||c.captureReview?.sessionId===batch)&&matches(c.search,query)&&(!set||[c.brand,c.set].filter(Boolean).join(' ')===set)&&(!parallel||c.parallel===parallel)&&(!number||normalize(c.number)===normalize(number))&&(!listing||(listing==='teamlot'?c.decision?.kind==='teamlot'&&c.listing.key==='not_listed':c.listing.key===listing))&&(!ownership||c.ownership===ownership))
  return listing==='teamlot'?filtered.sort((a,b)=>a.teamLot.localeCompare(b.teamLot)||a.player.localeCompare(b.player)):filtered
 },[indexed,batch,query,set,parallel,number,listing,ownership])
 useEffect(()=>setPage(0),[query,set,parallel,number,listing,ownership])
 useEffect(()=>{if(active)dialog.current?.showModal()},[active])
 const pages=Math.max(1,Math.ceil(shown.length/40)),currentPage=Math.min(page,pages-1),selected=data.records.find(c=>c.key===active)
 function clear(){setBatch('');setQuery('');setSet('');setParallel('');setNumber('');setListing('');setOwnership('')}
 const stale=data.syncedAt&&Date.now()-new Date(data.syncedAt).getTime()>10*60*1000
 return <div className={styles.page}>
  <header className={styles.heading}><div><span className={styles.eyebrow}>{scope==='pc'?'PERSONAL COLLECTION':'EETEE INVENTORY'}</span><h1>{scope==='pc'?'Your PC inventory':'Find a card in inventory'}</h1><p>{scope==='pc'?'Cards marked PC or Personal collection in the Collection field.':'Search any attribute, including cards not listed for sale. Cards marked PC are kept in Collecting.'}</p></div><button onClick={refresh} disabled={loading}>{loading?'Refreshing…':'Refresh inventory'}</button></header>
  <div className={styles.stats}><div><strong>{data.records.length.toLocaleString()}</strong><span>All scanned cards</span></div><div><strong>{data.records.filter(c=>c.ownership==='owned').length.toLocaleString()}</strong><span>Currently owned</span></div><div><strong>{data.records.filter(c=>c.listing.key==='not_listed').length.toLocaleString()}</strong><span>Not listed</span></div><div><strong>{data.records.filter(c=>c.listing.key==='listed').length.toLocaleString()}</strong><span>Listed for sale</span></div></div>
  <p className={styles.sync} role="status">{data.syncedAt?`Scanner library last synced ${new Date(data.syncedAt).toLocaleString()}.`:'Awaiting the first scanner-library sync.'} {stale?'This snapshot may be out of date. Open eetee Scan on your Mac to sync new cards.':'New scans sync while eetee Scan is open and online.'}</p>
  <section className={styles.filters} aria-label="Inventory filters"><label className={styles.search}>Search all attributes<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Try Tuten Optic Purple Shock or Tuten 2025 #272"/></label><label>Set<select value={set} onChange={e=>setSet(e.target.value)}><option value="">All sets</option>{sets.map(x=><option key={x}>{x}</option>)}</select></label><label>Parallel<select value={parallel} onChange={e=>setParallel(e.target.value)}><option value="">All parallels</option>{parallels.map(x=><option key={x}>{x}</option>)}</select></label><label>Exact card number<input value={number} onChange={e=>setNumber(e.target.value)} placeholder="e.g. 272"/></label><label>Listing status<select value={listing} onChange={e=>setListing(e.target.value)}><option value="">All listing statuses</option>{[['not_listed','Not listed'],['teamlot','Team Lots'],['listed','Listed for sale'],['draft','Listing draft'],['reserved','Reserved'],['sold','Sold'],['check','Check marketplace status'],['departed','Other / awaiting identification']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><label>Ownership<select value={ownership} onChange={e=>setOwnership(e.target.value)}><option value="">All ownership statuses</option>{[...new Set(data.records.map(c=>c.ownership))].sort().map(x=><option key={x}>{x}</option>)}</select></label><button onClick={clear}>Clear filters</button></section>
  {error&&<p role="alert" className={styles.error}>{error}</p>}
  {departureFeedback&&!change&&<p role="status">{departureFeedback.message}</p>}
  <p aria-live="polite">{shown.length.toLocaleString()} matching physical {shown.length===1?'copy':'copies'} · Each row is one card</p>
  <div className={styles.list}>{shown.slice(currentPage*40,currentPage*40+40).map(c=><article key={c.key} data-eetee-card-id={c.publicId} className={styles.card}><button className={styles.photos} onClick={()=>setActive(c.key)} aria-label={'View photos of '+c.player+' #'+c.number}>{['front','back'].map(side=>c.images?.[side]?<img key={side} loading="lazy" src={c.images[side]} alt={side+' of '+c.player}/>:<span key={side}>No {side}<br/>preview</span>)}</button><div className={styles.identity}><small>{release(c)}</small><button onClick={()=>setActive(c.key)}><h2>{c.player||'Unidentified card'}</h2></button><p><strong>#{c.number||'Unknown'}</strong> · {variant(c)||'Type awaiting identification'}</p><p>{(c.teams||[]).join(' / ')}</p><small>Batch: {c.batch||'—'}{c.location?' · Location: '+c.location:''}</small><small>Copy {c.id}</small></div><div className={styles.state}><span className={styles.badge} data-status={c.listing.key}>{c.listing.label}</span>{c.listing.bundle&&<small>{c.listing.bundle}</small>}<small>Ownership: {c.ownership}</small>{(c.ownership==='owned'||(c.ownership==='gifted'&&c.giftVersion))&&!c.assignedBundle&&!c.listing.bundle&&(change?.card.key===c.key?
    <div className={styles.disposition} aria-label="Confirm ownership change">
     <p>{change.status==='owned'?'Return this copy to on-hand inventory?':'Mark this copy as '+change.status+'?'}</p>
     <small>{change.status==='owned'?'This keeps existing holds and leaves listings unchanged.':'Check any marketplace listing separately.'}</small>
     {departureFeedback?.error&&<p role="alert">{departureFeedback.message}</p>}
     <div><button disabled={saving} onClick={saveDisposition}>{saving?'Saving…':change.status==='owned'?'Confirm on hand':change.status==='sold'?'Confirm sold':'Confirm gifted'}</button><button disabled={saving} onClick={()=>{setChange(null);setDepartureFeedback(null)}}>Cancel</button></div>
    </div>:
    c.ownership==='gifted'?
    <div className={styles.disposition}><button disabled={saving} onClick={()=>{setDepartureFeedback(null);setChange({card:c,status:'owned'})}}>Mark on hand</button></div>:
    <div className={styles.disposition}><button disabled={saving} onClick={()=>{setDepartureFeedback(null);setChange({card:c,status:'sold'})}}>Mark sold</button><button disabled={saving} onClick={()=>{setDepartureFeedback(null);setChange({card:c,status:'gifted'})}}>Mark gifted</button></div>)}<button onClick={()=>window.dispatchEvent(new CustomEvent('eetee-request-fix',{detail:{cardId:c.publicId,side:'front'}}))}>⚒ Fix</button><small>{c.captureReview?.issue||c.reviewStatus||'Review status unavailable'}</small>{c.teamLot?<small>{c.teamLot} · ${c.askingPrice.toFixed(2)} per card</small>:c.captureReview&&<small>{c.captureReview.disposition}{Number.isFinite(c.captureReview.ask)?' · $'+c.captureReview.ask.toFixed(2)+' asking':Number.isFinite(c.captureReview.value)?' · $'+c.captureReview.value.toFixed(2)+' estimate':''}</small>}{c.parallelSuggested&&<small className={styles.caution}>Parallel needs confirmation</small>}</div></article>)}</div>
  {!loading&&!shown.length&&!error&&<div className={styles.empty}><h2>No matching cards in this snapshot.</h2><p>Try fewer terms or clear the filters. Check the last sync time before deciding a card needs scanning.</p><button onClick={clear}>Clear filters</button></div>}
  <nav aria-label="Inventory pages" className={styles.pagination}><button disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>Previous</button><span>Page {currentPage+1} of {pages}</span><button disabled={currentPage+1>=pages} onClick={()=>setPage(currentPage+1)}>Next</button></nav>
  <dialog ref={dialog} onClose={()=>setActive(null)} aria-labelledby="inventory-card-title" className={styles.dialog}>{selected&&<><button autoFocus onClick={()=>dialog.current.close()}>Close</button><h2 id="inventory-card-title">{selected.player} · #{selected.number}</h2><p>{release(selected)} · {variant(selected)}</p><p>{selected.listing.label} · {selected.reviewStatus}</p>{selected.teamLot?<p>Team Lots · {selected.teamLot} · ${selected.askingPrice.toFixed(2)} per card</p>:<p>Listing title · {selected.listingTitle}</p>}<div className={styles.largePhotos}>{['front','back'].map(side=><figure key={side}>{selected.images?.[side]?<img src={selected.images[side]} alt={side+' of '+selected.player}/>:<p>No {side} preview available</p>}<figcaption>{side}</figcaption></figure>)}</div><p>Batch: {selected.batch||'—'} · Location: {selected.location||'Not recorded'}</p><p>Copy {selected.id}</p>{selected.ownership==='owned'&&['hold','collection'].includes(selected.decision?.kind)&&<button disabled={saving} onClick={()=>reopen(selected)}>Return to review</button>}{selected.captureReview&&<><p>{selected.captureReview.issue||selected.captureReview.basis}</p>{selected.ownership==='owned'&&['Single','Pricing research'].includes(selected.captureReview.disposition)&&!selected.captureReview.issue&&(!selected.decision||selected.decision.kind==='reopened')&&selected.listing.key!=='listed'&&<a href={'/admin/ready?'+new URLSearchParams({batch:selected.captureReview.sessionId,card:selected.publicId})}>Review price and list</a>}</>}<button onClick={()=>{dialog.current.close();window.dispatchEvent(new CustomEvent('eetee-open-fix-card',{detail:{cardId:selected.publicId,side:'front',onSaved:refresh}}))}}>Edit or confirm card details</button><p>These are browsing previews. Identity and finish questions remain separate from listing status.</p></>}</dialog>
 </div>
}
