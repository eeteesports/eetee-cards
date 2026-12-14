'use client'
import {useEffect,useRef,useState} from 'react'
import {writeRecording} from './draftStore.mjs'
import {attachRecording} from './recorder.mjs'

export default function useVoiceNotes(sessionId,report){
 const active=useRef(null), starting=useRef(null)
 const [recording,setRecording]=useState(false)
 const [pending,setPending]=useState(false)
 async function stop(){await active.current?.stop()}
 async function start(){
  if(!sessionId||starting.current||active.current)return
  const request={}
  starting.current=request
  setPending(true)
  let stream
  try{
   stream=await navigator.mediaDevices.getUserMedia({audio:true})
   if(starting.current!==request){stream.getTracks().forEach(t=>t.stop());return}
   const recorder=new MediaRecorder(stream,{audioBitsPerSecond:32000})
   const clip={id:crypto.randomUUID(),mime:recorder.mimeType,start:Date.now(),parts:0,uploadVersion:2}
   const take={}
   const closed=()=>{if(active.current===take){active.current=null;setRecording(false)}}
   take.stop=attachRecording(recorder,stream,clip,(c,data)=>writeRecording(sessionId,c,data),report,closed)
   recorder.start(2000)
   active.current=take
   setRecording(true)
   await writeRecording(sessionId,clip,null)
  }catch(e){
   stream?.getTracks().forEach(t=>t.stop())
   report('Could not start voice hints. '+e.message)
  }finally{
   if(starting.current===request){starting.current=null;setPending(false)}
  }
 }
 useEffect(()=>()=>{starting.current=null;stop().catch(()=>{})},[sessionId])
 return {recording,pending,start,stop}
}
