import {execFile} from 'node:child_process'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {id} from './captureProtocol.mjs'
import {checked} from './captureArchive.mjs'

const exec=promisify(execFile)
const prefix=s=>'intake/v2/speech/'+id(s)+'/'
const transcript=s=>prefix(s)+'timeline.json'
const save=(files,key,data)=>files.save(key,Buffer.from(JSON.stringify(data)),'application/json')
const read=async(files,key)=>JSON.parse((await files.read(key)).toString('utf8'))

// A separate note recorded after every photo describes the batch. It cannot
// confirm a particular copy or authorize an inventory or marketplace action.
function closingClip(batch,clip){
 return batch.cards.length>0 && batch.cards.every(c=>Number.isSafeInteger(c.frontAt)
  &&Number.isSafeInteger(c.backAt)&&c.frontAt<=c.backAt&&c.backAt<clip.start)
}

// Only unambiguous narration between the previous back and this back applies.
// Retakes with out-of-order timestamps, silence and low confidence remain in
// the transcript without being promoted to candidate card facts.
export function alignSpeech(cards,clip,offset,segments){
 return segments.map(s=>{
  const start=clip.start+offset*1000+s.t0,end=clip.start+offset*1000+s.t1
  const midpoint=(start+end)/2
  const matches=cards.filter((card,i)=>{
   const lower=i?cards[i-1].backAt:clip.start
   return Number.isSafeInteger(lower)&&Number.isSafeInteger(card.frontAt)&&Number.isSafeInteger(card.backAt)
    &&lower<=card.frontAt&&card.frontAt<=card.backAt
    &&Math.max(lower,card.frontAt-30000)<=midpoint&&midpoint<card.backAt
    &&start>=lower-750&&end<=card.backAt+750
  })
  const confident=s.noSpeechProb<0.6&&s.avgLogprob>-1&&end>start
  return {...s,clip:clip.id,start,end,card:confident&&matches.length===1?matches[0].id:null}
 })
}

async function decode(files,batch,clip,offset){
 const dir=await mkdtemp(join(tmpdir(),'capture-speech-'))
 const input=join(dir,'recording')
 try{
  for(let i=0;i<clip.pieces.length;i+=10){
   const wave=await Promise.all(clip.pieces.slice(i,i+10).map(async p=>{
    const key='intake/v1/audio/'+id(batch.id)+'/'+id(clip.id)+'/'+p.part+'-'+p.offset
    return checked(p,await files.read(key))
   }))
   await writeFile(input,Buffer.concat(wave),{flag:'a',mode:0o600})
  }
  const format=clip.mime.startsWith('audio/mp4')?'mov':clip.mime.startsWith('audio/ogg')?'ogg':'matroska'
  const {stdout}=await exec(process.execPath,['scripts/read-capture-speech.mjs',input,String(offset),format],
   {timeout:89000,killSignal:'SIGKILL',env:{LANG:'C'},maxBuffer:512000})
  return JSON.parse(stdout.trim().split('\n').at(-1))
 }finally{await rm(dir,{recursive:true,force:true})}
}

