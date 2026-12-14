// WebKit can supply the MIME type on the first event or only on the recorder.
// Serialize data events and finish only once the last IndexedDB write completes.
export function attachRecording(recorder,stream,clip,save,report,closed){
 let writes=Promise.resolve(),settle,ended=false
 const done=new Promise(resolve=>{settle=resolve})
 const release=()=>stream.getTracks().forEach(track=>track.stop())
 const write=async data=>{
  try{
   if(data){
    clip.mime=data.type||recorder.mimeType||clip.mime
    await save(clip,data)
    clip.parts++
   }else await save(clip,null)
  }catch{
   clip.failed=true
   report('Could not save part of the recording. Saved photos are retained.')
   await save(clip,null).catch(()=>{})
  }
 }
 recorder.ondataavailable=({data})=>{
  if(data.size)writes=writes.then(()=>write(data))
 }
 recorder.onerror=()=>{
  clip.failed=true
  writes=writes.then(()=>write(null))
  report('Microphone interrupted. Saved photos and audio are retained.')
 }
 recorder.onstop=async()=>{
  if(ended)return
  ended=true
  release()
  await writes
  closed()
  settle()
 }
 return async function stop(deadline=12000){
  let timer
  try{
   if(recorder.state!=='inactive')recorder.stop()
   await Promise.race([done,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('The microphone did not finish saving. Your photos are safe. Retry or finish with photos only.')),deadline)
   })])
  }catch(error){
   release()
   clip.failed=true
   await Promise.race([write(null),new Promise(r=>setTimeout(r,1200))])
   closed()
   throw error
  }finally{clearTimeout(timer)}
 }
}
