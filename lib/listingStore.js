import {reserveCapacity,runJobs,checkRecentReceipts} from './readyJobs.mjs'
import {readyDraft,feeProblem,unverifiedFees} from './readyPublication.mjs'
import {sellerCapacity} from './sellerCapacity.mjs'
import {lotTeam} from './teamLotTerms.mjs'
import proTeams from '../data/team-logos.json'
import {teamLotChoices} from './teamLotStore.mjs'
import 'server-only'
import {proof,checkVersion,digest} from './queuePhotos.mjs'
import sharp from 'sharp'
import {listingScans,withListingScans,listingImageBytes} from './readyScans.mjs'
import {decisionSchema,decisions,saveLocalDecision,writeDecision,excludedCopy} from './readyDecisions.mjs'
import {holding,checkedTitle,proposedTitle} from './readyTerms.mjs'
import {readyChecks,openReviews,intakeQuestions} from './readyChecks.mjs'
import {randomUUID,createHash} from 'node:crypto'
import {captureReviews} from './captureReviewStore.mjs'
import {getTurso} from './db'
import {editableCard,editorImageBytes} from './cardEditorStore'
import {lookupCard} from './inventoryLookupStore'
import {reviewCard} from './imageReviewStore'
import {initializeStorefrontOrders} from './storefrontOrders'
import teams from '../data/team-bundles.json'
import {listingFeeReport} from './listingFeeReport.mjs'
import {listingCopyEvidence,listingEvidenceMessage} from './listingCopyEvidence'
import {defaultPaymentPolicy,needsFixedPricePaymentRepair} from './listingPaymentPolicy.mjs'
import {generatedDescription,initialListing,validateListing,listingXml} from './listingDraft.mjs'
import {tradingCall,listingFees,listingConflicts,verifyNoDuplicate,hostedImage,sellerAllowance} from './listingEbay'
const fail=(message,status=409)=>Object.assign(Error(message),{status})
let initialized
async function initialize(){
 if(!initialized)initialized=(async()=>{await initializeStorefrontOrders();await getTurso().execute(decisionSchema);await getTurso().execute(`CREATE TABLE IF NOT EXISTS marketplace_listing_drafts (id TEXT PRIMARY KEY,card_id TEXT NOT NULL,marketplace TEXT NOT NULL,data TEXT NOT NULL,status TEXT NOT NULL,revision INTEGER NOT NULL,source_revision TEXT NOT NULL,verified TEXT,result TEXT,updated_at INTEGER NOT NULL,UNIQUE(card_id,marketplace))`)})().catch(e=>{initialized=null;throw e});return initialized
}
const sourceRevision=c=>createHash('sha256').update(JSON.stringify([c.metadata,c.images,c.askingPrice,c.ownership,...(c.decision?[c.decision.revision]:[])])).digest('hex')
async function listingCard(id){
 const card=await editableCard(id),lookup=await lookupCard(id)
 const capture=lookup?(await captureReviews(getTurso(),lookup.id)).get(lookup.id):null
 const askingPrice=(reviewCard(id)?.priceCents||reviewCard(id)?.binPriceCents||0)/100 || capture?.ask || 0
 const scans=await listingScans(getTurso(),id)
 const source=withListingScans(card,scans)
 const decision=(await decisions(getTurso(),id)).get(id)
 const row=(await getTurso().execute({sql:"SELECT data FROM storefront_card_edits WHERE card_id=?",args:[id]})).rows[0]
 const edits=JSON.parse(row?.data||'{}')
 const finishEdited=Object.hasOwn(edits,'parallel')
 const suggested=!!lookup?.parallelSuggested && !finishEdited
 const open=await openReviews(getTurso())
 const held=excludedCopy(lookup||{}) || open.blocked.has(id)

 const photoHashes=Object.fromEntries(['front','back'].map(side=>[side,proof(source.images[side],capture?.photoQA,side,open.approvals.get(id+':'+side))]))
 return {...source,photoHashes,askingPrice,ownership:lookup?.ownership||'unknown',copyId:lookup?.id,capture,decision,suggested,held,finishEdited,questions:intakeQuestions(lookup,edits,open)}
}
const bothChecked=card=>!!(card.photoHashes.front&&card.photoHashes.back)
export async function checkedBytes(card,side){
 if(!card.images[side]?.url)throw fail('The '+side+' photo is missing. Add it before listing.',422)
 const bytes=await listingImageBytes(card,side,editorImageBytes)
 if(card.photoHashes[side]&&digest(bytes)!==card.photoHashes[side])throw fail('The '+side+' photo changed. Refresh and review the listing again.')
 return bytes
}

