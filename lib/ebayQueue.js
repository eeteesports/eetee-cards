import {publicationStates} from './readyJobs.mjs'
import {proof} from './queuePhotos.mjs'
import 'server-only'
import {priceKey,priceChecks,pricePending,priceDisplay} from './readyPricing.mjs'
import {sellerMarket} from './readySales.mjs'
import {captureReviews} from './captureReviewStore.mjs'
import {readyFacts,researchedPrice,draftPrice,proposedTitle} from './readyTerms.mjs'
import {decisions,excludedCopy} from './readyDecisions.mjs'
import {readyChecks,openReviews,intakeQuestions} from './readyChecks.mjs'
import {photoGate} from './readyPhotoGate.mjs'
import {editorImageBytes} from './cardEditorStore'
import {effectiveOwnership} from './inventoryLookup.mjs'
import {getTurso} from './db'
import catalog from './publicCatalog'
import {listingCopyEvidence} from './listingCopyEvidence'
import {listingScans,scanSource} from './readyScans.mjs'
import {listingConflicts} from './listingEbay'
import {excludeListedCopies} from './workflowCounts.mjs'
import {cardEditMap} from './cardEdits.mjs'
import teams from '../data/team-bundles.json'
function listingTerms(draft,data) {
 if(!draft||!data)return null
 const {format,price,duration,startMode,startAt,bestOfferEnabled}=data
 const ownerPrice=format==='fixed'&&/^(Buy It Now price confirmed in Ready|Your edited asking price)$/.test(data.priceSource||'')?price:null
 return {format,price,ownerPrice,duration,startMode,startAt,bestOfferEnabled,includeStorefront:data.includeStorefront,revision:Number(draft.revision)}
}

// A saved price is a selling decision. Always show the independent evidence.
function applyMarket(card,review,data,changed,research,market){
 const result=research.get(priceKey(card)) || (card.conditionCode==='400010'?
  research.get(priceKey({...card,conditionCode:''})):null)
 const capture=changed?null:review?.pricing
 const useCheck=result&&result.checked_at>=(capture?.checkedAt||0)
 const pricing=useCheck?{...result.pricing,checkedAt:result.checked_at,unavailable:result.outcome==='unavailable'}:capture
 const saved=changed?null:researchedPrice(review)
 const attributed=saved!=null&&!capture?.comparables?.some(i=>i?.source==='active'||i?.source==='sold')
 Object.assign(card,priceDisplay(card,pricing,market))
 if(card.suggestedPrice==null&&attributed){
  card.suggestedPrice=saved
  card.priceBasis=[review.basis||capture?.source||'Saved estimate',card.priceBasis].filter(Boolean).join(' · ')
  if(!card.priceLinks.length)card.priceNote=''
 }
 card.price=draftPrice(data,card.suggestedPrice)
 const checked=pricing?.checkedAt
 const age=Date.now()-checked
 if(!checked&&!attributed&&review&&card.price==null&&!result&&!pricing?.comparables?.length&&
   (changed||review.resolution||!review.processorVersion||card.revision))card.pricingPending=true
 else if(pricing?.unavailable){
  if((result?.attempts||0)<3 && age>=86400000)card.retryPricing=true
 }else if(checked ? age>=7*86400000 : !attributed||data||capture?.comparables?.length){
  card.retryPricing=true
 }
 // Older checks did not retain sparse results. Refresh them once, overnight.
 if(useCheck&&!result.pricing?.checkedAt&&result.outcome!=='unavailable')card.retryPricing=true
}

