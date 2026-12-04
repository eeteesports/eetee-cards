import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {activeSellerListings} from '@/lib/listingEbay'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const headers = {'Cache-Control':'private, no-store'}
export async function GET() {
 if (!await getServerSession(authOptions)) return Response.json({error:'Sign in to view active listings.'},{status:401,headers})
 try {
  return Response.json(await activeSellerListings(), {headers})
 } catch {
  return Response.json({error:'Could not load active listings from eBay. Try refreshing or open Seller Hub.'},{status:503,headers})
 }
}
