'use client'
import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {localGet,localPut,localDelete} from '@/lib/captureLocal.mjs'
import {CHUNK_BYTES,MAX_IMAGE_BYTES} from '@/lib/captureProtocol.mjs'
import useVoiceNotes from './useVoiceNotes'
import hintOptions from './captureHintOptions.json'
import styles from './capture.module.css'
const uuid=()=>crypto.randomUUID()
async function api(action,data){const r=await fetch('/api/admin/capture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data}),signal:AbortSignal.timeout(60000)});let b;try{b=await r.json()}catch{throw Error('Upload interrupted. Retry when connected.')}if(!r.ok)throw Error(r.status===401?'Your login expired. Sign in again, then return here to resume.':b.error||'Upload failed.');return b}
function base64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)}
const EMPTY_HINTS = {release: '', customSet: '', sport: '', team: '', notes: ''}
const OTHER_SET = '__other__'
const MAX_HINT_LENGTH = 2000
const SPORTS = Object.keys(hintOptions.teams)
const ALL_TEAMS = [...new Set(Object.values(hintOptions.teams).flat())].sort()

const SIDES = ['front', 'back']
// Coordinates measured in portrait on the iPad using the remote tap test.
const VN11_POSITIONS = [[18.3, 28.1], [47.7, 38.2]]
const VN11_STORAGE_KEY = 'eetee.capture.vn11Positions'

function Vn11Calibration({onSave, onCancel}) {
 const points = useRef([])
 const dialog = useRef(null)
 const [count,setCount] = useState(0)
 useEffect(() => {dialog.current?.focus({preventScroll:true})}, [])

 function recordTap(event) {
  if (event.target !== event.currentTarget || event.button !== 0 || points.current.length === 2) return
  const {left,top,width,height} = event.currentTarget.getBoundingClientRect()
  if (!width || !height) return
  const x = event.clientX - left
  const y = event.clientY - top
  const previous = points.current[0]
  // A pointer event and click from the same press must count once.
  if (previous && Math.hypot(x - previous[0] * width / 100, y - previous[1] * height / 100) < 18) return
  points.current.push([x / width * 100, y / height * 100])
  setCount(points.current.length)
 }

 return <div ref={dialog} tabIndex={-1} className={styles.vn11Calibration} role="dialog" aria-modal="true" aria-label="Calibrate VN11 remote"
  onPointerDown={recordTap} onClick={recordTap} onKeyDown={event => {if (event.key === 'Escape') onCancel()}}>
  <div className={styles.vn11CalibrationPrompt}>
   <h2>Calibrate VN11 remote</h2>
   <p role="status">{count === 2 ? 'Both tap positions received.' :
    count === 1 ? 'First tap received. Press the middle OK button again.' :
     'Press the middle OK button twice while holding the iPad in portrait.'}</p>
   <button type="button" onClick={onCancel}>Cancel</button>
   {count === 2 && <button type="button" onClick={() => onSave(points.current)}>Save tap positions</button>}
  </div>
  {points.current.map(([x,y],index)=><span key={index} className={styles.vn11Marker} aria-hidden="true"
   style={{left:x+'%',top:y+'%'}}/>)}
 </div>
}

function Photo({asset, label}) {
 const [preview, setPreview] = useState(null)
 const id = asset?.id
 const received = asset?.received
 useEffect(() => {
  if (!id) return
  let active = true, url
  const useReceived = () => {
   if (active && received) setPreview({id, src:'/api/admin/capture/image?id='+id})
  }
  localGet('asset:'+id).then(local => {
   if (!active) return
   if (!local?.blob) return useReceived()
   url = URL.createObjectURL(local.blob)
   setPreview({id, src:url})
  }).catch(useReceived)
  return () => {
   active = false
   if (url) URL.revokeObjectURL(url)
  }
 }, [id, received])
 const src = id && preview?.id === id ? preview.src : null
 return <div className={styles.photo}>
  {src ? <img src={src} alt={label}/> : <span>{asset ? 'Preview' : 'Not captured'}</span>}
  {asset && <small>{received ? 'Received ✓' : 'Saved on iPad'}</small>}
 </div>
}

