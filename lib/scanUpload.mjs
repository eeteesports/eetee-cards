// The image endpoint accepts one metadata-free JPEG per request. Always draw
// the decoded pixels, even for a small file that could contain GPS or EXIF.
const limit=3_000_000
const unreadable='Could not read this photo. Choose a JPEG or export it as JPEG and try again.'

export async function prepareScan(file) {
 const signature=new Uint8Array(await file.slice(0,3).arrayBuffer())
 if(signature[0]!==0xff||signature[1]!==0xd8||signature[2]!==0xff)throw Error(unreadable)
 const url=URL.createObjectURL(file)
 const image=new Image()
 const canvas=document.createElement('canvas')
 try {
  // The browser applies camera orientation during decode. Use the displayed
  // dimensions so portrait and landscape sides are handled independently.
  image.src=url
  try{await image.decode()}catch{throw Error(unreadable)}
  const {naturalWidth:w,naturalHeight:h}=image
  const long=Math.max(w,h)
  if(!w||!h)throw Error(unreadable)
  if(long<500)throw Error('This photo is only '+long+' pixels on its long edge. Choose a larger original of at least 500 pixels.')
  for(const edge of [2400,1920,1440]) {
   const scale=Math.min(1,edge/long)
   canvas.width=Math.max(1,Math.round(w*scale))
   canvas.height=Math.max(1,Math.round(h*scale))
   const context=canvas.getContext('2d',{alpha:false})
   if(!context)throw Error('Could not prepare the photo. Try a smaller JPEG.')
   context.imageSmoothingQuality='high'
   context.drawImage(image,0,0,canvas.width,canvas.height)
   for(const quality of [.94,.88,.8]) {
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality))
    if(blob?.type==='image/jpeg' && blob.size && blob.size<=limit)
     return {blob,width:canvas.width,height:canvas.height}
   }
  }
  throw Error('Could not prepare a JPEG under 3 MB. Try a smaller export.')
 }finally{
  URL.revokeObjectURL(url)
  canvas.width=canvas.height=0
 }
}

export async function uploadScan(item,side,blob) {
 if(!blob?.size||blob.size>limit||blob.type!=='image/jpeg')throw Error('Choose a JPEG and wait for its preview.')
 let response
 try{
  response=await fetch(item[side],{method:'POST',headers:{'Content-Type':'image/jpeg'},body:blob})
 }catch{
  throw Error('Upload interrupted. Check your connection and retry this side.')
 }
 // A proxy can reject a request before it reaches the JSON endpoint.
 const result=await response.json().catch(()=>null)
 if(response.status===413)throw Error('Upload too large. Try a smaller JPEG under 3 MB.')
 if(response.status===401||response.redirected)throw Error('Sign in again and retry this upload.')
 if(!response.ok)throw Error(result?.error||'Upload failed (HTTP '+response.status+'). Retry this side.')
 if(result?.cardId!==item.id||result?.side!==side||!/^[a-f0-9]{64}$/.test(result?.scan))
  throw Error('Could not verify this upload. Refresh to check the '+side+' before retrying.')
}
