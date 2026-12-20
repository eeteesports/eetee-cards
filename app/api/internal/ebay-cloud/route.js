import { soldUnitUSD } from '@/lib/readySales.mjs'
import { soldMembers } from '@/lib/quantityListing.mjs'
import { createHash, timingSafeEqual, verify } from 'node:crypto'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getTurso } from '@/lib/db'
import { sellerToken } from '@/lib/listingEbay'

export const dynamic = 'force-dynamic'
import {recoverJobs} from '@/lib/readyJobs.mjs'
import {processReadyBatch} from '@/lib/listingStore'
export const maxDuration = 300
const api = 'https://api.ebay.com'
const day = 86400000
const orderId = /^(\d{2}-\d{5}-\d{5}|\d+!\d+)$/
const response = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const sql = (client, statement, ...args) => client.execute({sql:statement,args})
const owns = (r) => r.card.ownership === 'owned' && !r.lock
const ready = (order, line) =>
  order.cancelStatus?.cancelState === 'NONE_REQUESTED' &&
  order.orderPaymentStatus === 'PAID' &&
  ![...(order.paymentSummary?.refunds || []), ...(line.refunds || [])].some(r => r.refundStatus !== 'FAILED')

async function ebay(path, token, options = {}) {
  const result = await fetch(api + path, {
    ...options, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
    headers: {Authorization:'Bearer '+token, ...options.headers},
  })
  if (!result.ok) throw Error('eBay returned HTTP '+result.status)
  return result.json()
}

function match(line, inventory, published) {
  if (published?.kind==='quantity') return soldMembers(line,inventory,published)
  if (line.quantity !== 1 || !/^\d+$/.test(line.legacyItemId || '')) return []
  const sku = line.sku || ''
  const item = line.legacyItemId
  if (published) {
    const members=JSON.parse(published.copies)
    const mapped=inventory.filter(r=>members.includes(r.copy_id))
    const count=published.kind==='bundle' ? Number(line.title?.match(/\b(\d+)\s+card\b/i)?.[1]) : 1
    return members.length===count && mapped.length===count && (!sku || !published.sku || sku===published.sku) &&
      mapped.every(r=>owns(r) && (!r.card.ebayListingId || r.card.ebayListingId===item))
      ? mapped : []
  }
  const byItem = inventory.filter(r => r.card.ebayListingId === item || r.receiptItem === item)
  if (/^ET-TL-/i.test(sku) || byItem.some(r => /^ET-TL-/i.test(r.card.ebaySku || ''))) return []
  const raw = sku.replace(/^(ET-|eetee-)/, '')
  const candidates = inventory.filter(r => (raw && (r.copy_id === raw || (sku.startsWith('eetee-') && r.id === raw))) || byItem.includes(r))
  return candidates.length === 1 && candidates.every(r => r.card.ownership === 'owned' &&
    (!r.lock || (r.lock === 'marketplace' && r.receiptItem === item)) &&
    (!r.card.ebayListingId || r.card.ebayListingId === item)) ? candidates : []
}

async function windowOrders(token, from, to, field) {
  const result = new Map()
  for (let offset = 0; offset < 5000; offset += 200) {
    const params = new URLSearchParams({filter:field+':['+from+'..'+to+']',limit:'200',offset:String(offset)})
    const page = await ebay('/sell/fulfillment/v1/order?'+params, token)
    if (offset === 0 && page.total === 0 && !page.next && page.orders == null) return []
    if (!Array.isArray(page.orders)) throw Error('Incomplete eBay orders response')
    for (const order of page.orders) {
      if (!orderId.test(order.orderId) || result.has(order.orderId) || !order.lineItems?.length) throw Error('Invalid eBay order page')
      result.set(order.orderId,order)
    }
    if (!page.next) {
      if (Number.isInteger(page.total) && page.total !== result.size) throw Error('eBay order count changed')
      return [...result.values()]
    }
  }
  throw Error('eBay order pagination limit')
}

async function orderPackages(order, previous, token) {
  const modified = order.lastModifiedDate || order.creationDate
  if (previous?.trackingChecked && previous.modified === modified) return [previous.packages || [],true]
  if (!order.fulfillmentHrefs?.length && !['FULFILLED','IN_PROGRESS'].includes(order.orderFulfillmentStatus)) return [[],true]
  try {
    const result = await ebay('/sell/fulfillment/v1/order/'+encodeURIComponent(order.orderId)+'/shipping_fulfillment',token)
    if (Array.isArray(result.fulfillments)) return [result.fulfillments.map(p => ({
      id:p.fulfillmentId,carrier:p.shippingCarrierCode || null,tracking:p.shipmentTrackingNumber || p.trackingNumber || null,
      shippedAt:p.shippedDate || null,
    })),true]
  } catch {}
  return [previous?.packages || [],false]
}

