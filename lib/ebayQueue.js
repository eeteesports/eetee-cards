import 'server-only'
import {captureReviews} from './captureReviewStore.mjs'
import {isPersonalCollection} from './collectionScope.mjs'
import {effectiveOwnership} from './inventoryLookup.mjs'
import {getTurso} from './db'
import catalog from './publicCatalog'
import {listingCopyEvidence,listingEvidenceMessage} from './listingCopyEvidence'
import {listingScans} from './readyScans.mjs'
import {listingConflicts} from './listingEbay'
import {excludeListedCopies} from './workflowCounts.mjs'
import {cardEditMap,applyPublicEdit} from './cardEdits.mjs'
import reservations from '../data/marketplace-reservations.json'
import teams from '../data/team-bundles.json'
const closed=new Set([...reservations.bundles,...(reservations.soldBundles||[]).map(b=>b.id)])
const money = amount => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(amount)

function listingTerms(draft,data) {
 if(!draft||!data)return null
 const {format,price,duration,startMode,startAt,bestOfferEnabled}=data
 return {format,price,duration,startMode,startAt,bestOfferEnabled,revision:Number(draft.revision)}
}

function capturePriceBasis(review,now=Date.now()) {
 const comparable=review.pricing?.comparables
 const distinct=Array.isArray(comparable) ? [...new Map(comparable.filter(item=>
  item && ['sold','active'].includes(item.source) && typeof item.url==='string' && item.url
  && Number.isFinite(item.price) && item.price>0
 ).map(item=>[item.url,item])).values()] : []
 const sold=distinct.filter(item=>item.source==='sold')
 const recent=sold.filter(item=>{const age=now-Date.parse(item.date);return age>=0&&age<=7*86400000})
 const relevant=recent.length>0?recent:sold.length>0?sold:distinct.filter(item=>item.source==='active')
 if(!relevant.length)return review.basis || review.pricing?.source || (Number.isFinite(review.ask)?'Saved batch estimate · comparable sales unavailable.':'')
 const prices=relevant.map(item=>item.price)
 const range=prices.length===1?money(prices[0]):money(Math.min(...prices))+'–'+money(Math.max(...prices))
 const count=relevant.length
 if(recent.length)return count+(count===1?' sale':' sales')+' in the last 7 days · '+range
 if(sold.length)return count+(count===1?' matching sale':' matching sales')+' · '+range
 return count+(count===1?' active asking price':' active asking prices')+' · '+range
}

