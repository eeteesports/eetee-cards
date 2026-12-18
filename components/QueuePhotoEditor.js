'use client'
import {useEffect,useRef,useState} from 'react'
import {DEFAULT_IMAGE_SETTINGS as defaults,adjustImagePixels} from '../lib/cardEditorInput.mjs'
import styles from './QueuePhotoEditor.module.css'

function draw(canvas,image,s){
 const left=Math.floor(s.left*image.width),top=Math.floor(s.top*image.height)
 const w=Math.ceil(s.right*image.width)-left,h=Math.ceil(s.bottom*image.height)-top
 const rad=s.rotation*Math.PI/180,a=Math.abs(Math.cos(rad)),b=Math.abs(Math.sin(rad))
 canvas.width=Math.round(w*a+h*b)
 canvas.height=Math.round(w*b+h*a)
 const ctx=canvas.getContext('2d',{willReadFrequently:true})
 ctx.fillStyle='#030c0c'
 ctx.fillRect(0,0,canvas.width,canvas.height)
 ctx.translate(canvas.width/2,canvas.height/2)
 ctx.rotate(rad)
 ctx.drawImage(image,left,top,w,h,-w/2,-h/2,w,h)
 if(['brightness','contrast','saturation','gamma'].some(k=>s[k]!==1)){
  const photo=ctx.getImageData(0,0,canvas.width,canvas.height)
  adjustImagePixels(photo.data,4,s)
  ctx.putImageData(photo,0,0)
 }
}
function Slider({label,value,min,max,step=1,suffix='%',change}){
 return <label>{label}<output>{+value.toFixed(2)}{suffix}</output>
  <input aria-label={label} type="range" value={value} min={min} max={max} step={step} onChange={e=>change(+e.target.value)}/>
 </label>
}
export default function QueuePhotoEditor({cardId,label,side:initial,sides=['front','back'],onSaved,onClose}){
 const dialog=useRef(),canvas=useRef()
 const [side,setSide]=useState(initial),[zoom,setZoom]=useState(false)
 const [s,set]=useState(defaults),[photo,setPhoto]=useState(null)
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const url='/api/admin/cards/'+encodeURIComponent(cardId)+'/photo?side='+side
 const dirty=Object.keys(defaults).some(k=>defaults[k]!==s[k])
 const patch=change=>set({...s,...change})
 const angle=s.rotation-90*Math.round(s.rotation/90)
 const rotate=n=>patch({rotation:+(((s.rotation+n+540)%360)-180).toFixed(1)})
 useEffect(()=>{dialog.current.showModal();const d=dialog.current;return ()=>d.close()},[])
 useEffect(()=>{
  let objectURL
  const controller=new AbortController()
  async function load(){
   const r=await fetch(url,{cache:'no-store',signal:controller.signal})
   if(!r.ok)throw Error((await r.json()).error)
   const blob=await r.blob()
   if(controller.signal.aborted)return
   const image=new Image()
   objectURL=URL.createObjectURL(blob)
   image.src=objectURL
   await image.decode()
   if(!controller.signal.aborted)setPhoto({image,version:r.headers.get('X-Photo-Version'),hash:r.headers.get('X-Photo-Hash')})
  }
  load().catch(e=>{if(!controller.signal.aborted)setError(e.message||'Could not load this side.')})
  return ()=>{controller.abort();if(objectURL)URL.revokeObjectURL(objectURL)}
 },[url])
 useEffect(()=>{
  if(!photo)return
  const frame=requestAnimationFrame(()=>draw(canvas.current,photo.image,s))
  return ()=>cancelAnimationFrame(frame)
 },[photo,s])
 function leave(next){
  if(busy||next===side||dirty&&!window.confirm('Discard unsaved photo changes?'))return
  if(!next)return onClose()
  setPhoto(null);set(defaults);setSide(next);setZoom(false);setError('')
 }
 async function save(){
  if(!photo||busy)return
  setBusy(true);setError('')
  try{
   const r=await fetch(url,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    version:photo.version,hash:photo.hash,settings:s,approve:true
   })})
   const data=await r.json()
   if(!r.ok||!data.approved||data.side!==side)throw Error(data.error||'Could not confirm approval.')
   set(defaults);onSaved?.()
   onClose()
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <dialog ref={dialog} className={styles.editor} aria-label={'Edit photos for '+label} onCancel={e=>{e.preventDefault();leave()}}>
  <header><strong>{label}</strong>{sides.map(k=><button type="button" aria-pressed={side===k} key={k} disabled={busy} onClick={()=>leave(k)}>{k}</button>)}
   <button type="button" onClick={()=>setZoom(!zoom)}>{zoom?'Fit':'Zoom'}</button>
   <button type="button" disabled={busy} onClick={()=>leave()}>Close</button></header>
  <div className={styles.body}>
   <div className={styles.stage} data-zoom={zoom}>
    {!photo&&!error&&<span>Loading {side}…</span>}
    <canvas hidden={!photo} ref={canvas} aria-label={side+' preview'} onClick={()=>setZoom(!zoom)}/>
   </div>
   <fieldset disabled={!photo||busy}>
    <div><button type="button" onClick={()=>rotate(-90)}>↶ 90°</button> <button type="button" onClick={()=>rotate(90)}>↷ 90°</button></div>
    <Slider label="Straighten" min={-6} max={6} step={.1} suffix="°" value={angle} change={n=>rotate(n-angle)}/>
    <strong>Crop · before rotation</strong>
    <div className={styles.crop}>{['left','right','top','bottom'].map(k=>{
     const far=k==='right'||k==='bottom'
     return <Slider key={k} label={k} min={0} max={45} step={.1} value={(far?1-s[k]:s[k])*100} change={v=>patch({[k]:(far?100-v:v)/100})}/>
    })}</div>
    {['brightness','contrast','saturation','gamma'].map(k=><Slider key={k} label={k} min={k==='saturation'?0:50} max={k==='gamma'?200:150} value={s[k]*100} change={v=>patch({[k]:v/100})}/>)}
   </fieldset>
  </div>
  {error&&<p role="alert">{error}</p>}
  <footer><small>Keep every edge visible and the printed text upright.</small>
   <button type="button" disabled={busy||!dirty} onClick={()=>set(defaults)}>Reset</button>
   <button type="button" disabled={!photo||busy} onClick={save}>{busy?'Saving…':'Save & approve '+side}</button>
  </footer>
 </dialog>
}