async function run({shadow, eventOrder}) {
  const db = getTurso()
  const start = new Date().toISOString()
  const token = await sellerToken()
  const row = (await db.execute('SELECT data FROM ebay_sales_workspace WHERE id=1')).rows[0]
  if (!row) throw Error('Sales workspace requires a verified baseline')
  const initial = JSON.parse(row.data)
  const now = Date.parse(start)
  const from = new Date(shadow ? now-89.999*day :
    Math.max(now-89.999*day,Math.min(now-3*day,Date.parse(initial.checkedAt)-600000))).toISOString()
  const remote = eventOrder
    ? [await ebay('/sell/fulfillment/v1/order/'+encodeURIComponent(eventOrder),token)]
    : await windowOrders(token,from,start,shadow?'creationdate':'lastmodifieddate')
  if (eventOrder && remote[0]?.orderId !== eventOrder) throw Error('eBay returned a different order')
  const known = new Map(initial.orders.map(o=>[o.id,o]))
  if (shadow) return {
    cloudOrders:remote.length, existingOrders:initial.orders.length,
    missingFromAdmin:remote.filter(o=>!known.has(o.orderId)).length,
    missingFromEbay:initial.orders.filter(o=>o.created>=from && !remote.some(r=>r.orderId===o.id)).length,
    writer:initial.writer || 'local', lastChecked:initial.checkedAt,
    listingMappings:Number((await db.execute('SELECT COUNT(*) AS total FROM ebay_cloud_listings')).rows[0].total),
    verifiedBundleMappings:Number((await db.execute("SELECT COUNT(*) AS total FROM ebay_cloud_listings WHERE kind='bundle'")).rows[0].total),
  }

  const changed = remote.filter(o => !known.get(o.orderId)?.trackingChecked ||
    known.get(o.orderId)?.modified !== (o.lastModifiedDate || o.creationDate))
  const packages = new Map()
  for (let offset=0; offset<Math.min(changed.length,8); offset+=4) {
    await Promise.all(changed.slice(offset,offset+4).map(async o => {
      packages.set(o.orderId,await orderPackages(o,known.get(o.orderId),token))
    }))
  }
  const tx = await db.transaction('write')
  try {
    const current = JSON.parse((await tx.execute('SELECT data FROM ebay_sales_workspace WHERE id=1')).rows[0].data)
    if (current.checkedAt > start) return {superseded:true}
    const orders = new Map(current.orders.map(o=>[o.id,o]))
    const listings = new Map((await tx.execute('SELECT item_id,sku,kind,copies FROM ebay_cloud_listings')).rows.map(r=>[r.item_id,r]))
    const locks = new Map((await tx.execute('SELECT copy_id,order_id,status FROM storefront_copy_locks')).rows.map(r=>[r.copy_id,r]))
    const hasDrafts = (await tx.execute("SELECT 1 FROM sqlite_master WHERE name='marketplace_listing_drafts'")).rows.length
    const receipts = new Map(hasDrafts ? (await tx.execute(
      "SELECT id,card_id,json_extract(result,'$.itemId') AS item FROM marketplace_listing_drafts WHERE marketplace='ebay' AND status='published'"
    )).rows.map(r=>[r.card_id,r]) : [])
    const inventory = (await tx.execute("SELECT copy_id,data FROM inventory_lookup_copies WHERE json_extract(data,'$.ownership')='owned'")).rows.map(r=>{
      const card=JSON.parse(r.data)
      const lock=locks.get(card.publicId)
      const receipt=receipts.get(card.publicId)
      return {copy_id:r.copy_id,card,id:card.publicId,lock:lock?.status,
        receiptItem:receipt && lock?.order_id==='listing:'+receipt.id ? String(receipt.item || '') :
          lock?.order_id?.startsWith('ebay-item:') ? lock.order_id.slice(10) : null}
    }).filter(r=>/^[a-f0-9]{16}$/.test(r.id))
    let allocated = 0
    for (const order of remote) {
      const prior=orders.get(order.orderId)
      const modified=order.lastModifiedDate || order.creationDate
      if (prior?.modified > modified) continue
      const [shipment,trackingChecked]=packages.get(order.orderId) || [prior?.packages || [],Boolean(prior?.trackingChecked && prior.modified===modified)]
      const lines=[]
      for (const line of order.lineItems) {
        if (!line.lineItemId) throw Error('Missing eBay line identity')
        const matches=prior?.lines.filter(previous => previous.lineId
          ? previous.lineId===line.lineItemId
          : previous.item===line.legacyItemId && order.lineItems.filter(candidate=>candidate.legacyItemId===line.legacyItemId).length===1)
        const old=matches?.length===1 ? matches[0] : null
        let status=old?.status || 'unmatched'
        let copyCount=old?.copyCount || 0
        if (!old || ['unmatched','needs copy match','payment exception'].includes(status)) {
          if (ready(order,line)) {
            const candidates=match(line,inventory,listings.get(line.legacyItemId))
            if (candidates.length) {
              await tx.batch(candidates.map(candidate=>({
                sql:`INSERT INTO storefront_copy_locks(copy_id,order_id,status) VALUES(?,?,?)
                  ON CONFLICT(copy_id) DO UPDATE SET order_id=excluded.order_id,status=excluded.status
                  WHERE storefront_copy_locks.status='marketplace'`,
                args:[candidate.id,'ebay:'+order.orderId+':'+line.lineItemId,'sold'],
              })))
              for (const candidate of candidates) candidate.lock='sold'
            }
            copyCount=candidates.length
            allocated+=copyCount
            status=copyCount ? 'sold' : 'unmatched'
          } else {
            status=order.orderPaymentStatus==='FULLY_REFUNDED'?'fully refunded':'payment exception'
          }
        }
        lines.push({soldUnitUSD:soldUnitUSD(order,line),lineId:line.lineItemId,title:line.title,item:line.legacyItemId,quantity:line.quantity,status,copyCount,
          inventoryPending:old?.inventoryPending || 0})
      }
      const total=order.pricingSummary?.total
      orders.set(order.orderId,{id:order.orderId,created:order.creationDate,modified,payment:order.orderPaymentStatus,
        fulfillment:order.orderFulfillmentStatus,cancellation:order.cancelStatus?.cancelState,
        total:total?.value==null?null:Number(total.value),currency:total?.currency,packages:shipment,trackingChecked,lines})
    }
    const data={...current,writer:'cloud',checkedAt:eventOrder?current.checkedAt:start, orders:[...orders.values()]}
    await sql(tx,'UPDATE ebay_sales_workspace SET checked_at=?, data=? WHERE id=1',data.checkedAt,JSON.stringify(data))
    await tx.commit()
    return {ordersChecked:remote.length,allocated}
  } finally { tx.close() }
}

