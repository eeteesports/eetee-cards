import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {ebayQueue} from '@/lib/ebayQueue'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}
export async function GET(){if(!await getServerSession(authOptions))return Response.json({error:'Owner login required.'},{status:401,headers});try{return Response.json(await ebayQueue(),{headers})}catch(error){console.error("eBay queue failed",error.message);return Response.json({error:'Could not load the eBay queue. Saved drafts are retained.'},{status:503,headers})}}

import {getTurso} from '@/lib/db'
import {sameReviewOrigin} from '@/lib/imageReviewInput.mjs'
import {enqueue,returnToReady} from '@/lib/readyJobs.mjs'
import {processReadyBatch} from '@/lib/listingStore'
export const maxDuration=300
export async function POST(request){
 const reply=(data,status=200)=>Response.json(data,{status,headers})
 if(!await getServerSession(authOptions))return reply({error:'Owner login required.'},401)
 if(!sameReviewOrigin(request))return reply({error:'Refresh Ready before submitting.'},403)
 try{
  const raw=await request.text()
  if(Buffer.byteLength(raw)>600000)return reply({error:'Select a smaller group.'},413)
  const body=JSON.parse(raw)
  if(body.action==='release')return reply(await returnToReady(getTurso(),body))
  if(body.action==='enqueue')return reply(await enqueue(getTurso(),body),202)
  if(body.action==='run'&&typeof body.batch==='string'&&/^[a-f0-9-]{36}$/.test(body.batch))
   return reply(await processReadyBatch(body.batch))
  return reply({error:'Unknown Ready action.'},400)
 }catch(e){return reply({error:e.status?e.message:'Refresh Ready to check the saved publication status.'},e.status||503)}
}
