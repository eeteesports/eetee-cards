import 'server-only'
import {randomUUID} from 'node:crypto'
import sharp from 'sharp'
import {loadListing,assertAvailable,checkedBytes} from './listingStore'
import {checkVersion} from './queuePhotos.mjs'
import {writeDecision,excludedCopy} from './readyDecisions.mjs'
import {activeSellerListings,tradingCall,hostedImage} from './listingEbay'
import {listingFeeReport} from './listingFeeReport.mjs'
import {candidates,eligibleCapture,exactItem,confirmed,revision} from './quantityListing.mjs'

const sql=(db,sql,...args)=>db.execute({sql,args})
const rows=async(db,...args)=>(await sql(db,...args)).rows
const item=async id=>(await tradingCall('GetItem','<ItemID>'+id+'</ItemID><DetailLevel>ReturnAll</DetailLevel><IncludeItemSpecifics>true</IncludeItemSpecifics>')).Item
const ensure=ok=>{if(!ok)throw Error('Quantity check changed')}
const sides=['front','back']

async function transaction(db,fn){
 const tx=await db.transaction('write')
 try{await fn(tx);await tx.commit()}finally{tx.close()}
}

// The SKU identifies the first physical copy. After the first sale it may no
// longer be in the gallery, so subsequent revisions use the saved member order.
export async function coverage(db,i){
 const [map]=await rows(db,'SELECT * FROM ebay_cloud_listings WHERE item_id=?',i.ItemID)
 if(map && (!['single','quantity'].includes(map.kind)||map.sku!==i.SKU))return
 const legacy=i.SKU.startsWith('ET-')
 let members=map&&JSON.parse(map.copies)
 if(!members){
  const original=await rows(db,legacy?'SELECT copy_id FROM inventory_lookup_copies WHERE copy_id=?':
    "SELECT copy_id FROM inventory_lookup_copies WHERE json_extract(data,'$.publicId')=?",i.SKU.slice(legacy?3:6))
  if(original.length!==1)return
  members=[original[0].copy_id]
 }
 if(!Array.isArray(members)||members.length*2!==i.PictureDetails.PictureURL.length||new Set(members).size!==members.length)return
 const copies=await rows(db,`SELECT c.copy_id,c.data,l.status,l.order_id,r.kind,
   d.id draft,json_extract(d.result,'$.itemId') receipt
   FROM inventory_lookup_copies c
   LEFT JOIN storefront_copy_locks l ON l.copy_id=json_extract(c.data,'$.publicId')
   LEFT JOIN ready_decisions r ON r.card_id=json_extract(c.data,'$.publicId')
   LEFT JOIN marketplace_listing_drafts d ON d.card_id=json_extract(c.data,'$.publicId') AND d.marketplace='ebay' AND d.status='published'
   WHERE c.copy_id IN (SELECT value FROM json_each(?))`,JSON.stringify(members))
 const available=[]
 let reserve=null,site=false
 for(const id of members){
  const found=copies.filter(c=>c.copy_id===id)
  if(found.length!==1)return
  const c=found[0],m=JSON.parse(c.data)
  if(c.status==='sold')continue
  if(m.ownership!=='owned'||excludedCopy(m)||(m.ebayListingId&&String(m.ebayListingId)!==i.ItemID))return
  if(c.status==='marketplace'){
   if(!(c.order_id==='ebay-item:'+i.ItemID || (c.receipt===i.ItemID && c.order_id==='listing:'+c.draft)))return
  }else if(!c.status&&!c.kind&&!c.receipt&&legacy&&i.SKU==='ET-'+id)reserve=m.publicId
  else return
  if(c.kind==='both')site=true
  available.push(id)
 }
 if(!available.length||available.length!==Number(i.Quantity)-Number(i.SellingStatus.QuantitySold))return
 return {members,available,reserve,site}
}

async function uniqueMatch(meta,listings){
 const matches=candidates(meta,listings)
 if(!matches.length||matches.length>6)return null
 const options=[]
 for(const match of matches){
  const current=await item(match.id)
  if(current.ItemID===match.id&&current.SKU===match.sku&&exactItem(current,meta))options.push(current)
 }
 return options.length===1?options[0]:null
}

