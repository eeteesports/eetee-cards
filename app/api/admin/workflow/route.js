import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {ownerTranscript} from '@/lib/captureSpeech.mjs'
import {privateFiles} from '@/lib/captureArchive.mjs'
import {getTurso} from '@/lib/db'
import {sameReviewOrigin} from '@/lib/imageReviewInput.mjs'
import {resolveCorrection} from '@/lib/correctionReview.mjs'
import {saveFlag} from '@/lib/flagReview.mjs'
import {captureWorkflow} from '@/lib/captureWorkflow'

export const dynamic = 'force-dynamic'
const headers = {'Cache-Control':'private, no-store'}
export async function GET(request) {
 if (!await getServerSession(authOptions)) return Response.json({error:'Sign in to view your workflow.'},{status:401,headers})
 try {
  const speech=new URL(request.url).searchParams.get('speech')
  if(speech)return Response.json(await ownerTranscript(privateFiles(),speech),{headers})
  const view=new URL(request.url).searchParams.get('view')||'processing'
  if(!['processing','flagged','batch-flags','counts'].includes(view)) return Response.json({error:'Unknown view.'},{status:400,headers})
  return Response.json(await captureWorkflow(view), {headers})
 } catch {
  return Response.json({error:'Could not load the capture workflow. Try refreshing.'},{status:503,headers})
 }
}

export async function PATCH(request) {
 if (!await getServerSession(authOptions)) return Response.json({error:'Sign in to review cards.'},{status:401,headers})
 if (!sameReviewOrigin(request)) return Response.json({error:'Refresh before saving.'},{status:403,headers})
 try {
  const raw=await request.text()
  if(Buffer.byteLength(raw)>12000) return Response.json({error:'Review is too large.'},{status:413,headers})
  let body
  try {body=JSON.parse(raw)} catch {return Response.json({error:'Invalid review.'},{status:400,headers})}
  const save=body?.action ? resolveCorrection : saveFlag
  return Response.json(await save(getTurso(),body),{headers})
 } catch(e) {
  const status=[400,409].includes(e.status)?e.status:503
  if(status===503) console.error('Could not save capture flag',e.code||e.name)
  return Response.json({error:status===503?'Could not confirm the save. Refresh before retrying.':e.message},{status,headers})
 }
}
