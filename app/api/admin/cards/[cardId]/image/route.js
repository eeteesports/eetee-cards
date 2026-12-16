import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {editableCard,editorImageBytes} from '@/lib/cardEditorStore'
import {getTurso} from '@/lib/db'
import {listingScans,withListingScans,listingImageBytes,saveListingScan} from '@/lib/readyScans.mjs'
import {sameReviewOrigin} from '@/lib/imageReviewInput.mjs'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
export async function GET(request,{params}){
 if(!await getServerSession(authOptions))return new Response(null,{status:401})
 try{
  const card=await editableCard(params.cardId),query=new URL(request.url).searchParams,side=query.get('side')
  if(!['front','back'].includes(side))return new Response(null,{status:400})
  const source=query.has('scan')?withListingScans(card,await listingScans(getTurso(),card.id)):card
  const bytes=await listingImageBytes(source,side,editorImageBytes)
  return new Response(bytes,{headers:{...headers,'Content-Type':bytes[0]===255?'image/jpeg':bytes[0]===137?'image/png':'image/webp'}})
 }catch(e){return new Response(null,{status:e.status||503})}
}

export async function POST(request,{params}){
 const error=(message,status)=>Response.json({error:message},{headers,status})
 if(!await getServerSession(authOptions))return error('Sign in to attach a scan.',401)
 if(!sameReviewOrigin(request))return error('Refresh before saving.',403)
 if(request.headers.get('content-type')!=='image/jpeg'||Number(request.headers.get('content-length'))>3000000)
  return error('Choose a JPEG up to 3 MB.',400)
 try {
  const card=await editableCard(params.cardId),side=new URL(request.url).searchParams.get('side')
  const result=await saveListingScan(getTurso(),card,side,Buffer.from(await request.arrayBuffer()),editorImageBytes)
  return Response.json(result,{headers})
 }catch(e){return error(e.status?e.message:'Could not attach this scan. Check the file and retry.',e.status||503)}
}