export async function ebayQueue({processing=false,summary=false,reviewMap,worker=false,getMarket}={}){
 const db=getTurso(),tables=new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r=>r.name)),[copies,locks,drafts,reviews,edits,capture,evidence,scans,choices]=await Promise.all([
  tables.has('inventory_lookup_copies')?db.execute(summary ? {
   sql:"SELECT source_id,copy_id,data FROM inventory_lookup_copies WHERE copy_id IN (SELECT value FROM json_each(?)) OR json_extract(data,'$.publicId') IN (SELECT value FROM json_each(?))",
   args:[JSON.stringify([...reviewMap.keys()]),JSON.stringify(catalog.cards.filter(c=>(c.priceCents||c.binPriceCents||0)>500).map(c=>c.id))]
  } : processing ? {
   sql:"SELECT source_id,copy_id,data FROM inventory_lookup_copies WHERE copy_id IN (SELECT value FROM json_each(?))",
   args:[JSON.stringify([...reviewMap.keys()])]
  } : 'SELECT source_id,copy_id,data FROM inventory_lookup_copies'):{rows:[]},
  tables.has('storefront_copy_locks')?db.execute('SELECT copy_id,status FROM storefront_copy_locks'):{rows:[]},
  tables.has('marketplace_listing_drafts')?db.execute("SELECT card_id,status,data,revision,updated_at,result FROM marketplace_listing_drafts WHERE marketplace='ebay'"):{rows:[]},
  openReviews(db),cardEditMap(db),reviewMap||captureReviews(db),listingCopyEvidence(db),listingScans(db),decisions(db)
 ])
 const byId=new Map(copies.rows.map(r=>{const c=JSON.parse(r.data);return[c.publicId,{...c,copyId:r.copy_id,sourceId:r.source_id}]}))
 const combining=new Set(tables.has('capture_quantity_checks') ? (await db.execute({
  sql:"SELECT card_id FROM capture_quantity_checks WHERE status='waiting' AND attempts=0 AND updated_at>?",
  args:[Date.now()-180000]
 })).rows.map(r=>r.card_id):[])
 const combined=[]
 const byDraft=new Map(drafts.rows.map(r=>[r.card_id,r]))
 const byLock=new Map(locks.rows.map(r=>[r.copy_id,r.status]))
 const bundled=new Set(teams.bundles.flatMap(b=>b.cards.map(c=>c.id)))
 const jobs=await publicationStates(db,tables)
 const pending=new Map(jobs.map(j=>[j.id,j]))
 const cards=[],inputs=[],finish=[],candidates=[]
 const originals=new Map(catalog.cards.filter(c=>(c.priceCents||c.binPriceCents||0)>500).map(c=>[c.id,c]))
 for(const [id,copy] of byId) {
  const original=originals.get(id),review=capture.get(copy.copyId),edit=edits.get(id)
  if(!id || (!original && !review) || review && (!['Single','Pricing research'].includes(review.disposition)||review.issue)) continue
  if(processing && !review)continue
  const facts={...copy,...original,year:original?.year||copy.season,...edit?.data}
  const draft=byDraft.get(id),data=draft?JSON.parse(draft.data):null,choice=choices.get(id)
  const status=draft?.status||'needs_review'
  if(!processing && !summary && review && draft?.updated_at>Date.now()-7*86400000){
   const receipt=JSON.parse(draft.result||'null')
   if(status==='published'&&receipt?.action==='ReviseFixedPriceItem'&&/^\d+$/.test(receipt.itemId)){
    combined.push({batchId:review.sessionId,batch:copy.batch,title:data.title,item:receipt.itemId,quantity:receipt.quantity,price:data.price})
   }
   if(['uncertain','publishing'].includes(status)&&data?.copySource==='Automatic exact match'){
    combined.push({batchId:review.sessionId,batch:copy.batch,title:data.title,pending:true})
   }
  }
  if(status==='published' || choice?.kind==='site') {
   if(processing&&!worker) cards.push({id,batchId:review?.sessionId,status:'published',draftStatus:'published'})
   continue
  }
  const job=pending.get(id)
  if(job&&!['review','duplicate'].includes(job.state))continue
  if(choice && choice.kind!=='reopened' || !['draft','verified','needs_review'].includes(status) ||
     evidence.has(id) || excludedCopy(facts) || bundled.has(id) || byLock.has(id) || byLock.has(copy.copyId) ||
     effectiveOwnership(copy.ownership,byLock.get(id))!=='owned' || reviews.blocked.has(id)) continue
  const changed=review && Object.keys(edit?.data||{}).some(k=>
    ['player','year','brand','set','number','family','parallel','serial','rookie','autograph','memorabilia','grade','grader','graded','printRun','condition','sport'].includes(k)
    && String(edit.data[k]??'')!==String(copy[k]??copy[({year:'season',autograph:'autographed',memorabilia:'relic'})[k]]??''))
  const card={
   id,copyId:copy.copyId,...readyFacts(facts,review?.identity),league:facts.league,condition:facts.condition,
   player:facts.player,year:facts.year,set:facts.set,number:facts.number,parallel:facts.parallel,serial:facts.serial,
   batch:copy.batch,batchId:review?.sessionId,price:draftPrice(data,null),suggestedPrice:null,
   siteAsk:original&&!choice?(original.priceCents||original.binPriceCents)/100:null,
   listingTerms:listingTerms(draft,data),status,draftStatus:draft?.status||null,decisionRevision:choice?.revision||0,
   revision:edit?.revision||0,updatedAt:draft?.updated_at||null,
  }
  card.conditionCode=card.graded?'2750':data?.conditionDescriptors?.find(d=>d.name==='40001')?.value||''
  card.photoChecks={}
  const images={}
  for(const side of ['front','back']) {
   const key=id+':'+side,revision=reviews.versions.get(key),ref=scans.get(key)
   const source=original?original[side]:'lookup:'+side,sourceHash=original?null:copy.images?.[side]
   const scan=ref?.source===scanSource({isLookup:!original,images:{[side]:{source,sourceHash,revision}}},side)?ref:null
   card.photoChecks[side]=!!proof({source,sourceHash,revision,listingScan:scan?.scan_hash},review?.photoQA,side,reviews.approvals.get(key))
   card[side]=(original?original[side]:copy.images?.[side])?
     '/api/admin/cards/'+id+'/image?side='+side+'&v='+(revision||sourceHash||'original')+(scan?'&scan='+scan.scan_hash:''):null
   images[side]={source,sourceHash,revision,listingScan:scan?.scan_hash,previewHash:scan?.preview_hash,url:card[side]}
  }
  card.title=(choice?.kind==='reopened'?choice.title:null) || data?.title || proposedTitle({...card,league:facts.league})
  card.acknowledged=data?.duplicateAcknowledged||[]
  if(job){
   card.feedback=job.message
   if(job.state==='duplicate'&&job.title===card.title)card.matches=job.matches
  }
  const finishEdited=edit?.data?.parallel!==undefined
  if(combining.has(id)&&card.photoChecks.front&&card.photoChecks.back&&!draft)continue
  inputs.push({id,images,isLookup:!original,lookup:original?null:{source:copy.sourceId,id:copy.copyId}})
  candidates.push(card)
  finish.push(({small,unavailable,hashes},research,market)=>{
   const checks=readyChecks({...card,finishEdited},data,{suggested:!!copy.parallelSuggested&&!finishEdited,review,small,questions:intakeQuestions(copy,edit?.data,reviews)})
   if(!card.front||!card.back)checks.missing=true
   if(unavailable.length){checks.unavailable=unavailable;checks.required=true}
   if(hashes.front&&hashes.front===hashes.back){checks.pair=true;checks.required=true}
   card.photoHashes=hashes
   if(checks.required||checks.missing) card.checks=checks
   if(!card.checks)applyMarket(card,review,data,changed,research,market)
   if(!worker || card.pricingPending || card.retryPricing)cards.push(card)
  })
 }
 const [measured,research,market]=await Promise.all([
  photoGate(db,inputs,editorImageBytes),priceChecks(db,tables,candidates),
  candidates.length ? (getMarket?getMarket():sellerMarket(db,tables)) : {},
 ])
 inputs.forEach((c,i)=>finish[i](measured.get(c.id),research,market))
 cards.sort((a,b)=>(b.price??-1)-(a.price??-1)||String(a.player||'').localeCompare(String(b.player||'')))
 const visible=await excludeListedCopies(cards,listingConflicts,summary||processing)
 if(!processing&&!summary)visible.sort((a,b)=>Number(!!b.matches?.length)-Number(!!a.matches?.length))
 const flagged=visible.filter(c=>c.checks).map(c=>({...c,cardId:c.id,key:'identification:'+c.id,action:'identification'}))
 for(const job of jobs.filter(j=>['fee','receipt','uncertain'].includes(j.state))){
  flagged.push({...job,key:'publication:'+job.job,cardId:job.id,action:'publication',label:job.title})
 }
 const pricing=visible.filter(c=>c.pricingPending||worker&&c.retryPricing)
 return {cards:visible.filter(c=>!c.checks&&!c.pricingPending),flagged,pricing,combined,jobs,asOf:new Date().toISOString()}
}

export async function priceCorrectedCaptures(db,fetchComps,getMarket) {
 const reviewMap=await captureReviews(db)
 let market
 const cachedMarket=getMarket||(()=>market??=sellerMarket(db))
 const {pricing}=await ebayQueue({summary:true,reviewMap,worker:true,getMarket:cachedMarket})
 // Prioritize first checks over refreshes of already visible cards.
 pricing.sort((a,b)=>Number(!!b.pricingPending)-Number(!!a.pricingPending))
 return pricing.length?pricePending(db,pricing,fetchComps,await cachedMarket()):0
}
