import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {ownerDashboard} from '@/lib/ownerDashboard'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store'}
export async function GET(){
 if(!await getServerSession(authOptions))return Response.json({error:'Sign in to view your dashboard.'},{status:401,headers})
 try{return Response.json(await ownerDashboard(),{headers})}
 catch{return Response.json({error:'Could not load the dashboard. Try refreshing.'},{status:503,headers})}
}
