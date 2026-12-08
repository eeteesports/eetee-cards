import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { sellerToken } from '@/lib/listingEbay'
import { subscribeToPaidOrders } from './notification.mjs'

export const dynamic='force-dynamic'
const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'"}
const page=(body,status=200)=>new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>eBay notifications</title><main><h1>eBay notifications</h1>'+body+'<p><a href="/admin/sales">Back to Sales</a></p></main></html>',{status,headers})

export async function GET(){
 if(!await getServerSession(authOptions))return page('<p>Owner login required.</p>',401)
 return page('<p>Send paid-order events from eBay to the eetee.cards cloud.</p><form method="post"><button>Enable paid-order notifications</button></form>')
}

export async function POST(request){
 if(!await getServerSession(authOptions))return page('<p>Owner login required.</p>',401)
 if(request.headers.get('origin')!=='https://eetee.cards')return page('<p>Open this page from eetee.cards to continue.</p>',403)
 try{
   await subscribeToPaidOrders(await sellerToken())
   return page('<p>Paid-order notifications are enabled.</p>')
 } catch(error){
   console.error('eBay cloud notification setup:',error.message)
   if([401,403].includes(error.status))return page('<p>The seller authorization needs permission for paid-order notifications.</p><p><a href="/api/ebay/connect?sales=1">Reconnect eBay</a></p>',503)
   return page('<p>eBay could not enable notifications. Scheduled reconciliation continues.</p>',503)
 }
}
