import {auctionInstant,destination,termsError} from './readyTerms.mjs'
import {normalize} from './inventoryLookup.mjs'

export function publicationRequest(card,terms,matches=[]){
 const {id,copyId,revision,decisionRevision,photoHashes,player,year,set,number,parallel,serial,batchId}=card
 return {id,copyId,revision,decisionRevision,photoHashes,player,year,set,number,parallel,serial,batchId,
  draftRevision:card.listingTerms?.revision||0,terms,acknowledged:matches.map(m=>m.id)}
}

export function readyDraft(input,detail){
 const {terms}=input
 const {card,draft,availabilityError}=detail
 const problem=termsError(terms)
 if(problem||availabilityError)throw Error(problem||availabilityError)
 if(['player','year','set','number','parallel','serial'].some(k=>normalize(input[k])!==normalize(card.metadata[k]))||
   card.copyId!==input.copyId||card.revision!==input.revision||(card.decision?.revision||0)!==input.decisionRevision||
   !['draft','verified'].includes(draft.status)||draft.revision!==input.draftRevision||
   (detail.sourceChanged&&!detail.refreshed))throw Error('Card or draft changed. Review the current copy in Ready.')
 const base=draft.data,kind=destination(terms),auction=kind==='auction'
 const price=Number(auction?terms.bid:terms.bin)
 const title=terms.title.trim()
 const ground=(auction||price>20)&&base.shippingProfileId==='271539890012'
 return {...base,title,format:terms.format,price,duration:terms.duration,includeStorefront:kind==='both',
  duplicateAcknowledged:[...new Set([...(title===base.title?base.duplicateAcknowledged||[]:[]),...input.acknowledged])],
  ...(base.format!==terms.format?{paymentPolicySelection:'automatic'}:{}),
  ...(auction?{bestOfferEnabled:terms.offers}:{}),
  ...(ground?{shippingProfileId:'271651693012',package:{...base.package,height:2,weightOz:5}}:{}),
  startMode:auction?terms.startMode:'',
  startAt:auction&&terms.startMode==='scheduled'?auctionInstant(terms.startAt):'',
  priceSource:auction?'Starting bid set in Ready':'Buy It Now price confirmed in Ready',
  checks:{images:false,identity:true,copy:true,attributes:true,terms:true}}
}

// ListingFee is the total. A promotion can appear on both it and its
// components. Never apply the same discount twice or net a receipt again.
export const unverifiedFees='eBay did not confirm the listing fees in USD.'
export function feeProblem(report){
 const receipt=report?.phase==='publication'
 const unknown=unverifiedFees
 const entries=report?.entries||[]
 const total=entries.find(f=>f.name==='ListingFee')
 const insertion=entries.find(f=>f.name==='InsertionFee')
 if(!total||!insertion||entries.some(f=>f.currency!=='USD'||!Number.isFinite(f.amount)||f.amount<0))return unknown
 const cents=n=>Math.round(n*100)
 const net=f=>cents(f.amount)-(receipt?0:cents(f.promotionalDiscount||0))
 const parts=entries.filter(f=>f.name!=='ListingFee')
 if(entries.some(f=>net(f)<0||net(f)>cents(f.amount)))return unknown
 const components=parts.reduce((sum,f)=>sum+net(f),0)
 const due=Math.max(components,net(total))
 if(due>0)return 'eBay '+(receipt?'reported':'quoted')+' $'+(due/100).toFixed(2)+' in listing fees after discounts.'
 return ''
}
export function capacityProblem(account,data,reserved,now=Date.now()){
 if(!account||!Number.isFinite(account.at)||now-account.at>180000||
   !Number.isFinite(account.quantity)||!Number.isFinite(account.amount))return 'eBay selling limits could not be verified.'
 if(account.quantity<=reserved.count||Math.round(account.amount*100)<reserved.cents+Math.round(data.price*100))
  return 'The remaining eBay item or dollar limit would be exceeded.'
 const available=account.ledger?.remaining?.[data.format]
 if(!Number.isFinite(available)||!['261328','261329'].includes(data.categoryId))return 'Store insertion coverage could not be verified.'
 if(available<=reserved[data.format])return 'No confirmed free Store insertions remain for this format.'
 return ''
}
