import {waitUntil} from '@vercel/functions'
import {processFinishedCapture} from '@/lib/finishedCapture.mjs'
import {activeSingle} from '@/lib/combineCaptures'
import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {getTurso} from '@/lib/db'
import {captureIntake} from '@/lib/captureIntake.mjs'
import {captureReviews} from '@/lib/captureReviewStore.mjs'
import {captureStore} from '@/lib/captureStore.mjs'
import {sameReviewOrigin} from '@/lib/imageReviewInput.mjs'
export const dynamic='force-dynamic'
export const maxDuration=800
const headers={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}
let store
const getStore=()=>store ||= captureStore(getTurso())
export async function GET(){
 if(!await getServerSession(authOptions))return Response.json({error:'Owner login required.'},{status:401,headers})
 try{
  const db=getTurso()
  const [sessions,receipts,reviews]=await Promise.all([getStore().list(),captureIntake(db).list(),captureReviews(db)])
  return Response.json({sessions:sessions.map(session=>{
   const intake=receipts.filter(row=>row.session_id===session.id)
   const matches=[...reviews.values()].filter(review=>review.sessionId===session.id)
   return {...session,intake,hasReview:matches.length>0,pricingResearch:matches.filter(review=>review.disposition==='Pricing research').length}
  })},{headers})
 }catch{return Response.json({error:'Capture inbox is temporarily unavailable.'},{status:503,headers})}
}
export async function POST(request){
 const started=Date.now()
 if(!await getServerSession(authOptions))return Response.json({error:'Owner login required.'},{status:401,headers})
 if(!sameReviewOrigin(request))return Response.json({error:'Refresh before uploading.'},{status:403,headers})
 try{const text=await request.text();if(text.length>280000)return Response.json({error:'Upload chunk too large.'},{status:413,headers});const body=JSON.parse(text)
  if(!['create','start','chunk','voice','verify','finish'].includes(body.action))return Response.json({error:'Unknown capture action.'},{status:400,headers})
  const result=await getStore()[body.action](body)
  if(body.action==='finish' && result.status==='ready'){
   waitUntil(processFinishedCapture(getTurso(),getStore(),body.id,activeSingle,started)
    .then(stats=>console.info('Finished capture',stats))
    .catch(error=>console.error('Capture saved for nightly recovery',error.name)))
  }
  return Response.json(result,{headers})
 }catch(e){return Response.json({error:e.status?e.message:'Could not save capture. Your local copy is retained; retry the upload.'},{status:e.status||503,headers})}
}