// Owner-initiated listings check the actual current files. An absent historical
// crop review is not a failed file check. Never manufacture an owner approval.
export async function listingPhotos(card){
 const photos={},hashes={}
 for(const side of ['front','back']){
  const bytes=await checkedBytes(card,side)
  hashes[side]=digest(bytes)
  try{
   const image=sharp(bytes,{failOn:'error'})
   const meta=await image.metadata()
   if(Math.max(meta.width||0,meta.height||0)<500)throw fail('The '+side+' photo needs at least 500 pixels on its longest side.',422)
   photos[side]=await image.rotate().jpeg({quality:95}).toBuffer()
  }catch(error){
   if(error.status)throw error
   throw fail('The '+side+' photo could not be read. Replace it before listing.',422)
  }
 }
 if(hashes.front===hashes.back)throw fail('The front and back use the same photo. Check the pair before listing.',422)
 return {photos,hashes}
}
export async function checkListingDuplicates(cardId,title) {
 if(typeof title!=='string'||!title.trim()||title.length>80)throw fail('Enter a listing title to check for matches.',400)
 const card=await listingCard(cardId)
 return {matches:await listingConflicts(title,cardId,card)}
}
const decode=r=>r?{...r,data:JSON.parse(r.data),verified:r.verified?JSON.parse(r.verified):null,result:r.result?JSON.parse(r.result):null}:null
async function draftRow(id){await initialize();const row=decode((await getTurso().execute({sql:'SELECT * FROM marketplace_listing_drafts WHERE id=?',args:[id]})).rows[0]);if(!row)throw fail('Draft not found.',404);return row}
export async function assertAvailable(card,options={}){
 if(card.held || excludedCopy(card.metadata))throw fail('This copy is held, bundled or awaiting correction.')
 if(card.decision && card.decision.kind!=='reopened' && !(options.reopen && holding(card.decision.kind)))
  throw fail('This copy already has a saved listing decision. Check Inventory.')
 if(options.complete && (readyChecks({...card.metadata,finishEdited:card.finishEdited},options.data,{suggested:card.suggested,review:card.capture,questions:card.questions}).required ||
     !card.images.front.url || !card.images.back.url)) throw fail('This card needs a correction in Flagged first.')
 const evidence=(await listingCopyEvidence(getTurso(),card.id)).get(card.id)
 if(evidence)throw fail(listingEvidenceMessage(evidence))

 if(card.capture && (!['Single','Pricing research'].includes(card.capture.disposition) || card.capture.issue || card.metadata.listingType==='Bundle')){
  throw fail(card.capture.issue || 'This capture is not cleared for single-card sale.')
 }

 if(card.ownership!=='owned')throw fail('This copy is not confirmed owned in the scanner inventory. Reconcile ownership first.')
 const bundle=teams.bundles.find(b=>b.cards.some(c=>c.id===card.id))
 if(bundle)throw fail('This card belongs to a reserved or sold team bundle.')
 const locks=(await getTurso().execute({sql:'SELECT status FROM storefront_copy_locks WHERE copy_id=?',args:[card.id]})).rows
 if(locks.length)throw fail('This physical card is sold, reserved, or already listed. Review its current sale before listing again.')
}
async function finishReview(cardId, card) {
 if (!card.copyId || Object.values(card.images).some(image => image.revision)) return null
 const db = getTurso()
 const available = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='inventory_intake_evidence'")
 if (!available.rows.length) return null
 const query = await db.execute({
  sql: "SELECT c.data AS copy_data, e.data AS evidence_data, e.stamp FROM inventory_lookup_copies c JOIN inventory_intake_evidence e ON e.source_id=c.source_id AND e.copy_id=c.copy_id WHERE c.copy_id=? AND json_extract(c.data,'$.publicId')=? LIMIT 1",
  args: [card.copyId, cardId],
 })
 const row = query.rows[0]
 if (!row) return null
 const copy = JSON.parse(row.copy_data)
 const stamp = JSON.stringify([copy.player,copy.season,copy.brand,copy.set,copy.number,copy.parallel,copy.serial,copy.images])
 if (row.stamp !== stamp) return null
 const evidence = JSON.parse(row.evidence_data)
 return {
  reference: evidence.finishReference || null,
  options: evidence.parallelOptionsSource ? evidence.parallelOptions || [] : [],
  candidate: evidence.finishConfirmed === false ? evidence.finishCandidate : null,
  confirmed: evidence.finishConfirmed === true,
  copy: {player:copy.player,year:copy.season,brand:copy.brand,set:copy.set,number:copy.number,family:copy.family,sport:copy.sport},
 }
}