export async function activeSingle(db,identity){
 if(identity.serial||identity.graded!==false||identity.autographed!==false||identity.relic!==false)return false
 const meta={...identity,year:identity.season,set:identity.marketSet||identity.set,teams:[identity.known?.team||identity.team]}
 const {listings}=await activeSellerListings({includeSku:true})
 const match=await uniqueMatch(meta,listings)
 return Boolean(match&&await coverage(db,match))
}

const stamp=i=>JSON.stringify([i.ItemID,i.Title,i.SKU,i.Description,i.ItemSpecifics,i.PictureDetails.PictureURL,
 i.Quantity,i.SellingStatus.QuantitySold,i.SellingStatus.CurrentPrice,i.SellerProfiles])
async function combine(db,job,listings,deadline){
 const {card_id:id,copy_id:copyId}=job
 const {card,draft,availabilityError,sourceRevision}=await loadListing(id,'ebay')
 if(availabilityError||draft.id||card.copyId!==copyId||!eligibleCapture(card))return 'review'
 await assertAvailable(card,{complete:true,data:draft.data})
 const i=await uniqueMatch(card.metadata,listings)
 if(!i)return 'review'
 const key=i.ItemID,prior=await coverage(db,i)
 if(!prior||prior.members.includes(copyId))return 'review'
 const pics=[]
 for(const side of sides){
  const photo=sharp(await checkedBytes(card,side)),meta=await photo.metadata()
  if(Math.max(meta.width,meta.height)<500)return 'review'
  pics.push(await hostedImage(await photo.jpeg({quality:95}).toBuffer()))
 }
 const plan=revision(i,prior.members,prior.available,copyId,pics)
 const price=Number(i.SellingStatus.CurrentPrice['#text']),draftId=randomUUID()
 const data={...draft.data,title:i.Title,price,description:plan.description,includeStorefront:prior.site,
  priceSource:'Active eBay listing',copySource:'Automatic exact match',
  attributes:Object.fromEntries(i.ItemSpecifics.NameValueList.map(f=>[f.Name,[f.Value].flat().join(', ')])),
  checks:{identity:true,copy:true,attributes:true,terms:true,images:true}}
 for(const field of ['Payment','Shipping','Return']){
  const key=field+'ProfileID'
  const value=i.SellerProfiles?.['Seller'+field+'Profile']?.[key]
  if(value)data[key[0].toLowerCase()+key.slice(1,-2)+'Id']=value
 }
 const last=await item(key)
 ensure(stamp(i)===stamp(last)&&exactItem(last,card.metadata))
 ensure(Date.now()<deadline)
 const verified={...plan,sourceRevision,photoHashes:card.photoHashes,itemId:key,at:Date.now()}
 await transaction(db,async tx=>{
  ensure((await sql(tx,"UPDATE capture_quantity_checks SET status='submitting',item_id=?,updated_at=? WHERE card_id=? AND status='waiting'",key,Date.now(),id)).rowsAffected===1)
  ensure(JSON.stringify(prior)===JSON.stringify(await coverage(tx,i)))
  const [source]=await rows(tx,`SELECT c.data,j.data review,coalesce(e.revision,0) revision FROM inventory_lookup_copies c
   JOIN capture_recognition_jobs j ON j.copy_id=c.copy_id AND j.status='complete'
   LEFT JOIN storefront_card_edits e ON e.card_id=? WHERE c.source_id='web-capture' AND c.copy_id=?`,id,copyId)
  const copy=JSON.parse(source.data)
  ensure(source.revision===card.revision&&copy.ownership==='owned'&&!excludedCopy(copy)&&JSON.stringify(JSON.parse(source.review))===JSON.stringify(card.capture))
  await checkVersion(tx,card,sides)
  if(prior.reserve)await sql(tx,"INSERT INTO storefront_copy_locks VALUES(?,?,'marketplace')",prior.reserve,'ebay-item:'+key)
  await sql(tx,"INSERT INTO storefront_copy_locks VALUES(?,?,'marketplace')",id,'listing:'+draftId)
  await writeDecision(tx,id,prior.site?'both':'ebay',price,0,i.Title)
  await sql(tx,"INSERT INTO marketplace_listing_drafts VALUES(?,?,'ebay',?,'publishing',1,?,?,NULL,?)",
   draftId,id,JSON.stringify(data),sourceRevision,JSON.stringify(verified),Date.now())
 })
 // The durable reservation precedes the only external mutation. Never resend
 // a revision on a timeout, including when eBay accepted it but GetItem failed.
 try{
  const response=await tradingCall('ReviseFixedPriceItem',plan.xml)
  ensure(response.ItemID===key&&confirmed(await item(key),i,plan))
  const publishedAt=new Date().toISOString()
  const receipt={itemId:key,url:'https://www.ebay.com/itm/'+key,action:'ReviseFixedPriceItem',automatic:true,
   quantity:plan.quantity,copyIds:plan.members,photoIndexes:[plan.gallery.length-1,plan.gallery.length],
   publishedAt,feeReport:listingFeeReport(response,'publication')}
  await transaction(db,async tx=>{
   await sql(tx,`INSERT INTO ebay_cloud_listings VALUES(?,?,'quantity',?,?) ON CONFLICT(item_id)
    DO UPDATE SET kind='quantity',copies=excluded.copies,verified_at=excluded.verified_at`,key,i.SKU,JSON.stringify(plan.members),publishedAt)
   ensure((await sql(tx,"UPDATE marketplace_listing_drafts SET status='published',result=?,updated_at=? WHERE id=? AND status='publishing'",JSON.stringify(receipt),Date.now(),draftId)).rowsAffected===1)
   await sql(tx,"UPDATE capture_quantity_checks SET status='combined',updated_at=? WHERE card_id=?",Date.now(),id)
  })
  return 'combined'
 }catch(error){
  await db.batch([
   {sql:"UPDATE marketplace_listing_drafts SET status='uncertain' WHERE id=? AND status='publishing'",args:[draftId]},
   {sql:"UPDATE capture_quantity_checks SET status='uncertain' WHERE card_id=? AND status='submitting'",args:[id]}
  ])
  throw error
 }
}