function authorized(request) {
  const secret=process.env.CRON_SECRET
  const given=Buffer.from(request.headers.get('authorization') || '')
  const expected=Buffer.from('Bearer '+(secret || ''))
  return secret && given.length===expected.length && timingSafeEqual(given,expected)
}

export async function GET(request) {
  const params=new URL(request.url).searchParams
  const challenge=params.get('challenge_code')
  const endpoint=process.env.EBAY_CLOUD_ENDPOINT
  const proof=process.env.EBAY_CLOUD_VERIFICATION_TOKEN
  if (challenge) return endpoint && proof && challenge.length<=256
    ? response({challengeResponse:createHash('sha256').update(challenge+proof+endpoint).digest('hex')})
    : response({error:'Challenge unavailable'},503)
  const shadow=params.get('mode')==='shadow'
  if (!authorized(request) && !(shadow && await getServerSession(authOptions))) return response({error:'Unauthorized'},401)
  if (!shadow && process.env.EBAY_CLOUD_WRITER!=='enabled') return response({error:'Cloud writer is disabled'},503)
  try {
    const result=await run({shadow})
    if (!shadow) {
      console.info('eBay cloud reconciliation completed',result)
      if(await recoverJobs(getTurso()))await processReadyBatch(null,{limit:12,until:Date.now()+140000})
    }
    return response(result)
  }
  catch(error) { console.error('ebay-cloud reconciliation:',error.message); return response({error:'Cloud reconciliation failed'},503) }
}

export async function POST(request) {
  if (process.env.EBAY_CLOUD_WRITER!=='enabled' || !process.env.EBAY_CLOUD_VERIFICATION_TOKEN) return response({error:'Cloud writer is disabled'},503)
  const encoded=request.headers.get('x-ebay-signature') || ''
  if (!encoded || encoded.length>4096) return response({error:'Invalid signature'},412)
  if (Number(request.headers.get('content-length'))>65536) return response({error:'Notification too large'},413)
  const body=Buffer.from(await request.arrayBuffer())
  if (body.length>65536) return response({error:'Notification too large'},413)
  try {
    const {kid,signature}=JSON.parse(Buffer.from(encoded,'base64').toString('utf8'))
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(kid || '') || !/^[a-zA-Z0-9+/]+={0,2}$/.test(signature || '')) return response({error:'Invalid signature'},412)
    const token=await fetch(api+'/identity/v1/oauth2/token',{
      method:'POST',signal:AbortSignal.timeout(8000),
      headers:{Authorization:'Basic '+Buffer.from(process.env.EBAY_APP_ID+':'+process.env.EBAY_CERT_ID).toString('base64'),
        'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({grant_type:'client_credentials',scope:api+'/oauth/api_scope'}),
    })
    if (!token.ok) throw Error('eBay signing-key authentication failed')
    const key=await ebay('/commerce/notification/v1/public_key/'+encodeURIComponent(kid),(await token.json()).access_token)
    const digest={SHA1:'sha1',SHA256:'sha256','SHA-1':'sha1','SHA-256':'sha256'}[String(key.digest).toUpperCase()]
    const publicKey=key.key?.includes('-----BEGIN') ? key.key : {key:Buffer.from(key.key || '','base64'),format:'der',type:'spki'}
    if (key.algorithm!=='ECDSA' || !digest || !verify(digest,body,publicKey,Buffer.from(signature,'base64'))) return response({error:'Invalid signature'},412)
    const payload=JSON.parse(body.toString('utf8'))
    const id=payload.notification?.data?.order?.orderId
    if (payload.metadata?.topic==='ORDER_CONFIRMATION' && orderId.test(id || '')) await run({shadow:false,eventOrder:id})
    return new Response(null,{status:204})
  } catch(error) { console.error('ebay-cloud webhook:',error.message); return response({error:'Notification will retry'},503) }
}
