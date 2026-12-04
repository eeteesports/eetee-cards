import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {captureWorkflow} from '@/lib/captureWorkflow'

export const dynamic = 'force-dynamic'
const headers = {'Cache-Control':'private, no-store'}
export async function GET(request) {
 if (!await getServerSession(authOptions)) return Response.json({error:'Sign in to view your workflow.'},{status:401,headers})
 try {
  return Response.json(await captureWorkflow(new URL(request.url).searchParams.get('view')||'processing'), {headers})
 } catch {
  return Response.json({error:'Could not load the capture workflow. Try refreshing.'},{status:503,headers})
 }
}
