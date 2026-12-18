import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {sameReviewOrigin} from '@/lib/imageReviewInput.mjs'
import {editableCard,editorImageBytes} from '@/lib/cardEditorStore'
import {getTurso} from '@/lib/db'
import {listingScans,withListingScans,listingImageBytes} from '@/lib/readyScans.mjs'
import {digest,version,savePhoto} from '@/lib/queuePhotos.mjs'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
async function photo(request,{params}){
 const error=(message,status)=>Response.json({error:message},{headers,status})
 if(!await getServerSession(authOptions))return error('Sign in first.',401)
 const side=new URL(request.url).searchParams.get('side')
 if(!['front','back'].includes(side))return error('Choose a side.',400)
 try{
  let body
  if(request.method==='PATCH'){
   if(!sameReviewOrigin(request))return error('Refresh before saving.',403)
   const raw=await request.text()
   if(raw.length>3000)return error('Invalid settings.',400)
   body=JSON.parse(raw)
   if(!body)return error('Invalid settings.',400)
  }
  const db=getTurso(),card=withListingScans(await editableCard(params.cardId),await listingScans(db,params.cardId))
  const bytes=await listingImageBytes(card,side,editorImageBytes)
  if(body)return Response.json(await savePhoto(db,card,side,bytes,body),{headers})
  return new Response(bytes,{headers:{...headers,'Content-Type':bytes[0]===255?'image/jpeg':bytes[0]===137?'image/png':'image/webp',
   'X-Photo-Version':version(card.images[side]),'X-Photo-Hash':digest(bytes)}})
 }catch(e){return error(e.status?e.message:'Could not confirm this photo. Reopen it and check again.',e.status||503)}
}
export {photo as GET,photo as PATCH}