export async function loadListing(cardId,marketplace){
 await initialize();if(!['ebay','facebook'].includes(marketplace))throw fail('Choose a marketplace.',400)
 const card=await listingCard(cardId),row=decode((await getTurso().execute({sql:'SELECT * FROM marketplace_listing_drafts WHERE card_id=? AND marketplace=?',args:[cardId,marketplace]})).rows[0])
 let availabilityError='';try{await assertAvailable(card)}catch(e){availabilityError=e.message}
 const paymentPolicyCorrected=Boolean(row&&['draft','verified'].includes(row.status)&&needsFixedPricePaymentRepair(row.data))
 const draft=paymentPolicyCorrected
  ? {...row,status:'draft',verified:null,data:{...row.data,paymentProfileId:defaultPaymentPolicy('fixed').id,paymentPolicySelection:'automatic',checks:{}}}
  : row||{id:null,revision:0,status:'draft',data:initialListing(card,marketplace)}
 const sourceChanged=!!row&&row.source_revision!==sourceRevision(card)
 const refreshed=sourceChanged && ['draft','verified'].includes(draft.status)
 if(!row && marketplace==='ebay')draft.data.title=card.decision?.title||proposedTitle(card.metadata)
 if(refreshed) {
  // Rebuild the card facts from the corrected copy. Preserve the seller's wording
  // and selling terms, never reuse an earlier verification or duplicate waiver.
  const current=initialListing(card,marketplace)
  if(marketplace==='ebay' && generatedDescription(draft.data.description))draft.data.description=current.description
  const attributes={...draft.data.attributes}
  for(const key of ['Player/Athlete','Sport','Manufacturer','Set','Card Number','Season','Team','League','Parallel/Variety','Insert Set','Serial Number','Autographed','Professional Grader','Grade','Print Run'])delete attributes[key]
  draft.data={...draft.data,attributes:{...attributes,...current.attributes},checks:{},duplicateAcknowledged:[]}
  draft.status='draft';draft.verified=null
 }
 if(draft.status==='verified'&&['front','back'].some(k=>!draft.verified?.photoHashes?.[k]||(card.photoHashes[k]&&card.photoHashes[k]!==draft.verified.photoHashes[k]))){
  draft.status='draft'
  draft.verified=null
  draft.data.checks={...draft.data.checks,images:false}
 }
 const parallelReview = marketplace === 'ebay' ? await finishReview(cardId,card) : null
 return {card,availabilityError,draft,paymentPolicyCorrected,parallelReview,sourceRevision:sourceRevision(card),sourceChanged,refreshed}
}
export async function decideListing(body) {
 await initialize()
 const card=await listingCard(body.cardId)
 const reopen=body.kind==='reopened'
 if(!reopen && body.sourceRevision!==sourceRevision(card))throw fail('Card details or photos changed. Refresh Ready.')
 const row=(await getTurso().execute({sql:"SELECT data FROM marketplace_listing_drafts WHERE card_id=? AND marketplace='ebay'",args:[body.cardId]})).rows[0]
 const draft=row?JSON.parse(row.data):null
 await assertAvailable(card,{reopen,complete:!reopen,data:draft})
 if(body.kind==='site'){
  await listingPhotos(card)
  const ids=body.confirmed===true&&Array.isArray(body.acknowledged)?body.acknowledged.filter(id=>typeof id==='string'&&/^\d{8,20}$/.test(id)):[]
  await verifyNoDuplicate(checkedTitle(body.title),card.id,card,[...ids,...(draft?.title===body.title?draft.duplicateAcknowledged||[]:[])])
 }
 const team=body.kind==='teamlot'?lotTeam(card.metadata,body.title,Object.keys(proTeams)):null
 return saveLocalDecision(getTurso(),body,card.revision,tx=>checkVersion(tx,card,['front','back']),team)
}

