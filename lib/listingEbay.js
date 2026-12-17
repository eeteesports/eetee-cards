import 'server-only'
import {XMLParser} from 'fast-xml-parser'
import {getTurso} from './db'
import {readCopyEvidence} from './correctionReview.mjs'
import {exactListingConflicts} from './listingDuplicates.mjs'
const parser=new XMLParser({ignoreAttributes:false,parseTagValue:false}),fail=(message,status=422)=>Object.assign(Error(message),{status}),array=x=>x==null?[]:Array.isArray(x)?x:[x]
export async function sellerToken(){
 const db=getTurso(),row=(await db.execute("SELECT * FROM ebay_auth WHERE id='ebay'")).rows[0]
 if(!row?.refresh_token)throw fail('Connect your eBay seller account first.')
 if(row.access_token&&Date.parse(row.access_token_expires_at)>Date.now()+300000)return row.access_token
 const {EBAY_APP_ID,EBAY_CERT_ID}=process.env;if(!EBAY_APP_ID||!EBAY_CERT_ID)throw fail('eBay seller credentials are not configured.',503)
 const r=await fetch('https://api.ebay.com/identity/v1/oauth2/token',{method:'POST',headers:{Authorization:`Basic ${Buffer.from(`${EBAY_APP_ID}:${EBAY_CERT_ID}`).toString('base64')}`,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:row.refresh_token}),signal:AbortSignal.timeout(12000)}),data=await r.json()
 if(!r.ok||!data.access_token)throw fail('Reconnect your eBay seller account.')
 await db.execute({sql:"UPDATE ebay_auth SET access_token=?,access_token_expires_at=?,updated_at=datetime('now') WHERE id='ebay'",args:[data.access_token,new Date(Date.now()+Number(data.expires_in)*1000).toISOString()]});return data.access_token
}
export async function tradingCall(call,content='',{token,bytes}={}){
 token=token||await sellerToken();const xml=`<?xml version="1.0" encoding="utf-8"?><${call}Request xmlns="urn:ebay:apis:eBLBaseComponents">${content}</${call}Request>`
 let body=xml,headers={'X-EBAY-API-CALL-NAME':call,'X-EBAY-API-SITEID':'0','X-EBAY-API-COMPATIBILITY-LEVEL':'1457','X-EBAY-API-IAF-TOKEN':token}
 if(bytes){body=new FormData();body.append('XML Payload',xml);body.append('file',new Blob([bytes],{type:'image/jpeg'}),'card.jpg')}else headers['Content-Type']='text/xml'
 const r=await fetch('https://api.ebay.com/ws/api.dll',{method:'POST',headers,body,signal:AbortSignal.timeout(18000)}),data=parser.parse(await r.text())[`${call}Response`]
 if(!r.ok||!data||!['Success','Warning'].includes(data.Ack))throw fail(array(data?.Errors).filter(e=>e.SeverityCode!=='Warning').map(e=>e.LongMessage||e.ShortMessage).join(' ').slice(0,1000)||'eBay did not confirm the request.')
 return data
}
export async function sellerPolicies(){
 const r=await tradingCall('GetUserPreferences','<ShowSellerProfilePreferences>true</ShowSellerProfilePreferences>'),profiles=array(r.SellerProfilePreferences?.SupportedSellerProfiles?.SupportedSellerProfile)
 const policies={shipping:[],payment:[],returns:[]},mapping={SHIPPING:['shipping','fulfillmentPolicyId'],PAYMENT:['payment','paymentPolicyId'],RETURN:['returns','returnPolicyId'],RETURN_POLICY:['returns','returnPolicyId']}
 for(const p of profiles){const target=mapping[p.ProfileType];if(target)policies[target[0]].push({[target[1]]:String(p.ProfileID),name:p.ProfileName,summary:p.ShortSummary||''})}
 return policies
}
export async function conditionPolicies(){
 const token=await sellerToken(),url='https://api.ebay.com/sell/metadata/v1/marketplace/EBAY_US/get_item_condition_policies?filter=categoryIds:%7B261328%7D'
 const r=await fetch(url,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(15000)})
 if(!r.ok)throw fail('Could not load eBay condition options. Reconnect eBay or try again later.')
 const data=await r.json();return data.itemConditionPolicies?.find(p=>p.categoryId==='261328')||data.itemConditionPolicies?.[0]||{}
}
export async function hostedImage(bytes){
 const token=await sellerToken(),body=new FormData();body.append('image',new Blob([bytes],{type:'image/jpeg'}),'card.jpg')
 const r=await fetch('https://apim.ebay.com/commerce/media/v1_beta/image/create_image_from_file',{method:'POST',headers:{Authorization:'Bearer '+token},body,signal:AbortSignal.timeout(20000)}),data=await r.json().catch(()=>({}))
 if(!r.ok||!data.imageUrl?.startsWith('https://'))throw fail('eBay photo hosting failed. Your saved draft is retained.',422)
 return data.imageUrl
}
const listingSnapshots = new Map()
const listingRequests = new Map()