export async function ebayQueue({processing=false,summary=false,reviewMap}={}){
 const db=getTurso(),tables=new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r=>r.name)),[copies,locks,drafts,reviews,edits,capture,evidence,scans]=await Promise.all([
  tables.has('inventory_lookup_copies')?db.execute(summary ? {
   sql:"SELECT copy_id,data FROM inventory_lookup_copies WHERE copy_id IN (SELECT value FROM json_each(?)) OR json_extract(data,'$.publicId') IN (SELECT value FROM json_each(?))",
   args:[JSON.stringify([...reviewMap.keys()]),JSON.stringify(catalog.cards.filter(c=>(c.priceCents||c.binPriceCents||0)>500).map(c=>c.id))]
  } : processing ? {
   sql:"SELECT copy_id,data FROM inventory_lookup_copies WHERE copy_id IN (SELECT value FROM json_each(?))",
   args:[JSON.stringify([...reviewMap.keys()])]
  } : 'SELECT copy_id,data FROM inventory_lookup_copies'):{rows:[]},
  tables.has('storefront_copy_locks')?db.execute('SELECT copy_id,status FROM storefront_copy_locks'):{rows:[]},
  tables.has('marketplace_listing_drafts')?db.execute("SELECT card_id,status,data,revision,updated_at,result FROM marketplace_listing_drafts WHERE marketplace='ebay'"):{rows:[]},
  tables.has('storefront_image_reviews')?db.execute("SELECT card_id,side,status FROM storefront_image_reviews WHERE status NOT IN ('done','dismissed','corrected')"):{rows:[]},cardEditMap(db),reviewMap||captureReviews(db),listingCopyEvidence(db),summary||processing?new Map():listingScans(db)
 ])
 const byId=new Map(copies.rows.map(r=>{const c=JSON.parse(r.data);return[c.publicId,{...c,copyId:r.copy_id}]})),byDraft=new Map(drafts.rows.map(r=>[r.card_id,r])),byLock=new Map(locks.rows.map(r=>[r.copy_id,r.status])),bundled=new Map(teams.bundles.flatMap(b=>b.cards.map(c=>[c.id,b.id])))
 const cards=catalog.cards.filter(c=>(c.priceCents||c.binPriceCents||0)>500).map(original=>{
  const c=applyPublicEdit(original,edits.get(original.id)),copy=byId.get(c.id),draft=byDraft.get(c.id),data=draft?JSON.parse(draft.data):null,blockers=[],warnings=[]
  const external=evidence.get(c.id)
  if(external)blockers.push(listingEvidenceMessage(external))
  if(copy && capture.get(copy.copyId)?.issue)blockers.push('Resolve the capture flag first')
  if(isPersonalCollection({...copy,...(edits.get(c.id)?.data||{})}))blockers.push('Personal collection — not for sale')
  const ownership=effectiveOwnership(copy?.ownership,byLock.get(c.id))
  if(ownership!=='owned')blockers.push(ownership?`Copy is ${ownership}`:'Ownership not synced')
  if(closed.has(bundled.get(c.id)))blockers.push('Reserved or sold team bundle')
  const lock=byLock.get(c.id);if(lock&&draft?.status!=='published')blockers.push('Copy is reserved: '+lock)
  const parallelSuggested=!!copy?.parallelSuggested && edits.get(c.id)?.data?.parallel===undefined
  if(parallelSuggested)warnings.push('Confirm suggested parallel')
  const photo=side=>{
   const ref=scans.get(c.id+':'+side)
   return '/api/admin/cards/'+c.id+'/image?side='+side+(ref?'&scan='+ref.scan_hash:'')
  }
  if(Number(c.year)<2020&&!c.graded)warnings.push('Check older-card condition')
  if(c.graded)warnings.push('Confirm grader, grade and certification')
  if(reviews.rows.some(r=>r.card_id===c.id))warnings.push('Open image correction request')
  if(!c.front||!c.back)blockers.push('Missing front or back image')
  return {id:c.id,copyId:copy?.copyId,player:c.player,year:c.year,set:c.set,number:c.number,parallel:c.parallel,serial:c.serial,price:data?.price??(c.priceCents||c.binPriceCents)/100,suggestedPrice:(c.priceCents||c.binPriceCents)/100,priceBasis:'Current eetee.cards asking price',listingTerms:listingTerms(draft,data),front:photo('front'),back:photo('back'),catalogPhoto:true,parallelSuggested,status:blockers.length?'blocked':draft?.status||'needs_review',draftStatus:draft?.status||null,reviewed:Boolean(data&&Object.values(data.checks||{}).length===5&&Object.values(data.checks).every(v=>v===true)),blockers,warnings,externalListing:external?{id:external.item_id,state:external.state}:null,updatedAt:draft?.updated_at||null,result:draft?.result?JSON.parse(draft.result):null}
 })
 const listed=new Set(cards.map(c=>c.id))
 for(const copy of byId.values()){
  const id=copy.publicId,review=capture.get(copy.copyId),draft=byDraft.get(id)
  const edited={...copy,...edits.get(id)?.data}
  if(!id||listed.has(id)||!review||!['Single','Pricing research'].includes(review.disposition)||review.issue)continue
  const blockers=[],external=evidence.get(id)
  if(external)blockers.push(listingEvidenceMessage(external))
  if(effectiveOwnership(copy.ownership,byLock.get(id))!=='owned'||isPersonalCollection(edited))blockers.push('Copy is unavailable for sale')
  if(edited.listingType==='Bundle'||bundled.has(id))blockers.push('Held for bundles')
  if(byLock.has(id)&&draft?.status!=='published')blockers.push('Copy is reserved')
  if(!copy.images?.front||!copy.images?.back)blockers.push('Missing front or back image')
  if(reviews.rows.some(r=>r.card_id===id))blockers.push('Open image correction request')
  const data=draft?JSON.parse(draft.data):null
  cards.push({id,copyId:copy.copyId,player:edited.player,year:edited.year||copy.season,set:edited.set,
   number:edited.number,parallel:edited.parallel,serial:edited.serial,batch:copy.batch,batchId:review.sessionId,price:data?.price??review.ask??null,
   suggestedPrice:review.ask??null,priceBasis:capturePriceBasis(review),listingTerms:listingTerms(draft,data),
   finishLabel:review.identity?.finish==='base'?'Base':null,
   front:`/api/admin/cards/${id}/image?side=front`,back:`/api/admin/cards/${id}/image?side=back`,
   status:blockers.length?'blocked':draft?.status||'needs_review',draftStatus:draft?.status||null,
   reviewed:Boolean(data&&Object.values(data.checks||{}).length===5&&Object.values(data.checks).every(Boolean)),
   blockers,warnings:[],externalListing:external?{id:external.item_id,state:external.state}:null,updatedAt:draft?.updated_at||null,result:draft?.result?JSON.parse(draft.result):null})
 }
 cards.sort((a,b)=>(b.price??-1)-(a.price??-1)||String(a.player||'').localeCompare(String(b.player||'')))
 // Match Ready against the same cached active and scheduled seller snapshots.
 // Badge refreshes only test copies that could contribute to the total.
 const scoped=processing ? cards.filter(card=>card.batchId) : cards
 const visible=await excludeListedCopies(scoped,listingConflicts,summary||processing)
 if (processing||summary) return {cards:visible}
 return {cards:visible,rule:'Site asking prices and reviewed batch recommendations',asOf:new Date().toISOString()}
}
