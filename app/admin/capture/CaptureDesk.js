'use client'
import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {localGet,localPut,localDelete} from '@/lib/captureLocal.mjs'
import {drainUploads,commitUpload} from './background.mjs'
import {backup,readBackup} from './backup.mjs'
import {updateDraft,restoreDraft} from './draftStore.mjs'
import {paired, nextPhoto, applyReceipt, sendPhoto, confirmBatch} from './transfer.mjs'
import {MAX_IMAGE_BYTES} from '@/lib/captureProtocol.mjs'
import useVoiceNotes from './useVoiceNotes'
import hintOptions from './captureHintOptions.json'
import styles from './capture.module.css'
const uuid=()=>crypto.randomUUID()
async function api(action,data) {
 const controller=new AbortController()
 const timer=setTimeout(()=>controller.abort(),60000)
 try {
  const r=await fetch('/api/admin/capture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data}),signal:controller.signal})
  if(r.status===401)throw Error('Sign in again and reopen Capture on this device.')
  if(r.status===503)throw Error('The cloud hasn’t confirmed receipt. Keep Capture open to retry, or download a backup.')
  const body=await r.json().catch(()=>{throw Error('Upload interrupted. Reconnect to resume.')})
  if(!r.ok)throw Error(body.error||'Upload failed.')
  return body
 }finally{clearTimeout(timer)}
}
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
 const [drafts,setDrafts]=useState([]),[syncError,setSyncError]=useState('')
 const [recent,setRecent]=useState([]),[uploads,setUploads]=useState({})
 const queueBusy=useRef(false),retryQueue=useRef(new Map()),mounted=useRef(false)
 const exporting=useRef(false),[exportStatus,setExportStatus]=useState('')
 const switching=useRef(false), finishing=useRef(false), retryAt=useRef(0), failures=useRef(0)
 const [reviewOpen,setReviewOpen]=useState(false)
 const [vn11Enabled,setVn11Enabled]=useState(false)
 const [vn11Positions,setVn11Positions]=useState(VN11_POSITIONS)
 const [calibratingVn11,setCalibratingVn11]=useState(false)
 const restorePicker=useRef(null)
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
 async function save(s){
  const {session:next}=await updateDraft(current.current,s)
  current.current=next
  setSession(next)
 }
 function showBatch(result){
  current.current=result.session
  setDrafts(result.drafts);setSession(result.session)
  setTarget(null);setExportStatus('');setReviewOpen(false);setProgress('');setError('');setSyncError('')
  setName('');setHints(EMPTY_HINTS);retryAt.current=0;failures.current=0
 }
 async function switchBatch(resumeId=null){
  if(exporting.current||mutating.current||switching.current||finishing.current||voice.pending)return
  switching.current=true
  setBusy(true)
  try{
   await voice.stop()
   stop()
   while(mutating.current)await new Promise(resolve=>setTimeout(resolve,25))
   showBatch(await updateDraft(current.current,null,resumeId))
  }catch(e){setError(e.message)}
  finally{switching.current=false;setBusy(false)}
 }
 async function runQueue(){
  if(queueBusy.current||!mounted.current||document.hidden)return
  queueBusy.current=true
  try{
   await drainUploads({
    api,get:localGet,commit:commitUpload,retry:retryQueue.current,
    canRun:id=>mounted.current&&!document.hidden&&!switching.current&&(!id||uploading.current!==id),
    update:state=>{setDrafts(state.drafts);if(state.recent)setRecent(state.recent)},
    progress:(id,value)=>setUploads(previous=>({...previous,[id]:value}))
   })
  }catch(e){setError('Saved batches could not resume. '+e.message)}
  finally{queueBusy.current=false}
 }
 const pending=drafts.filter(d=>d.submitRequested)
 useEffect(()=>{
  if(!loaded)return
  mounted.current=true
  localGet('captureReceipts').then(rows=>setRecent(rows||[])).catch(()=>{})
  const resume=()=>{retryQueue.current.clear();runQueue()}
  const timer=setInterval(runQueue,8000)
  document.addEventListener('visibilitychange',resume)
  window.addEventListener('online',resume)
  return()=>{mounted.current=false;clearInterval(timer);window.removeEventListener('online',resume);document.removeEventListener('visibilitychange',resume)}
 },[loaded])
 useEffect(()=>{if(loaded&&pending.length)runQueue()},[loaded,pending.length,session?.id])
 const stop=()=>{setCalibratingVn11(false);cameraRequest.current=null;stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;clearLearning();setCamera(false)}
 useEffect(()=>{Promise.all([localGet('active'),localGet('paused')]).then(([s,paused])=>{setDrafts(paused||[]);current.current=s||null;setSession(s||null);setLoaded(true)}).catch(()=>{setError('Local photo storage is unavailable. Use a regular Safari tab and allow website storage.');setLoaded(false)});return()=>{cameraRequest.current=null;stream.current?.getTracks().forEach(t=>t.stop())}},[])
 useEffect(()=>{if(loaded&&session&&!session.finished)upload();const resume=event=>{if(!document.hidden)upload(!!event)};window.addEventListener('online',resume);document.addEventListener('visibilitychange',resume);const timer=setInterval(resume,15000);return()=>{window.removeEventListener('online',resume);document.removeEventListener('visibilitychange',resume);clearInterval(timer)}},[loaded,session?.id])
 useEffect(()=>{const warn=e=>{if(pending.length||(current.current&&!current.current.finished)){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[pending.length])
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

 async function start(){if(mutating.current)return;mutating.current=true;setBusy(true);setError('');try{await save(newSession());navigator.storage?.persist?.().catch(()=>{});}catch(e){setError(e.message)}finally{mutating.current=false;setBusy(false)}}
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
  if (exporting.current || finishing.current || switching.current || mutating.current || !camera || !stream.current || !s || s.finished || s.finishPending) return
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
 async function upload(force=false){
  const initial=current.current
  if(exporting.current||finishing.current||switching.current||uploading.current||!initial||initial.finished||!initial.cards.length)return
  if(!force&&retryAt.current>Date.now())return
  if(!nextPhoto(initial.cards)&&!initial.submitRequested)return
  uploading.current=initial.id
  const same=()=>current.current?.id===initial.id
  const io={api,get:localGet,progress:p=>{if(same()&&!exporting.current&&!finishing.current)setProgress(p)}}
  try{
   setSyncError('')
   await api('create',{id:initial.id,name:initial.name,hints:initial.hints})
   while(!switching.current){
    const s=current.current
    if(!s||s.id!==initial.id||s.finished)return
    const a=nextPhoto(s.cards)
    if(!a){
     if(finishing.current||exporting.current)return
     if(!s.submitRequested){setProgress('All captured photos received.');return}
     finishing.current=true
     setBusy(true)
     try {
      const receipt=await confirmBatch(s,io)
      await save({...s,receipt,finished:true,finishPending:false,submitRequested:false})
      setProgress(s.imagesOnly?'Photos received. Recording retained on this device.':'All photos and any recorded hints received.')
      // Do not clear local media on a lost response, an incomplete receipt,
      // or a photos-only retry. A later cleanup error cannot unfinish a batch.
      for(const c of s.cards)for(const side of SIDES)await localDelete('asset:'+c[side].id).catch(()=>{})
      if(!s.imagesOnly && receipt.voiceVerified){
       for(const clip of await localGet('voice:'+s.id).catch(()=>[])||[])for(let i=0;i<clip.parts;i++)await localDelete(clip.id+':'+i).catch(()=>{})
       await localDelete('voice:'+s.id).catch(()=>{})
      }
     }finally{finishing.current=false;setBusy(false)}
     return
    }
    setProgress('Uploading photos…')
    const receipt=await sendPhoto(s.id,a,io)
    while(mutating.current)await new Promise(r=>setTimeout(r,25))
    mutating.current=true
    try{if(!same()||switching.current)return;await save(applyReceipt(current.current,receipt))}
    finally{mutating.current=false}
    failures.current=0;retryAt.current=0
   }
  }catch(e){
   if(!same())return
   retryAt.current=Date.now()+Math.min(60000,5000*2**Math.min(4,failures.current++))
   setProgress('Upload paused · saved on this device')
   setSyncError(e.message)
  }finally{uploading.current=false;runQueue();if(!same()&&current.current?.cards.length)upload()}
 }
 async function restoreBackup(event){
  const file=event.target.files?.[0]
  event.target.value=''
  if(!file||mutating.current||switching.current||current.current)return
  mutating.current=true;setBusy(true);setError('')
  try{
   const draft=await readBackup(file,setProgress)
   const restored=await restoreDraft(draft)
   current.current=restored;setSession(restored)
   setProgress('Restored from backup. Review the pairs before finishing.')
  }catch(e){setError(e.message)}
  finally{mutating.current=false;setBusy(false)}
 }
 async function saveBackup(){
  if(exporting.current||finishing.current||switching.current||mutating.current||voice.pending)return
  exporting.current=true;setBusy(true);setExportStatus('Preparing backup…')
  try{
   await voice.stop()
   const s=current.current
   const blob=await backup(s,localGet,setExportStatus)
   const link=document.createElement('a')
   link.href=URL.createObjectURL(blob)
   link.download='eetee-'+s.id+'.zip'
   document.body.appendChild(link)
   link.click();link.remove()
   setTimeout(()=>URL.revokeObjectURL(link.href),120000)
   setExportStatus('Check Chrome → Downloads or Files → Downloads for the ZIP. Keep it until receipt is confirmed.')
  }catch(e){setExportStatus('Backup could not finish. '+e.message)}
  finally{exporting.current=false;setBusy(false)}
 }
 async function finish(imagesOnly=false){
  if(exporting.current||finishing.current||switching.current||voice.pending||current.current?.finished)return
  if(!paired(current.current.cards))return
  finishing.current=true
  setBusy(true);setError('');setSyncError('')
  try{
   while(mutating.current)await new Promise(r=>setTimeout(r,25))
   mutating.current=true
   try{
    if(!paired(current.current.cards))throw Error('Save both sides of each card first.')
    setProgress('Saving the last voice hint…')
    if(imagesOnly)await voice.stop().catch(()=>{})
    else await voice.stop()
    stop()
    const submission={finishPending:true,submitRequested:true,imagesOnly}
    retryQueue.current.delete(current.current.id)
    showBatch(await updateDraft(current.current,null,null,submission))
   }finally{mutating.current=false}
  }catch(e){setProgress('Saved on this device');setError(e.message);return}
  finally{finishing.current=false;setBusy(false)}
  runQueue()
 }
 const cards = session?.cards || []
 const photos = cards.flatMap(c => [c.front,c.back]).filter(Boolean)
 const received = photos.filter(a => a.received).length
 const pairedCount = cards.filter(c => c.front && c.back).length
 const complete = paired(cards)
 const next = nextTarget(session)
 const activeIndex = next.cardId ? cards.findIndex(c => c.id === next.cardId) : cards.length
 const activeCard = cards[activeIndex]
 const recentIndex = cards.findLastIndex(c => c.front && c.back && c.id !== activeCard?.id)
 const atLimit = !next.cardId && cards.length >= 200
 const captureInstruction = session?.finishPending ? 'Saved on this device' : atLimit ? 'Batch limit reached' :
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

 const batchSummary = <div className={styles.summary}><div><small>SESSION</small><h2>{session?.name}</h2></div><strong>{pairedCount} complete {pairedCount === 1 ? 'card' : 'cards'} <span> / </span> {received} of {photos.length} images received</strong><span className={styles.badge}>{session?.finished?'Ready for intake':session?.finishPending?'Waiting for upload':'Capturing'}</span></div>

 return <section className={styles.desk}><header className={styles.heading}><div><h1>Capture</h1><p>Start a batch with your scanner, camera, or existing photos.</p></div><div className={styles.headingLinks} id="recent-batches"><a href="/admin/processing">View batch processing</a></div></header>
 {pending.length>0&&<section className={styles.uploadQueue} aria-label="Background uploads">
  <strong>{pending.length} {pending.length===1?'batch':'batches'} waiting for cloud receipt</strong>
  <p>Keep Capture open. You can photograph another batch while these upload.</p>
  {pending.map(d=>{
   const n=d.cards.reduce((total,c)=>total+Number(!!c.front.received)+Number(!!c.back.received),0)
   return <div key={d.id}>
    <span>{d.name} · {n}/{d.cards.length*2} photos received</span>
    <progress value={n} max={d.cards.length*2} aria-label={d.name+' photos received'}/>
    <small>{uploads[d.id]||'Queued on this device'}</small>
    {!session&&<button disabled={busy} onClick={()=>switchBatch(d.id)}>Open batch</button>}
   </div>
  })}
 </section>}
 {!session&&recent.length>0&&<details className={styles.receipts}><summary>Safely received ✓ {recent[0].name} · {recent[0].images} photos{recent[0].voice?' + voice hints':''}</summary>
  {recent.map(r=><p key={r.id}>{r.name} · {r.images} photos{r.voice?' + voice hints':r.imagesOnly?' · audio kept on device':''} · {new Date(r.at).toLocaleString()}</p>)}
  <a href="/admin/processing">View processing</a></details>}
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
 <input ref={restorePicker} type="file" accept=".zip,application/zip" hidden onChange={restoreBackup}/>
 <button disabled={busy} onClick={()=>restorePicker.current.click()}>Restore eetee backup</button>
 {drafts.some(d=>!d.submitRequested) && <><h3>Paused on this device</h3>{drafts.filter(d=>!d.submitRequested).map(d=><button key={d.id} disabled={busy} onClick={()=>switchBatch(d.id)}>Resume {d.name} · {d.cards.length} cards</button>)}</>}
 {busy && <p role="status">{progress}</p>}</div>:<>
 {session.finished && batchSummary}
 {session.finished?<div className={styles.success}><h2>Safely received ✓</h2><p>{cards.length} cards · {photos.length} images. {session.receipt?.queued?'Verified in private storage'+(session.receipt.voiceVerified?' with voice hints':'')+'. Processing will start automatically. You can close Capture.':'Your session is ready for intake.'}</p><a href="/admin/processing">View batch processing</a> <button className={styles.primary} disabled={busy} onClick={()=>switchBatch()}>Capture another session</button></div>:<div className={styles.captureGrid}>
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
    <button disabled={voice.pending || busy} aria-pressed={voice.recording} onClick={voice.recording ? ()=>voice.stop().catch(e=>setError(e.message)) : voice.start}>{voice.recording ? 'Recording · stop mic' : 'Record voice hints'}</button>
    <button disabled={voice.pending || busy} onClick={async () => {try {await voice.stop()}catch(e){setError(e.message)}finally{stop()}}}>Pause camera</button>
   </div>}
  </div>
  <aside className={styles.instructions}>
   <h2>Finish batch</h2>
   <p className={styles.notice}>{session.submitRequested?'Keep Capture open to retry automatically. This batch stays on this device until the server confirms receipt.':complete?'Finish saves the last voice hint and queues all photos. Start your next batch immediately.':'Save a front and back for each card. Pending photos stay on this device.'}</p>
   <button className={styles.primary} disabled={!complete || busy || voice.pending} onClick={() => finish(session.imagesOnly||false)}>{session.submitRequested?'Retry finish':'Finish session'}</button>
   {syncError && <p role="alert" className={styles.error}>{syncError}</p>}
   {!session.submitRequested&&received<photos.length&&<button disabled={busy} onClick={() => upload(true)}>Retry pending uploads</button>}
   {complete&&(error||syncError)&&!session.imagesOnly&&<button disabled={busy||voice.pending} onClick={()=>finish(true)}>Finish with photos only</button>}
   {session.cards.length>0&&<button disabled={busy||voice.pending||voice.recording} onClick={saveBackup}>Download backup</button>}
   {exportStatus&&<p role="status">{exportStatus}</p>}
   <button disabled={busy||voice.pending} onClick={()=>switchBatch()}>{session.submitRequested?'Keep uploading and start another':session.cards.length?'Pause batch and start another':'Back to sessions'}</button>
   {session.cards.length>0&&!session.submitRequested&&<small>Paused batches resume from this device when you select them.</small>}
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
