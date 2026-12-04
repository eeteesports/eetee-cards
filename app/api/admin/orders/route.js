import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {sellerOrders} from '@/lib/activeOrders'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store'}
export async function GET(){
 if(!await getServerSession(authOptions))return Response.json({error:'Sign in to view seller orders.'},{status:401,headers})
 try{
  const data=await sellerOrders()
  const orderRows=rows=>rows.map(({country,state,...order})=>order)
  return Response.json({
   loadedAt:data.loadedAt,toShip:orderRows(data.toShip),recent:orderRows(data.recent),range:data.range,cancellationRequests:data.cancellationRequests
  },{headers})
 }
 catch{return Response.json({error:'eBay order data is unavailable. Open Seller Hub to check orders and labels.'},{status:503,headers})}
}
