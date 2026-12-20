import {publicationStates} from './readyJobs.mjs'
import {proof} from './queuePhotos.mjs'
import 'server-only'
import {priceKey,priceChecks,pricePending} from './readyPricing.mjs'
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
const money = amount => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(amount)

function listingTerms(draft,data) {
 if(!draft||!data)return null
 const {format,price,duration,startMode,startAt,bestOfferEnabled}=data
 const ownerPrice=format==='fixed'&&/^(Buy It Now price confirmed in Ready|Your edited asking price)$/.test(data.priceSource||'')?price:null
 return {format,price,ownerPrice,duration,startMode,startAt,bestOfferEnabled,includeStorefront:data.includeStorefront,revision:Number(draft.revision)}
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

export async function ebayQueue({processing=false,summary=false,reviewMap,worker=false}={}){
 const db=getTurso(),tables=new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r=>r.name)),[copies,locks,drafts,reviews,edits,capture,evidence,scans,choices,research]=await Promise.all([
  tables.has('inventory_lookup_copies')?db.execute(summary ? {
   sql:"SELECT source_id,copy_id,data FROM inventory_lookup_copies WHERE copy_id IN (SELECT value FROM json_each(?)) OR json_extract(data,'$.publicId') IN (SELECT value FROM json_each(?))",
   args:[JSON.stringify([...reviewMap.keys()]),JSON.stringify(catalog.cards.filter(c=>(c.priceCents||c.binPriceCents||0)>500).map(c=>c.id))]
  } : processing ? {
   sql:"SELECT source_id,copy_id,data FROM inventory_lookup_copies WHERE copy_id IN (SELECT value FROM json_each(?))",
   args:[JSON.stringify([...reviewMap.keys()])]
  } : 'SELECT source_id,copy_id,data FROM inventory_lookup_copies'):{rows:[]},
  tables.has('storefront_copy_locks')?db.execute('SELECT copy_id,status FROM storefront_copy_locks'):{rows:[]},
  tables.has('marketplace_listing_drafts')?db.execute("SELECT card_id,status,data,revision,updated_at,result FROM marketplace_listing_drafts WHERE marketplace='ebay'"):{rows:[]},
  openReviews(db),cardEditMap(db),reviewMap||captureReviews(db),listingCopyEvidence(db),listingScans(db),decisions(db),priceChecks(db,tables)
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
 const cards=[],inputs=[],finish=[]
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
    ['player','year','brand','set','number','family','parallel','serial','rookie','autograph','memorabilia','grade','grader','printRun'].includes(k)
    && String(edit.data[k]??'')!==String(copy[k]??copy[({year:'season',autograph:'autographed',memorabilia:'relic'})[k]]??''))
  const suggestedPrice=changed?null:researchedPrice(review)
  const card={
   id,copyId:copy.copyId,...readyFacts(facts,review?.identity),league:facts.league,condition:facts.condition,
   player:facts.player,year:facts.year,set:facts.set,number:facts.number,parallel:facts.parallel,serial:facts.serial,
   batch:copy.batch,batchId:review?.sessionId,price:draftPrice(data,suggestedPrice),suggestedPrice,
   priceBasis:suggestedPrice!=null?capturePriceBasis(review):'',siteAsk:original&&!choice?(original.priceCents||original.binPriceCents)/100:null,
   listingTerms:listingTerms(draft,data),status,draftStatus:draft?.status||null,decisionRevision:choice?.revision||0,
   revision:edit?.revision||0,updatedAt:draft?.updated_at||null,
  }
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
  finish.push(({small,unavailable,hashes})=>{
   const checks=readyChecks({...card,finishEdited},data,{suggested:!!copy.parallelSuggested&&!finishEdited,review,small,questions:intakeQuestions(copy,edit?.data,reviews)})
   if(!card.front||!card.back)checks.missing=true
   if(unavailable.length){checks.unavailable=unavailable;checks.required=true}
   if(hashes.front&&hashes.front===hashes.back){checks.pair=true;checks.required=true}
   card.photoHashes=hashes
   if(checks.required||checks.missing) card.checks=checks
   // The original recognition pass already attempted pricing on unflagged
   // captures. A correction or a legacy intake may have bypassed that step.
   if(!card.checks && review && card.price==null &&
      (changed || review.resolution || !review.processorVersion || edit?.revision)) {
    card.conditionCode=card.graded?'2750':data?.conditionDescriptors?.find(d=>d.name==='40001')?.value||''
    const result=research.get(priceKey(card))
    if(!result)card.pricingPending=true
    else if(result.pricing) {
     card.price=card.suggestedPrice=result.pricing.ask
     card.priceBasis=capturePriceBasis(result)
    }else if(result.outcome==='unavailable'){
     card.priceNote='eBay pricing unavailable'
     if(result.attempts<3 && Date.now()-result.checked_at>=3600000)card.retryPricing=true
    }else card.priceNote='Too few consistent eBay matches'
   }
   if(!worker || card.pricingPending || card.retryPricing)cards.push(card)
  })
 }
 const measured=await photoGate(db,inputs,editorImageBytes)
 inputs.forEach((c,i)=>finish[i](measured.get(c.id)))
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

export async function priceCorrectedCaptures(db,fetchComps) {
 const reviews=await captureReviews(db)
 const reviewMap=new Map([...reviews].filter(([,r])=>!r.issue && ['Single','Pricing research'].includes(r.disposition)))
 if(!reviewMap.size)return 0
 const {pricing}=await ebayQueue({processing:true,reviewMap,worker:true})
 return pricePending(db,pricing,fetchComps)
}