async function sellerListingItems(kind, fresh = false) {
 const previous = listingSnapshots.get(kind)
 if (!fresh && previous && Date.now()-previous.loadedAt<60000) return previous
 if (listingRequests.has(kind)) return listingRequests.get(kind)

 const request = (async () => {
  const items = new Map(),token = await sellerToken()
  for (let page=1;page<=30;page++) {
   const result = await tradingCall('GetMyeBaySelling',`<${kind}><Include>true</Include><Pagination><EntriesPerPage>200</EntriesPerPage><PageNumber>${page}</PageNumber></Pagination></${kind}>`,{token})
   const list = result[kind]
   if (!list && page===1) break
   const pages = Number(list?.PaginationResult?.TotalNumberOfPages || 0)
   if (pages>30 || !list) throw fail('eBay returned an incomplete listings snapshot.',503)
   for (const item of array(list.ItemArray?.Item)) {
    if (/^\d+$/.test(String(item.ItemID || ''))) items.set(String(item.ItemID),item)
   }
   if (page>=pages) break
  }
  const snapshot = {items:[...items.values()],loadedAt:Date.now()}
  listingSnapshots.set(kind,snapshot)
  return snapshot
 })()
 listingRequests.set(kind,request)
 try { return await request } finally { listingRequests.delete(kind) }
}

export async function listingConflicts(title,id,card,acknowledged=[],fresh=false) {
 const snapshots = await Promise.all(['ActiveList','ScheduledList'].map(kind => sellerListingItems(kind,fresh)))
 const matches=exactListingConflicts(snapshots.flatMap(snapshot => snapshot.items),title,id,card?.copyId,acknowledged)
 if(!id||!matches.some(m=>!m.sameCopy))return matches
 const {confirmed}=await readCopyEvidence(getTurso(),id)
 return matches.filter(m=>m.sameCopy||!confirmed.has(m.id))
}

export async function verifyNoDuplicate(title,id,card,acknowledged=[]) {
 const matches = await listingConflicts(title,id,card,acknowledged,true)
 if (!matches.length) return
 const message = matches.some(match => match.sameCopy)
  ? 'This physical copy is already active or scheduled on eBay.'
  : 'Confirm that each matching eBay listing is for a different physical copy.'
 throw Object.assign(fail(message),{duplicates:matches})
}

export function listingFees(r){return array(r.Fees?.Fee).map(f=>({name:f.Name,amount:Number(f.Fee?.['#text']??f.Fee??0),currency:f.Fee?.['@_currencyID']||'USD'})).filter(f=>f.amount>0)}

let allowanceCache=null
export async function sellerAllowance(){
 if(allowanceCache&&Date.now()-allowanceCache.at<900000)return allowanceCache
 const r=await tradingCall('GetUser'),subscriptions=array(r.User?.UserSubscription),level=['Basic','Premium','Anchor','Enterprise','Starter'].find(level=>subscriptions.includes('EBayStore'+level))||null
 allowanceCache={at:Date.now(),storeLevel:level,remaining:null,source:'eBay GetUser',policyUrl:'https://www.ebay.com/help/selling/listings/listing-tips/free-listings?id=4163'}
 return allowanceCache
}

export async function activeSellerListings({includeSku=false,includeScheduled=false,fresh=false}={}) {
 const [active,scheduled]=await Promise.all([sellerListingItems('ActiveList',fresh),includeScheduled?sellerListingItems('ScheduledList',fresh):null])
 const ids=new Set(active.items.map(item=>item.ItemID))
 const items=active.items.concat(scheduled?.items.filter(item=>!ids.has(item.ItemID))||[])
 const loadedAt=active.loadedAt
 const listings = items.map(item => {
  const id = String(item.ItemID)
  const amount = item.SellingStatus?.CurrentPrice || item.StartPrice
  const price = Number(amount?.['#text'] ?? amount ?? NaN)
  const photo = item.PictureDetails?.GalleryURL
  return {
   ...(includeSku ? {sku:item.SKU || ''} : {}),
   ...(includeScheduled && !ids.has(item.ItemID) ? {scheduled:true,startAt:item.ListingDetails?.StartTime || item.ScheduleTime} : {}),
   id,title:item.Title||'eBay listing '+id,format:item.ListingType==='Chinese'?'Auction':'Buy It Now',
   price:Number.isFinite(price)?price:null,currency:amount?.['@_currencyID']||'USD',
   photo:typeof photo==='string'&&/^https:\/\/i\.ebayimg\.com\//i.test(photo)?photo:null,
   endAt:item.ListingDetails?.EndTime||null
  }
 })
 return {listings,loadedAt}
}