export async function saveListing(body){
 await initialize();const data=validateListing(body.data),card=await listingCard(body.cardId)
 data.checks.images=bothChecked(card)
 if(body.sourceRevision!==sourceRevision(card))throw fail('Card details, photos or site price changed. Reopen before saving.')
 if(!Number.isSafeInteger(body.revision))throw fail('Invalid draft version.',400)
 const tx=await getTurso().transaction('write')
 try{
  if((await teamLotChoices(tx,card.id)).length)throw fail('This copy is in Team Lots.')
  const old=(await tx.execute({sql:'SELECT * FROM marketplace_listing_drafts WHERE card_id=? AND marketplace=?',args:[card.id,data.marketplace]})).rows[0]
  if(Number(old?.revision||0)!==body.revision)throw fail('Draft changed in another window. Reopen before saving.')
  if(old&&['publishing','published','uncertain'].includes(old.status))throw fail('This draft has already been submitted. Check its marketplace status.')
  const id=old?.id||randomUUID(),revision=body.revision+1
  await tx.execute({sql:`INSERT INTO marketplace_listing_drafts VALUES(?,?,?,?,'draft',?,?,NULL,NULL,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,status='draft',revision=excluded.revision,source_revision=excluded.source_revision,verified=NULL,updated_at=excluded.updated_at`,args:[id,card.id,data.marketplace,JSON.stringify(data),revision,sourceRevision(card),Date.now()]})
  await tx.commit();return {id,revision,status:'draft',data}
 }catch(e){await tx.rollback();throw e}finally{tx.close()}
}
export async function verifyListing(body,expectedPhotos=null){
 const row=await draftRow(body.id)
 if(row.revision!==body.revision||!['draft','verified'].includes(row.status))throw fail('Save the current draft before verifying.')
 if(needsFixedPricePaymentRepair(row.data))throw fail('Reload this Buy It Now draft to apply its payment policy before verifying.')
 const card=await listingCard(row.card_id)
 if(sourceRevision(card)!==row.source_revision)throw fail('Card details or photos changed. Reopen and review before saving again.')
 await assertAvailable(card,{complete:true,data:row.data})
 const {photos,hashes}=await listingPhotos(card)
 if(expectedPhotos&&['front','back'].some(side=>expectedPhotos[side]!==hashes[side]))throw fail('Photos changed. Refresh Ready to review the current images.')
 const d=validateListing({...row.data,checks:{...row.data.checks,images:true}},{complete:true})
 if(d.marketplace!=='ebay')throw fail('Facebook publishing requires a local Chrome connection. Use the prepared listing handoff.',422)
 await verifyNoDuplicate(d.title,row.card_id,card,d.duplicateAcknowledged)
 const pictures=await Promise.all(['front','back'].map(side=>hostedImage(photos[side])))
 const xml=listingXml(d,{id:row.card_id,pictures,uuid:row.id,bestOfferEnabled:card.capture?false:undefined}),r=await tradingCall(d.format==='fixed'?'VerifyAddFixedPriceItem':'VerifyAddItem',xml),verified={xml,photoHashes:hashes,feeReport:listingFeeReport(r),allowance:await sellerAllowance().catch(()=>null),fees:listingFees(r),warnings:(Array.isArray(r.Errors)?r.Errors:r.Errors?[r.Errors]:[]).map(e=>e.LongMessage||e.ShortMessage),at:Date.now(),sourceRevision:sourceRevision(card)}
 if(sourceRevision(await listingCard(row.card_id))!==row.source_revision)throw fail('Card details changed during validation. Reopen and review again.')
 const update=await getTurso().execute({sql:"UPDATE marketplace_listing_drafts SET verified=?,data=json_set(data,'$.checks.images',json('true')),status='verified' WHERE id=? AND revision=? AND status IN ('draft','verified')",args:[JSON.stringify(verified),row.id,row.revision]})
 if(!update.rowsAffected)throw fail('Draft changed during verification. Verify it again.')
 return {id:row.id,revision:row.revision,status:'verified',feeReport:verified.feeReport,allowance:verified.allowance,at:verified.at,fees:verified.fees,warnings:verified.warnings}
}
export async function publishListing(body,background=null){
 const row=await draftRow(body.id)
 if(row.status==='published')return {status:'published',...row.result}
 if(row.status!=='verified'||row.revision!==body.revision||!row.verified||Date.now()-row.verified.at>15*60*1000)throw fail('Verify this draft again before publishing.')
 if(needsFixedPricePaymentRepair(row.data))throw fail('Verify this draft again with the Buy It Now payment policy.')
 if(body.confirmed!==true)throw fail('Review and confirm this listing.',400)
 const card=await listingCard(row.card_id)
 for(const side of ['front','back']){
  if(digest(await checkedBytes(card,side))!==row.verified.photoHashes?.[side])throw fail('The '+side+' photo changed. Verify this draft again.')
 }
 if(sourceRevision(card)!==row.verified.sourceRevision)throw fail('Card details changed after verification. Save and verify again.')
 if(row.data.format==='auction'&&row.data.startMode==='scheduled'&&!(Date.parse(row.data.startAt)>=Date.now()+600000))
  throw fail('Choose a later auction start and verify again.')
 await assertAvailable(card,{complete:true,data:row.data});await verifyNoDuplicate(row.data.title,row.card_id,card,row.data.duplicateAcknowledged)
 const db=getTurso(),tx=await db.transaction('write')
 try{
  await checkVersion(tx,card,['front','back'])
  if(background)await reserveCapacity(tx,background.job,background.account,row.data,row.verified.feeReport)
  const changed=await tx.execute({sql:"UPDATE marketplace_listing_drafts SET status='publishing',updated_at=? WHERE id=? AND revision=? AND status='verified' AND verified=?",args:[Date.now(),row.id,row.revision,JSON.stringify(row.verified)]})
  if(!changed.rowsAffected)throw fail('This listing is already being submitted.')
  const kind=row.data.format==='auction'?'auction':row.data.includeStorefront?'both':'ebay'
  await writeDecision(tx,row.card_id,kind,row.data.price,card.decision?.revision||0,row.data.title)
  await tx.execute({sql:"INSERT INTO storefront_copy_locks VALUES(?,?,'marketplace')",args:[row.card_id,`listing:${row.id}`]});await tx.commit()
 }catch(e){await tx.rollback();if(e.fee)throw e;throw fail(e.status?e.message:'This card is already reserved or being listed.')}finally{tx.close()}
 try{
  const r=await tradingCall(row.data.format==='fixed'?'AddFixedPriceItem':'AddItem',row.verified.xml),itemId=r.ItemID
  if(!/^\d+$/.test(itemId||''))throw Error('No listing ID returned')
  const result={itemId,url:`https://www.ebay.com/itm/${itemId}`,feeReport:listingFeeReport(r,'publication'),fees:listingFees(r),publishedAt:new Date().toISOString()}
  await db.execute({sql:"UPDATE marketplace_listing_drafts SET status='published',result=?,updated_at=? WHERE id=?",args:[JSON.stringify(result),Date.now(),row.id]})
  return {status:'published',...result}
 }catch(e){
  // A timeout or persistence error can follow a successful AddItem. Keep the
  // physical-copy lock and never retry automatically, even on a definite error.
  await db.execute({sql:"UPDATE marketplace_listing_drafts SET status='uncertain',result=?,updated_at=? WHERE id=?",args:[JSON.stringify({message:'Check eBay Seller Hub and reconcile this draft before retrying.'}),Date.now(),row.id]})
  throw Object.assign(fail('eBay publication was not confirmed. Check Seller Hub before retrying. This card remains reserved.',409),{uncertain:true})
 }
}

