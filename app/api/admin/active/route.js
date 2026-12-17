import {decisions,readyProducts,mergeActive} from '@/lib/readyDecisions.mjs'
import {getTurso} from '@/lib/db'
import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {activeSellerListings} from '@/lib/listingEbay'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const headers = {'Cache-Control':'private, no-store'}
export async function GET() {
 if (!await getServerSession(authOptions)) return Response.json({error:'Sign in to view active listings.'},{status:401,headers})
 try {
  const db=getTurso()
  const [seller,products]=await Promise.all([
   activeSellerListings({includeScheduled:true,fresh:true}).catch(()=>null),
   decisions(db).then(choices=>readyProducts(db,choices)),
  ])
  return Response.json(mergeActive(seller||{listings:[],loadedAt:Date.now(),ebayUnavailable:true},products), {headers})
 } catch {
  return Response.json({error:'Could not load Active. Try refreshing.'},{status:503,headers})
 }
}
