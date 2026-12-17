import sharp from 'sharp'
import {decisions,readyProducts} from '@/lib/readyDecisions.mjs'
import {getTurso,databaseFingerprint} from '@/lib/db'
import {initializeImageReviews,reviewCard} from '@/lib/imageReviewStore'
import {currentImage} from '@/lib/imageCorrections.mjs'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export async function GET(request,{params}){
 const {cardId,side}=params,card=reviewCard(cardId)
 if(!['front','back'].includes(side))return new Response(null,{status:404})
 if(!card?.[side]){
  const db=getTurso()
  const product=(await readyProducts(db,await decisions(db,cardId),cardId))[0]
  if(!product)return new Response(null,{status:404})
  const row=(await db.execute({sql:`SELECT coalesce(v.output_bytes,i.data) AS photo
   FROM inventory_lookup_images i JOIN inventory_lookup_copies c USING(source_id,copy_id)
   LEFT JOIN storefront_image_current f ON f.image_key=json_extract(c.data,'$.publicId')||':'||i.side
   LEFT JOIN storefront_image_versions v ON f.revision_id=v.id
   WHERE json_extract(c.data,'$.publicId')=? AND i.side=? AND i.hash=json_extract(c.data,'$.images.'||i.side)`,args:[cardId,side]})).rows[0]
  if(!row?.photo)return new Response(null,{status:404})
  const preview=await sharp(Buffer.from(row.photo,'base64')).rotate().resize(900,900,{fit:'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer()
  return new Response(preview,{headers:{'Content-Type':'image/webp','Cache-Control':'public, max-age=0, must-revalidate','X-Content-Type-Options':'nosniff'}})
 }
 let state='original';try{await initializeImageReviews();const image=await currentImage(getTurso(),cardId,side)
 if(image)return new Response(Buffer.from(image.output_bytes,'base64'),{headers:{'X-Eetee-Data-Source':databaseFingerprint(),'X-Eetee-Image-State':'corrected','Content-Type':'image/webp','Cache-Control':'public, max-age=0, must-revalidate',ETag:`"${image.id}"`,'X-Content-Type-Options':'nosniff'}})
 }catch(e){state='source-fallback';console.error('Image correction storage unavailable',e.code||e.name)}
 return new Response(null,{status:307,headers:{Location:new URL(card[side],request.url).href,'Cache-Control':'no-store','X-Eetee-Data-Source':databaseFingerprint(),'X-Eetee-Image-State':state}})
}