// One account read per active batch window. Verification and AddItem still
// check the exact draft, physical copy, photos and current listings separately.
export async function processReadyBatch(batch,options){
 let capacity,started=0
 return runJobs(getTurso(),batch,async(input,job)=>{
  const detail=await loadListing(input.id,'ebay')
  let data
  try{data=readyDraft(input,detail)}catch(e){throw fail(e.message)}
  const saved=await saveListing({cardId:input.id,data,revision:input.draftRevision,sourceRevision:detail.sourceRevision})
  await checkRecentReceipts(getTurso(),input,saved.data.duplicateAcknowledged)
  if(!capacity||Date.now()-started>120000){
   started=Date.now()
   capacity=sellerCapacity(tradingCall,sellerAllowance).catch(()=>null)
  }
  let checked
  try{checked=await verifyListing(saved,input.photoHashes)}catch(e){
   if(/photo|image/i.test(e.message)){
    await getTurso().execute({sql:'DELETE FROM ready_photo_sizes WHERE image_key IN (?,?)',args:[input.id+':front',input.id+':back']})
   }
   throw e
  }
  const reason=feeProblem(checked.feeReport)
  if(reason)throw Object.assign(fail(reason),{fee:reason!==unverifiedFees})
  const account=await capacity
  if(!account)throw fail('Could not verify seller limits.')
  return publishListing({...checked,confirmed:true},{job,account})
 },options)
}
