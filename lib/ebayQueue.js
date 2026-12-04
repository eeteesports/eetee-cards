import 'server-only'
import {captureReviews} from './captureReviewStore.mjs'
import {isPersonalCollection} from './collectionScope.mjs'
import {getTurso} from './db'
import catalog from './publicCatalog'
import {listingTitle} from './listingDraft.mjs'
import {bulkAttributeNames,readyPriceEvidence} from './readyReview.mjs'
import {listingCopyEvidence,listingEvidenceMessage} from './listingCopyEvidence'
import {cardEditMap,applyPublicEdit} from './cardEdits.mjs'
import reservations from '../data/marketplace-reservations.json'
import teams from '../data/team-bundles.json'
const closed=new Set([...reservations.bundles,...(reservations.soldBundles||[]).map(b=>b.id)])
function readyFields(card, draft, data, price, review) {
 const family=card.family && card.family!=='Base' ? card.family : ''
 const defaults={'Player/Athlete':card.player,Team:card.teams?.join(' / '),Set:card.set,Season:card.year,'Card Number':card.number,
  'Parallel/Variety':card.parallel,'Insert Set':family,'Serial Number':card.serial,'Print Run':card.printRun||card.serial?.match(/\/\s*(\d+)$/)?.[1],Features:card.rookie?'Rookie':''}
 return {
  title:data?.title || listingTitle(card,80,Boolean(review)),
  price:data ? data.price : price,
  recommendedPrice:price,
  priceEvidence:readyPriceEvidence(price,review?.basis,review?.compSource,review?.priceConfidence),
  attributes:Object.fromEntries(bulkAttributeNames.map(name=>[name,String((data?.attributes || defaults)[name]??'')])),
  draftRevision:Number(draft?.revision||0),
  format:data?.format || 'fixed'
 }
}
export async function ebayQueue(){
 const db=getTurso(),tables=new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r=>r.name)),[copies,locks,drafts,reviews,edits,capture,evidence]=await Promise.all([
  tables.has('inventory_lookup_copies')?db.execute('SELECT copy_id,data FROM inventory_lookup_copies'):{rows:[]},
  tables.has('storefront_copy_locks')?db.execute('SELECT copy_id,status FROM storefront_copy_locks'):{rows:[]},
  tables.has('marketplace_listing_drafts')?db.execute("SELECT card_id,status,data,revision,updated_at,result FROM marketplace_listing_drafts WHERE marketplace='ebay'"):{rows:[]},
  tables.has('storefront_image_reviews')?db.execute("SELECT card_id,side,status FROM storefront_image_reviews WHERE status NOT IN ('done','dismissed','corrected')"):{rows:[]},cardEditMap(db),captureReviews(db),listingCopyEvidence(db)
 ])
 const byId=new Map(copies.rows.map(r=>{const c=JSON.parse(r.data);return[c.publicId,{...c,copyId:r.copy_id}]})),byDraft=new Map(drafts.rows.map(r=>[r.card_id,r])),byLock=new Map(locks.rows.map(r=>[r.copy_id,r.status])),bundled=new Map(teams.bundles.flatMap(b=>b.cards.map(c=>[c.id,b.id])))
 const cards=catalog.cards.filter(c=>(c.priceCents||c.binPriceCents||0)>500).map(original=>{
  const c=applyPublicEdit(original,edits.get(original.id)),copy=byId.get(c.id),draft=byDraft.get(c.id),data=draft?JSON.parse(draft.data):null,blockers=[],warnings=[]
  const external=evidence.get(c.id)
  if(external)blockers.push(listingEvidenceMessage(external))
  if(isPersonalCollection({...copy,...(edits.get(c.id)?.data||{})}))blockers.push('Personal collection — not for sale')
  if(copy?.ownership!=='owned')blockers.push(copy?.ownership?`Copy is ${copy.ownership}`:'Ownership not synced')
  if(closed.has(bundled.get(c.id)))blockers.push('Reserved or sold team bundle')
  const lock=byLock.get(c.id);if(lock&&draft?.status!=='published')blockers.push('Copy is reserved: '+lock)
  if(copy?.parallelSuggested)warnings.push('Confirm suggested parallel')
  if(Number(c.year)<2020&&!c.graded)warnings.push('Check older-card condition')
  if(c.graded)warnings.push('Confirm grader, grade and certification')
  if(reviews.rows.some(r=>r.card_id===c.id))warnings.push('Open image correction request')
  if(!c.front||!c.back)blockers.push('Missing front or back image')
  return {id:c.id,copyId:copy?.copyId,player:c.player,year:c.year,set:c.set,number:c.number,parallel:c.parallel,serial:c.serial,...readyFields(c,draft,data,(c.priceCents||c.binPriceCents)/100),front:`/api/admin/cards/${c.id}/image?side=front`,back:`/api/admin/cards/${c.id}/image?side=back`,status:blockers.length?'blocked':draft?.status||'needs_review',draftStatus:draft?.status||null,reviewed:Boolean(data&&Object.values(data.checks||{}).length===5&&Object.values(data.checks).every(v=>v===true)),blockers,warnings,externalListing:external?{id:external.item_id,state:external.state}:null,updatedAt:draft?.updated_at||null,result:draft?.result?JSON.parse(draft.result):null}
 })
 const listed=new Set(cards.map(c=>c.id))
 for(const copy of byId.values()){
  const id=copy.publicId,review=capture.get(copy.copyId),draft=byDraft.get(id)
  const edited={...copy,...edits.get(id)?.data}
  if(!id||listed.has(id)||!review||!['Single','Pricing research'].includes(review.disposition)||review.issue)continue
  const blockers=[],external=evidence.get(id)
  if(external)blockers.push(listingEvidenceMessage(external))
  if(copy.ownership!=='owned'||isPersonalCollection(edited))blockers.push('Copy is unavailable for sale')
  if(edited.listingType==='Bundle'||bundled.has(id))blockers.push('Held for bundles')
  if(byLock.has(id)&&draft?.status!=='published')blockers.push('Copy is reserved')
  if(!copy.images?.front||!copy.images?.back)blockers.push('Missing front or back image')
  if(reviews.rows.some(r=>r.card_id===id))blockers.push('Open image correction request')
  const data=draft?JSON.parse(draft.data):null
  cards.push({id,copyId:copy.copyId,player:edited.player,year:edited.year||copy.season,set:edited.set,
   number:edited.number,parallel:edited.parallel,serial:edited.serial,batch:copy.batch,batchId:review.sessionId,...readyFields({...edited,year:edited.year||copy.season},draft,data,review.ask??null,review),
   front:`/api/admin/cards/${id}/image?side=front`,back:`/api/admin/cards/${id}/image?side=back`,
   status:blockers.length?'blocked':draft?.status||'needs_review',draftStatus:draft?.status||null,
   reviewed:Boolean(data&&Object.values(data.checks||{}).length===5&&Object.values(data.checks).every(Boolean)),
   blockers,warnings:[],externalListing:external?{id:external.item_id,state:external.state}:null,updatedAt:draft?.updated_at||null,result:draft?.result?JSON.parse(draft.result):null})
 }
 cards.sort((a,b)=>(b.price??-1)-(a.price??-1)||String(a.player||'').localeCompare(String(b.player||'')))
 return {cards,rule:'Site asking prices and reviewed batch recommendations',asOf:new Date().toISOString()}
}
