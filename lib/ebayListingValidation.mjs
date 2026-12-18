// Deliberately exposes no execute operation. Only post the same evidence already
// checked by the seller workflow. Refuse to infer missing package dimensions.
import { xmlEscape } from './listingDraft.mjs'

function requireValue(ok, message) {
  if (!ok) throw Error(message)
}

function gallery(urls, count) {
  requireValue(Array.isArray(urls) && urls.length===count && count>0 && count<=24 &&
    new Set(urls).size===count && urls.every(url=>/^https:\/\/i\.ebayimg\.com\//.test(url)), 'Unverified gallery')
  return [...urls]
}

export function createInput(d, {id, uuid, pictures, bestOfferEnabled, members=[id]}) {
  const auction=d.format==='auction'
  const quantity=members.length
  requireValue(quantity>0 && new Set(members).size===quantity && members.every(m=>typeof m==='string' && m) &&
    (!auction || quantity===1), 'Unreconciled listing copies')
  const key=uuid.replaceAll('-','').toUpperCase()
  requireValue(/^[0-9A-F]{32}$/.test(key) && id && d.marketplace==='ebay' &&
    (auction || d.format==='fixed') && d.price>0, 'Invalid eBay draft')
  const {length,width,height,weightOz}=d.package
  requireValue(Number.isInteger(weightOz) && weightOz>0, 'Package weight requires whole ounces')
  const envelope=d.shippingProfileId==='271539890012'
  requireValue((height>=0.1 && width>0 && length>0) || (envelope && height==null), 'Package dimensions incomplete')
  const terms={
    listingFormat:auction?'AUCTION':'FIXED_PRICE',
    lifecycleTerms:{listingDurationInDays:auction?'DAYS_'+d.duration:'GTC',
      ...(auction && d.startMode==='scheduled'?{scheduledToStartAt:new Date(d.startAt).toISOString()}:{})},
    bestOfferTerms:{bestOfferEnabled:auction?d.bestOfferEnabled===true:(bestOfferEnabled??d.price>2)},
    itemLocation:{country:'US',location:d.location,postalCode:d.postalCode},
    paymentTerms:{businessPolicyId:d.paymentProfileId},returnTerms:{businessPolicyId:d.returnProfileId},
    fulfillmentTerms:{
      shippingTerms:{businessPolicy:{businessPolicyId:d.shippingProfileId}},
      packageSpecifications:{measurementSystem:'ENGLISH',
        ...(height==null?{}:{packageDimensions:{length,width,height}}),
        packageWeight:{majorUnit:Math.floor(weightOz/16),minorUnit:weightOz%16}},
    },
  }
  return {marketplace:'EBAY_US',idempotencyKey:key,inventoryTrackingBySku:false,sku:'eetee-'+id,
    options:{operationMode:'VALIDATE'},listingTerms:terms,
    listingItems:{items:[{itemTerms:{availability:{quantityAvailable:quantity},
      pricingTerms:auction?{auctionPrice:{startingBidPrice:d.price}}:{fixedPrice:d.price}}}]},
    product:{title:d.title,description:'<div>'+d.description.split('\n').map(p=>'<p>'+xmlEscape(p)+'</p>').join('')+'</div>',
      categories:{primaryCategoryId:d.categoryId},imageUrls:gallery(pictures,2*quantity),
      aspects:Object.entries(d.attributes).map(([name,value])=>({name,values:[value]})),
      itemCondition:{conditionId:d.conditionId,conditionDescription:d.conditionDescription,
        conditionDescriptors:d.conditionDescriptors.map(c=>({name:c.name,
          ...(c.value?{values:[c.value]}:{additionalInformation:c.additionalInfo})}))}},
  }
}

export function revisionInput(id, plan) {
  const {quantity,members,description}=plan
  requireValue(/^\d+$/.test(id) && Number.isInteger(quantity) && quantity>=2 && description &&
    members.length===quantity && new Set(members).size===quantity, 'Unreconciled quantity revision')
  return {marketplace:'EBAY_US',listingIdentifier:{listingId:id},options:{operationMode:'VALIDATE'},
    listingItems:{items:[{itemTerms:{availability:{quantityAvailable:quantity}}}]},
    product:{description,imageUrls:gallery(plan.gallery,quantity*2)}}
}

const details=`
  marketplace
  items { sku itemTerms { availability { quantityAvailable quantitySold }
    pricingTerms { fixedPrice { original { value currency } } auctionPrice { startingBidPrice { original { value currency } } } } } }
  sellerProduct { title description aspects { name values } images { ebayImageUrl externalImageUrl order }
    categories { primaryCategory { categoryId } }
    itemCondition { itemConditionId conditionDescription conditionDescriptors { additionalInformation
      conditionDescriptor { conditionDescriptorId } conditionDescriptorValues { conditionDescriptorValueId } } } }
  listingTerms { listingFormat lifecycleTerms { listingDurationInDays startAt }
    bestOfferTerms { acceptBestOffer } listingPaymentTerms { businessPolicy { businessPolicyId } }
    listingReturnTerms { businessPolicy { businessPolicyId } }
    listingFulfillmentTerms { shippingTerms { shippingBusinessPolicy { businessPolicy { businessPolicyId } } }
      packageSpecifications { packageDimensions { length width height } packageWeight { majorUnit minorUnit } } } }`

export const listingQuery=`query SellerListing($input: SellerListingsInput!) {
  sellerListings(input:$input) { __typename ... on ListingsSuccess { listings { __typename
    ... on ListingSuccess { listingId listing { listingId ${details} } } } } }
}`
function validationQuery(kind) {
  return `mutation Check${kind}($input: ${kind}ListingInput!) {
    ${kind.toLowerCase()}Listing(input:$input) { __typename
      ... on ${kind}ListingValidationSuccess {
        listing { sku ${details} }
        listingFees { listingFeeType feeAmount { value currency } promotionalDiscount { value currency } }
        warnings { warningCode warningMessage }
      }
      ... on ${kind}ListingValidationError { errorCode errorMessage
        violations { inputPath violationCode violationDescription } warnings { warningCode warningMessage } }
    }
  }`
}
export const createQuery=validationQuery('Create')
export const updateQuery=validationQuery('Update')

async function post(token,query,input,request) {
  const response=await request('https://graphqlapi.ebay.com/graphql',{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-EBAY-C-MARKETPLACE-ID':'EBAY_US'},
    body:JSON.stringify({query,variables:{input}}),
  })
  if(!response.ok)throw Error('eBay Listing HTTP '+response.status)
  const body=await response.json()
  if(body.errors?.length || !body.data)throw Error(body.errors?.some(e=>/permissions|scope/i.test(e.message))?
    'eBay Listing permission required':'Incomplete eBay Listing response')
  return body.data
}
export async function sellerListing(token,id,request=fetch) {
  requireValue(/^\d+$/.test(id),'Missing listing ID')
  const {sellerListings}=await post(token,listingQuery,{listings:[{listingId:id}]},request)
  const row=sellerListings?.listings?.[0]
  requireValue(row?.__typename==='ListingSuccess' && row.listingId===id && row.listing?.listingId===id,'Listing identity not verified')
  return row.listing
}
export async function validateOnly(token,input,request=fetch) {
  requireValue(input?.options?.operationMode==='VALIDATE' && input.marketplace==='EBAY_US','Validation only')
  const update=!!input.listingIdentifier
  const data=await post(token,update?updateQuery:createQuery,{...input,options:{operationMode:'VALIDATE'}},request)
  const result=update?data.updateListing:data.createListing
  const expected=update?'UpdateListingValidation':'CreateListingValidation'
  requireValue(result?.__typename===expected+'Success'||result?.__typename===expected+'Error','Unexpected eBay validation result')
  return result
}