function CapturePair({card, number, activeSide, canRetake, onRetake}) {
 return <div className={styles.pair}>
  {SIDES.map(side => <div key={side} className={styles.sideSlot} data-active={activeSide === side}>
   <div className={styles.sideLabel}>{side}{activeSide === side && <small>Next</small>}</div>
   <Photo key={card?.[side]?.id || side} asset={card?.[side]} label={`Card ${number} ${side}`}/>
   {onRetake && card?.[side] && <button disabled={!canRetake} onClick={() => onRetake(card.id, side)}>Retake {side}</button>}
  </div>)}
 </div>
}

export default function CaptureDesk(){
 const [session,setSession]=useState(null),[loaded,setLoaded]=useState(false),[name,setName]=useState(''),[hints,setHints]=useState(EMPTY_HINTS),[error,setError]=useState(''),[progress,setProgress]=useState(''),[camera,setCamera]=useState(false),[resolution,setResolution]=useState(''),[busy,setBusy]=useState(false),[target,setTarget]=useState(null)
 const current=useRef(null),video=useRef(null),stream=useRef(null),uploading=useRef(false),mutating=useRef(false)
 const [reviewOpen,setReviewOpen]=useState(false)
 const [vn11Enabled,setVn11Enabled]=useState(false)
 const [vn11Positions,setVn11Positions]=useState(VN11_POSITIONS)
 const [calibratingVn11,setCalibratingVn11]=useState(false)
 const picker=useRef(null), shutter=useRef(null), remotePrompt=useRef(null)
 const configuringRemote=useRef(false), lastRemotePress=useRef(-Infinity), cameraRequest=useRef(null)
 const [remoteKey,setRemoteKey]=useState(''),[learning,setLearning]=useState(false)
 useEffect(() => {
  try { setRemoteKey(localStorage.getItem('eetee.capture.remoteKey') || '') } catch {}
  try {
   const positions = JSON.parse(localStorage.getItem(VN11_STORAGE_KEY) || 'null')
   if (Array.isArray(positions) && positions.length === 2 && positions.every(pair =>
    Array.isArray(pair) && pair.length === 2 && pair.every(value => Number.isFinite(value) && value >= 0 && value <= 100))) {
    setVn11Positions(positions)
   }
  } catch {}
 }, [])
 useEffect(() => {
  if (learning) remotePrompt.current?.focus({preventScroll:true})
 }, [learning])
 function clearLearning() {
  configuringRemote.current=false
  setLearning(false)
 }
 const voice=useVoiceNotes(session?.id,setError)
 async function save(s){await localPut('active',s);current.current=s;setSession(s)}

 const stop=()=>{setCalibratingVn11(false);cameraRequest.current=null;stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;clearLearning();setCamera(false)}
 useEffect(()=>{localGet('active').then(s=>{current.current=s||null;setSession(s||null);setLoaded(true)}).catch(()=>{setError('Local photo storage is unavailable. Use a regular Safari tab and allow website storage.');setLoaded(false)});return()=>{cameraRequest.current=null;stream.current?.getTracks().forEach(t=>t.stop())}},[])
 useEffect(()=>{if(loaded&&session&&!session.finished)upload();const resume=()=>{if(!document.hidden)upload()};window.addEventListener('online',resume);document.addEventListener('visibilitychange',resume);const timer=setInterval(resume,15000);return()=>{window.removeEventListener('online',resume);document.removeEventListener('visibilitychange',resume);clearInterval(timer)}},[loaded,session?.id])
 useEffect(()=>{const warn=e=>{if(current.current&&!current.current.finished){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[])
 const selectedSet = hintOptions.releases[hints.release]
 const effectiveSport = selectedSet?.sport || hints.sport
 const teamOptions = hintOptions.teams[effectiveSport] || ALL_TEAMS

 function changeHintScope(release, sport) {
  const setSport = hintOptions.releases[release]?.sport
  const teams = hintOptions.teams[setSport || sport] || ALL_TEAMS
  setHints(previous => ({
   ...previous,
   release,
   sport: setSport && sport !== setSport ? '' : sport,
   team: teams.includes(previous.team) ? previous.team : '',
  }))
 }

 function newSession() {
  const release = hints.release === OTHER_SET ? hints.customSet.trim() : hints.release
  if (hints.release === OTHER_SET && !release) throw Error('Enter the set name or clear the Set selection.')
  const details = [
   release && 'Release: ' + release,
   selectedSet?.season && 'Season: ' + selectedSet.season,
   effectiveSport && 'Sport: ' + effectiveSport,
   hints.team && 'Team: ' + hints.team,
   hints.notes.trim(),
  ].filter(Boolean).join('\n')
  if (details.length > MAX_HINT_LENGTH) throw Error('Shorten the notes so the session hints fit within 2,000 characters.')
  return {id:uuid(), name:name.trim() || new Date().toLocaleString(), hints:details, cards:[], finished:false}
 }

 async function start(){if(mutating.current)return;mutating.current=true;setBusy(true);setError('');try{await save(newSession());navigator.storage?.persist?.().catch(()=>{});await upload()}catch(e){setError(e.message)}finally{mutating.current=false;setBusy(false)}}
 async function importPhotos(event) {
  const files = Array.from(event.target.files)
  event.target.value = ''
  const existing = current.current
  if (!files.length || mutating.current || existing?.finished || existing?.finishPending || existing?.cards.length) return
  if (files.length % 2 || files.length > 400) {
   setError('Select a front and back for each card, up to 200 cards per batch.')
   return
  }
  // Native Camera numbers its photos sequentially. Other filenames retain picker order.
  if (files.every(file => /^IMG_\d+\./i.test(file.name))) {
   files.sort((a,b) => a.name.localeCompare(b.name, undefined, {numeric:true}))
  }
  mutating.current = true
  setBusy(true)
  setError('')
  const staged = [], cards = []
  try {
   const batch = existing || newSession()
   for (const [index,file] of files.entries()) {
    setProgress(`Preparing photo ${index + 1} of ${files.length}`)
    const url = URL.createObjectURL(file)
    const image = new Image()
    try {
     image.src = url
     await image.decode().catch(() => { throw Error('Cannot read '+file.name+'. Choose a JPEG copy in Photos.') })
     let blob = file
     if (!['image/jpeg','image/png'].includes(file.type) || file.size > MAX_IMAGE_BYTES) {
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      canvas.getContext('2d').drawImage(image,0,0)
      try { blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',0.9)) }
      finally { canvas.width = canvas.height = 0 }
     }
     if (!blob || blob.size < 100 || blob.size > MAX_IMAGE_BYTES) throw Error(file.name+' exceeds the photo size limit.')
     const digest = await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
     const sha256 = Array.from(new Uint8Array(digest),byte => byte.toString(16).padStart(2,'0')).join('')
     const id = uuid()
     await localPut('asset:'+id,{blob,sha256})
     staged.push(id)
     if (index % 2 === 0) cards.push({id:uuid()})
     cards.at(-1)[index % 2 ? 'back' : 'front'] = {id,sha256,bytes:blob.size,mime:blob.type,width:image.naturalWidth,height:image.naturalHeight,received:false,capturedAt:file.lastModified}
    } finally { URL.revokeObjectURL(url) }
   }
   await save({...batch,cards})
  } catch (error) {
   await Promise.allSettled(staged.map(id => localDelete('asset:'+id)))
   setError(error.message)
   setProgress('')
   return
  } finally { mutating.current = false; setBusy(false) }
  upload()
 }
 async function openCamera() {
  const id = current.current?.id
  const viewfinder = video.current
  if (cameraRequest.current || !id || !viewfinder || current.current.finishPending) return
  const request = {}
  cameraRequest.current = request
  setError('')
  try {
   if (!navigator.mediaDevices?.getUserMedia) throw Error('Camera requires Safari on a secure HTTPS page.')
   const nextStream = await navigator.mediaDevices.getUserMedia({audio:false, video:{facingMode:{ideal:'environment'}, width:{ideal:4096}, height:{ideal:3072}}})
   if (cameraRequest.current !== request || video.current !== viewfinder || current.current?.id !== id || current.current.finishPending) {
    nextStream.getTracks().forEach(track => track.stop())
    return
   }
   stream.current = nextStream
   viewfinder.srcObject = nextStream
   await viewfinder.play()
   if (cameraRequest.current !== request) return
   setCamera(true)
   const {width,height} = nextStream.getVideoTracks()[0].getSettings()
   setResolution(width && height ? `${width} × ${height}` : '')
  } catch (e) {
   if (cameraRequest.current === request) {
    stop()
    setError(e.name === 'NotAllowedError' ? 'Allow camera access in Safari, then tap Open camera again.' : e.message)
   }
  } finally {
   if (cameraRequest.current === request) cameraRequest.current = null
  }
 }
 function nextTarget(s) {
  if (target) return target
  const last = s?.cards.at(-1)
  return last && !last.back ? {cardId:last.id,side:'back'} : {cardId:null,side:'front'}
 }
 function retake(cardId, side) {
  setTarget({cardId,side})
  if (!camera) openCamera()
  else shutter.current?.focus({preventScroll:true})
 }
 async function capture() {
  const s = current.current
  if (mutating.current || !camera || !stream.current || !s || s.finished || s.finishPending) return
  const t = nextTarget(s)
  if (!t.cardId && s.cards.length >= 200) return
  mutating.current = true
  setBusy(true)
  setError('')
  let stagedId
  try {
   const capturedAt = Date.now(), v = video.current
   const width = v.videoWidth, height = v.videoHeight
   if (width < 300 || height < 300 || v.readyState < 2) throw Error('Camera is still starting. Try again.')
   const canvas = document.createElement('canvas')
   canvas.width = width
   canvas.height = height
   let blob
   try {
    canvas.getContext('2d').drawImage(v,0,0)
    blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.96))
   } finally {
    canvas.width = canvas.height = 0
   }
   if (!blob || blob.size > MAX_IMAGE_BYTES) throw Error('Photo could not be saved. Try again.')
   const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())), b => b.toString(16).padStart(2,'0')).join('')
   const id = uuid()
   await localPut('asset:'+id,{blob,sha256:hash})
   stagedId = id
   const cards = s.cards.map(card => ({...card}))
   let card = cards.find(card => card.id === t.cardId)
   if (!card) {
    card = {id:uuid()}
    cards.push(card)
   }
   card[t.side] = {capturedAt,id,sha256:hash,bytes:blob.size,mime:'image/jpeg',received:false,width,height}
   await save({...s,cards})
   setTarget(null)
   upload()
  } catch (e) {
   if (stagedId) await localDelete('asset:'+stagedId).catch(()=>{})
   setError('Photo not added: '+e.message)
  } finally {
   mutating.current = false
   setBusy(false)
  }
 }
 useEffect(() => {
  if (!camera || session?.finished || session?.finishPending) return
  function onRemoteKey(event) {
   const key = event.key
   if (document.hidden || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
   if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return
   if (configuringRemote.current && key === 'Escape') {
    event.preventDefault()
    clearLearning()
    shutter.current?.focus({preventScroll:true})
    return
   }
   if (calibratingVn11) return
   const isCaptureKey = key === 'Enter' || key === ' ' || (!!remoteKey && key === remoteKey)
   if (configuringRemote.current) {
    if (!key || /^(Tab|Escape|Shift|Control|Meta|Alt|CapsLock|Dead|Unidentified)$/.test(key)) return
    if (event.target instanceof Element && event.target.closest('button, a, summary')) return
    event.preventDefault()
    if (event.repeat) return
    try { localStorage.setItem('eetee.capture.remoteKey',key) } catch {}
    setRemoteKey(key)
    clearLearning()
    lastRemotePress.current = performance.now()
    shutter.current?.focus({preventScroll:true})
    return
   }
   if (!isCaptureKey) return
   if ((key === 'Enter' || key === ' ') && event.target !== shutter.current && event.target instanceof Element && event.target.closest('button, a, summary, [role="button"]')) return
   event.preventDefault()
   if (event.repeat || performance.now() - lastRemotePress.current < 250) return
   lastRemotePress.current = performance.now()
   capture()
  }
  window.addEventListener('keydown',onRemoteKey,true)
  return () => window.removeEventListener('keydown',onRemoteKey,true)
 })
 async function upload(){if(uploading.current||!current.current||current.current.finished)return;uploading.current=true
  try{const s=current.current;await api('create',{id:s.id,name:s.name,hints:s.hints})
   while(true){const s=current.current;if(!s||s.finished)break;let a;for(const c of s.cards){a=[c.front,c.back].find(x=>x&&!x.received);if(a)break}if(!a)break
    setProgress('Uploading photo… Keep this screen open.');const local=await localGet('asset:'+a.id);if(!local?.blob)throw Error('A pending photo is missing from this iPad. Retake that side.');const data=new Uint8Array(await local.blob.arrayBuffer()),state=await api('start',{...a,sessionId:s.id});if(!state.verified) {
     const count = Math.ceil(data.length / CHUNK_BYTES)
     const pending = Array.from({length:count}, (_,i)=>i).filter(i=>!state.parts.includes(i))
     for (let offset=0; offset<pending.length; offset+=4) {
      const parts = pending.slice(offset,offset+4)
      const results = await Promise.allSettled(parts.map(part=>api('chunk',{
       id:a.id, part, data:base64(data.subarray(part*CHUNK_BYTES,(part+1)*CHUNK_BYTES))
      })))
      const failed = results.find(result=>result.status==='rejected')
      if (failed) throw failed.reason
      const received = state.parts.length + offset + parts.length
      setProgress(`Uploading photo · ${Math.round(received/count*100)}%`)
     }
    }
    const receipt=await api('verify',{id:a.id});if(!receipt.received||receipt.sha256!==a.sha256||receipt.bytes!==a.bytes)throw Error('Receipt did not match this photo. Local original retained.')
    // Re-read inside the mutation lock: a capture/retake may have arrived during upload.
    while(mutating.current)await new Promise(r=>setTimeout(r,25));mutating.current=true
    try{const latest=current.current;await save({...latest,cards:latest.cards.map(c=>({...c,...Object.fromEntries(['front','back'].filter(side=>c[side]?.id===a.id).map(side=>[side,{...c[side],received:true}]))}))})}finally{mutating.current=false}
   }setProgress('All captured images received.')
  }catch(e){setProgress('Upload paused · local photos retained');setError(e.message)}finally{uploading.current=false}
 }
 async function finish(imagesOnly=false){if(mutating.current)return;if(uploading.current){setError('Image uploads are still finishing. Try Finish session again once they are received.');return}mutating.current=true;setBusy(true);setError('');try{const s=current.current;if(!s.cards.length||s.cards.some(c=>!c.front?.received||!c.back?.received))throw Error('Capture both sides and wait for every image to be received.');await save({...s,finishPending:true})
   setProgress('Closing the microphone recording…')
   if(imagesOnly) await voice.stop().catch(()=>{})
   else await voice.stop()
   stop()
   const recorded=imagesOnly?[]:(await localGet('voice:'+s.id)||[])
   if(recorded.some(c=>c.failed))throw Error('Recording storage failed on this iPad. Saved photos and audio were retained.')
   const clips=recorded.filter(c=>c.parts)
   const uploads=[]
   for(const [index,clip] of clips.entries()){
    if(!/^audio\/(mp4|webm|ogg)/.test(clip.mime||'')){
     const first=await localGet(clip.id+':0');clip.mime=first?.type||''
    }
    if(clip.uploadVersion===2){
     setProgress(`Preparing recording ${index+1} of ${clips.length}…`)
     const blobs=[]
     for(let part=0;part<clip.parts;part++){
      const blob=await localGet(clip.id+':'+part)
      if(!blob)throw Error('Missing local audio chunk.')
      blobs.push(blob)
     }
     const recording=new Blob(blobs,{type:clip.mime})
     const count=Math.ceil(recording.size/CHUNK_BYTES)
     for(let start=0;start<count;start+=4){
      const parts=Array.from({length:Math.min(4,count-start)},(_,index)=>start+index)
      const results=await Promise.allSettled(parts.map(async part=>{
       const bytes=new Uint8Array(await recording.slice(part*CHUNK_BYTES,(part+1)*CHUNK_BYTES).arrayBuffer())
       return api('voice',{id:s.id,clip:clip.id,part,offset:0,data:base64(bytes)})
      }))
      const failed=results.find(result=>result.status==='rejected')
      if(failed)throw failed.reason
      setProgress(`Uploading recording ${index+1} of ${clips.length} · ${start+parts.length}/${count} parts`)
     }
     uploads.push({id:clip.id,start:clip.start,mime:clip.mime,parts:count})
     continue
    }
    uploads.push(clip)
    for(let part=0;part<clip.parts;part++){
     setProgress(`Uploading recording ${index+1} of ${clips.length} · ${part+1}/${clip.parts} parts`)
     const blob=await localGet(clip.id+':'+part)
     if(!blob)throw Error('Missing local audio chunk.')
     const bytes=new Uint8Array(await blob.arrayBuffer())
     for(let offset=0;offset<bytes.length;offset+=CHUNK_BYTES){
      await api('voice',{id:s.id,clip:clip.id,part,offset,data:base64(bytes.subarray(offset,offset+CHUNK_BYTES))})
     }
    }
   }
   setProgress('Confirming the batch receipt…')
   const r=await api('finish',{id:s.id,clips:uploads,cards:s.cards.map(c=>({id:c.id,front:c.front.id,back:c.back.id,frontAt:c.front.capturedAt,backAt:c.back.capturedAt}))});await save({...s,finished:true,receipt:r});stop();setProgress(imagesOnly?'Photos received. The recording is still saved on this iPad.':'All images received · ready for intake.');for(const clip of clips)for(let part=0;part<clip.parts;part++)await localDelete(clip.id+':'+part);if(!imagesOnly)await localDelete('voice:'+s.id);for(const c of s.cards)for(const side of ['front','back'])await localDelete('asset:'+c[side].id)}catch(e){setProgress('Batch completion paused. Saved photos are retained.');setError('Try Finish session again, or finish with photos only to keep the batch moving. '+e.message)}finally{mutating.current=false;setBusy(false)}}
 const cards = session?.cards || []
 const photos = cards.flatMap(c => [c.front,c.back]).filter(Boolean)
 const received = photos.filter(a => a.received).length
 const pairedCount = cards.filter(c => c.front && c.back).length
 const complete = pairedCount > 0 && pairedCount === cards.length && received === photos.length
 const next = nextTarget(session)
 const activeIndex = next.cardId ? cards.findIndex(c => c.id === next.cardId) : cards.length
 const activeCard = cards[activeIndex]
 const recentIndex = cards.findLastIndex(c => c.front && c.back && c.id !== activeCard?.id)
 const atLimit = !next.cardId && cards.length >= 200
 const captureInstruction = session?.finishPending ? 'Confirming batch receipt' : atLimit ? 'Batch limit reached' :
  target ? `Retake the ${next.side}` : next.side === 'back' ? 'Front saved. Flip to the back.' : 'Capture the front'
 const readyToRetake = !busy && !session?.finishPending
 const remoteKeyLabel = remoteKey === ' ' ? 'Space' : remoteKey
 const canCapture = camera && !busy && !session?.finishPending && !atLimit
 function captureFromVn11() {
  const now = performance.now()
  if (!canCapture || calibratingVn11 || now - lastRemotePress.current < 350) return
  lastRemotePress.current = now
  capture()
 }

 const batchSummary = <div className={styles.summary}><div><small>SESSION</small><h2>{session?.name}</h2></div><strong>{pairedCount} complete {pairedCount === 1 ? 'card' : 'cards'} <span> / </span> {received} of {photos.length} images received</strong><span className={styles.badge}>{session?.finished?'Ready for intake':session?.finishPending?'Confirming receipt':'Capturing'}</span></div>

 return <section className={styles.desk}><header className={styles.heading}><div><h1>Capture</h1><p>Start a batch with your scanner, camera, or existing photos.</p></div><div className={styles.headingLinks} id="recent-batches"><a href="/admin/processing">View batch processing</a></div></header>
 {!loaded?<p>Opening saved captures…</p>:!session?<div className={styles.start}><h2>Start a capture session</h2><label>Session title <small>optional</small>
  <input value={name} maxLength={120} onChange={e=>setName(e.target.value)} placeholder="Uses the date and time if blank"/>
 </label>
 <fieldset className={styles.hintFields} disabled={busy}>
  <legend>Session hints <small>optional</small></legend>
  <label>Set
   <select value={hints.release} onChange={e=>changeHintScope(e.target.value,hints.sport)}>
    <option value="">No set selected</option>
    {Object.keys(hintOptions.releases).map(release=><option key={release}>{release}</option>)}
    <option value={OTHER_SET}>Not listed / Other</option>
   </select>
  </label>
  {hints.release === OTHER_SET && <label>Set name
   <input value={hints.customSet} maxLength={160} onChange={e=>setHints({...hints,customSet:e.target.value})}/>
  </label>}
  <div className={styles.hintGroup}>
   <label>Sport
    <select value={hints.sport} onChange={e=>changeHintScope(hints.release,e.target.value)}>
     <option value="">{selectedSet?.sport ? selectedSet.sport + ' (from set)' : 'No sport selected'}</option>
     {(selectedSet?.sport ? [selectedSet.sport] : SPORTS).map(sport=><option key={sport}>{sport}</option>)}
    </select>
   </label>
   <label>Team
    <select value={hints.team} onChange={e=>setHints({...hints,team:e.target.value})}>
     <option value="">No team selected</option>
     {teamOptions.map(team=><option key={team}>{team}</option>)}
    </select>
   </label>
  </div>
  <label>Notes
   <textarea value={hints.notes} maxLength={MAX_HINT_LENGTH} onChange={e=>setHints({...hints,notes:e.target.value})} placeholder="Any other details about this batch"/>
  </label>
 </fieldset>
 <div className={styles.captureMethods}><button className={styles.primary} disabled={busy} onClick={start}>Live camera</button>
 <input ref={picker} type="file" accept="image/*" multiple hidden onChange={importPhotos}/>
 <button disabled={busy} onClick={()=>picker.current.click()}>Select existing photos</button><a href="/admin/scan">fi-7160 scanner <small>via eetee Scan on Mac</small></a></div>
 <p>Choose both sides of each card. Numbered Camera photos are paired by filename. For other photos, select in front/back order.</p>
 {busy && <p role="status">{progress}</p>}</div>:<>
 {session.finished && batchSummary}
 {session.finished?<div className={styles.success}><h2>Safely received ✓</h2><p>{cards.length} cards · {photos.length} images. Your session is ready for intake. Identification and valuation have not run yet.</p><a href="/admin/processing">View batch processing</a> <button className={styles.primary} onClick={async()=>{await localDelete('active');current.current=null;setSession(null);setReviewOpen(false);setProgress('');setName('');setHints(EMPTY_HINTS)}}>Capture another session</button></div>:<div className={styles.captureGrid}>
  <div className={styles.cameraPanel}>
   <div className={styles.viewfinder} style={{maxWidth:'72svh',marginInline:'auto'}}>
    <video ref={video} playsInline muted autoPlay/>
    <div className={styles.guide} aria-hidden="true"/>
    {!camera && <div className={styles.cameraPrompt}>
     <p>Use even lighting and leave space around every edge.</p>
     <button disabled={busy || session.finishPending} onClick={openCamera} className={styles.primary}>Open camera</button>
    </div>}
   </div>
   <div className={styles.cameraActions}>
    <div role="status"><strong>{captureInstruction}</strong><small>{resolution || 'Rear camera'} · Full frame preserved</small></div>
    <button ref={shutter} className={styles.shutter} disabled={!camera || busy || session.finishPending || atLimit} onClick={() => {clearLearning();capture()}}>Take {next.side} photo</button>
    {target && <button disabled={busy} onClick={() => setTarget(null)}>Cancel retake</button>}
   </div>

   {camera && !session.finishPending && <div className={styles.cameraTools}>
    <button type="button" className={styles.vn11PortraitOnly} aria-pressed={vn11Enabled} onClick={() => {
     clearLearning()
     setVn11Enabled(!vn11Enabled)
     if (!vn11Enabled) window.scrollTo(0,0)
    }}>{vn11Enabled ? 'Turn off VN11 remote' : 'Use VN11 remote'}</button>
    {vn11Enabled && <button type="button" className={styles.vn11PortraitOnly} disabled={busy}
     onClick={() => setCalibratingVn11(true)}>Calibrate VN11 remote</button>}
   </div>}
   {vn11Enabled && camera && !session.finishPending && createPortal(
    calibratingVn11 ? <Vn11Calibration onCancel={() => setCalibratingVn11(false)} onSave={positions => {
     setVn11Positions(positions)
     try { localStorage.setItem(VN11_STORAGE_KEY,JSON.stringify(positions)) } catch {}
     setCalibratingVn11(false)
    }}/> : vn11Positions.map(([left,top],index) => (
     <button key={index} type="button" className={styles.vn11Target} aria-label={`VN11 shutter target ${index + 1}`}
      disabled={!canCapture} onClick={captureFromVn11}
      onPointerDown={event => {if (event.button === 0) captureFromVn11()}}
      style={{left:left+'%',top:top+'%'}}>
      <span aria-hidden="true">●</span>
     </button>
    )), document.body
   )}
   {!session.finishPending && <div className={styles.captureTray}>
    {!atLimit && <section className={styles.activePair}>
     <h3>Card {activeIndex + 1}{target ? ' · Retake' : ''}</h3>
     <CapturePair card={activeCard} number={activeIndex + 1} activeSide={next.side} canRetake={readyToRetake} onRetake={retake}/>
    </section>}
    {recentIndex >= 0 && <section className={styles.recentPair} key={cards[recentIndex].id}>
     <h3>Card {recentIndex + 1} · Pair saved ✓</h3>
     <CapturePair card={cards[recentIndex]} number={recentIndex + 1} canRetake={readyToRetake} onRetake={retake}/>
    </section>}
   </div>}
   {camera && !session.finishPending && <div className={styles.cameraTools}>
    {learning ? <>
     <p ref={remotePrompt} tabIndex={-1} role="status">Press the remote once. If Safari sees it, the button will be saved. If it only changes the iPad volume, use a keyboard-mode remote.</p>
     <button onClick={() => {clearLearning();shutter.current?.focus({preventScroll:true})}}>Cancel remote setup</button>
    </> : <>
     <button disabled={busy} onClick={() => {configuringRemote.current=true;setLearning(true)}}>{remoteKey ? 'Change remote button' : 'Set up Bluetooth remote'}</button>
     <small role="status">{remoteKey ? `Remote ready · ${remoteKeyLabel}` : 'Space or Enter also takes a photo.'}</small>
    </>}
    <button disabled={voice.pending || busy} aria-pressed={voice.recording} onClick={voice.recording ? voice.stop : voice.start}>{voice.recording ? 'Recording · stop mic' : 'Record voice hints'}</button>
    <button disabled={voice.pending || busy} onClick={async () => {try {await voice.stop()}catch(e){setError(e.message)}finally{stop()}}}>Pause camera</button>
   </div>}
  </div>
  <aside className={styles.instructions}>
   <h2>Finish batch</h2>
   <p className={styles.notice}>Keep this screen open until uploads finish. Pending photos are stored on this iPad.</p>
   <button onClick={() => {setError('');upload()}}>Retry pending uploads</button>
   <button className={styles.primary} disabled={!complete || busy || voice.pending} onClick={() => finish()}>Finish session</button>
   {session.finishPending&&<button disabled={!complete||busy||voice.pending} onClick={()=>finish(true)}>Finish with photos only</button>}
  </aside>
 </div>}
 {!session.finished && <div style={{marginTop:16}}>{batchSummary}
 {!session.finished && !session.finishPending && !cards.length && <>
  <input ref={picker} type="file" accept="image/*" multiple hidden onChange={importPhotos}/>
  <button className={styles.primary} disabled={busy} onClick={()=>picker.current.click()}>Select photos to upload</button>
 </>}
 </div>}
 <div role="status" aria-live="polite" className={styles.status}>{progress}</div>
 {cards.length > 0 && <details className={styles.gallery} open={reviewOpen} onToggle={e => setReviewOpen(e.currentTarget.open)}>
  <summary>Review captured cards ({cards.length})</summary>
  <div className={styles.cards}>{reviewOpen && cards.map((card,index) => <article key={card.id}>
   <h3>Card {index + 1}</h3>
   <CapturePair card={card} number={index + 1} canRetake={readyToRetake} onRetake={session.finished ? null : (id,side) => {
    retake(id,side)
    video.current?.scrollIntoView({block:'start'})
   }}/>
  </article>)}</div>
 </details>}</>}
 {error&&<div role="alert" className={styles.error}>{error}</div>}
 </section>
}