export async function prepareSpeech(files,batch,recognize=decode){
 const root=prefix(batch.id),stored=await files.keys(root)
 if(stored.has(transcript(batch.id)))return true
 if(stored.has(root+'deferred-v2.json'))return true
 const pieces=[],durations=[]
 let worked=false
 for(const clip of batch.clips){
  for(let offset=0;;offset+=25){
   const key=root+id(clip.id)+'-'+offset+'.json'
   if(!stored.has(key)){
    if(worked)return false
    worked=true
    // The CPU worker may span two cron ticks. Leave the next tick free
    // to process other batches instead of transcribing this slice twice.
    const lease='temporary/v1/speech/'+id(batch.id)+'/'+id(clip.id)+'-'+offset+'.json'
    const prior=await files.read(lease)
    if(prior&&Date.now()-JSON.parse(prior.toString('utf8')).at<105000)return false
    if(prior)await files.clearTemporary([lease])
    await save(files,lease,{at:Date.now()})
    let result
    try{result=await recognize(files,batch,clip,offset)}
    catch(e){
     const retry=key+'.retry.json'
     const state=stored.has(retry)?'deferred':'retry'
     await save(files,state==='deferred'?root+'deferred-v2.json':retry,{offset,state})
     console.warn('Capture speech '+state,e.code||e.name,e.signal||'')
     return state==='deferred'
    }finally{await files.clearTemporary([lease]).catch(()=>{})}
    const segments=alignSpeech(batch.cards,clip,offset,result.segments)
    await save(files,key,{segments,seconds:result.seconds,more:result.more})
    durations.push(result.seconds)
    console.info('Capture speech slice',JSON.stringify({offset,segments:segments.length,seconds:result.seconds,more:result.more}))
    pieces.push(...segments)
    if(result.more)return false
    break
   }
   const slice=await read(files,key)
   pieces.push(...slice.segments)
   if(!slice.more){durations.push(slice.seconds);break}
  }
 }
 const hints={}
 for(const s of pieces)if(s.card)(hints[s.card]??=[]).push(s.text.trim())
 const intro=pieces.filter(s=>!s.card&&s.end<batch.cards[0].frontAt-30000&&s.noSpeechProb<0.6&&s.avgLogprob>-1).map(s=>s.text.trim()).join(' ')
 const late=new Set(batch.clips.filter(c=>closingClip(batch,c)).map(c=>c.id))
 const closing=pieces.filter(s=>late.has(s.clip)&&!s.card&&s.end>s.start&&s.noSpeechProb<0.6&&s.avgLogprob>-1)
  .map(s=>s.text.trim()).join(' ')
 await save(files,transcript(batch.id),{source:'Machine transcript of owner narration · Whisper tiny.en',segments:pieces,hints,intro,closing,durations})
 console.info('Capture speech aligned',JSON.stringify({cards:batch.cards.length,withHints:Object.keys(hints).length}))
 return true
}

export async function speechCandidate(files,sid,cardId){
 if(!files)return ''
 const data=await files.read(transcript(sid))
 if(!data)return ''
 const {hints,intro,closing}=JSON.parse(data.toString('utf8'))
 return [intro?'Batch introduction (general context only) '+intro.slice(0,400):'',
  closing?'Closing note (batch context only, verify details on this copy) '+closing.slice(0,1200):'',
  hints[cardId]?.join(' ').slice(0,550)].filter(Boolean).join('\n')
}

// Served only through the authenticated owner workflow. Do not log audio,
// transcript text, photo IDs, signed URLs or storage keys.
export async function ownerTranscript(files,sid){
 const meta=await files.read('intake/v1/batches/'+id(sid)+'.json')
 if(!meta)return {status:'No private transcript available for this older session.'}
 const {batch}=JSON.parse(meta.toString('utf8'))
 const start=batch.clips[0]?.start
 const data=await files.read(transcript(sid))
 if(!data){
  const failed=await files.read(prefix(sid)+'deferred-v2.json')
  return {status:failed?'Voice saved. Transcription was interrupted.':'Voice saved. Transcription pending.'}
 }
 const seconds=n=>Number.isSafeInteger(n)?Math.round((n-start)/100)/10:null
 const {segments,durations}=JSON.parse(data.toString('utf8'))
 const late=new Set(batch.clips.filter(c=>closingClip(batch,c)).map(c=>c.id))
 return {
  status:'Machine transcript · '+Math.round(durations.reduce((a,b)=>a+b,0))+'s recorded · times from mic start',
  segments:segments.map(s=>({text:s.text.trim(),from:seconds(s.start),to:seconds(s.end),
   pair:batch.cards.findIndex(c=>c.id===s.card)+1,closing:late.has(s.clip),intro:s.end<batch.cards[0].frontAt-30000,uncertain:!(s.noSpeechProb<0.6&&s.avgLogprob>-1)})),
  photos:batch.cards.map(c=>[seconds(c.frontAt),seconds(c.backAt)])
 }
}