export async function combineCaptures(db,deadline){
 const jobs=await rows(db,`SELECT q.*,j.data FROM capture_quantity_checks q
   JOIN capture_recognition_jobs j ON j.session_id=q.session_id AND j.copy_id=q.copy_id
   WHERE q.status='waiting' AND q.next_at<=? AND j.status='complete' AND json_extract(j.data,'$.issue') IS NULL
   AND json_extract(j.data,'$.disposition') IN ('Single','Pricing research')
   ORDER BY q.next_at,q.rowid LIMIT 12`,Date.now())
 if(!jobs.length)return 0
 let listings,combined=0
 for(const job of jobs){
  if(Date.now()>=deadline)break
  let result='waiting'
  try{
   const qa=JSON.parse(job.data).photoQA?.versions
   // Wait for separate approvals on uncertain sides, even after a flag save.
   if(sides.some(side=>!qa?.[side]?.verified)){
    const {card}=await loadListing(job.card_id,'ebay')
    if(sides.some(side=>!card.photoHashes[side])){
     await sql(db,"UPDATE capture_quantity_checks SET status='photos' WHERE card_id=? AND status='waiting' AND updated_at=?",job.card_id,job.updated_at)
     continue
    }
   }
   listings??=(await activeSellerListings({fresh:true,includeSku:true})).listings
   result=await combine(db,job,listings,deadline)
   if(result==='combined')combined++
  }catch(error){
   console.error('Quantity check deferred',job.card_id,error.name)
   if(job.attempts>=2)result='review'
   await sql(db,"UPDATE capture_quantity_checks SET attempts=attempts+1 WHERE card_id=? AND status='waiting'",job.card_id)
  }finally{
   await sql(db,"UPDATE capture_quantity_checks SET status=?,next_at=?,updated_at=? WHERE card_id=? AND status='waiting'",result,Date.now()+300000,Date.now(),job.card_id)
  }
 }
 return combined
}
