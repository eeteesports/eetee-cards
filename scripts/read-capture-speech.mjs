// Run only inside an isolated child, without app credentials. The decoder is
// restricted to the provided audio and the two packaged, local model files.
import {initWhisper,configureWasm} from '@fugood/node-whisper-wasm'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
const [input,offset]=process.argv.slice(2)
// Some iPad movies have gaps in their media timestamps. Split by decoded
// sample count and keep those gaps as silence for photo alignment. Seeking
// the container to guess whether another interval exists can truncate audio.
const decoded=execFileSync(require.resolve('@ffmpeg-installer/linux-x64/ffmpeg'),
 ['-nostdin','-v','error','-protocol_whitelist','file,pipe','-f',process.argv[4],'-i',input,
 '-ac','1','-af','aresample=16000:async=1:first_pts=0','-f','s16le','pipe:1'],{maxBuffer:128*1024*1024,timeout:11000})
const pcm=decoded.subarray(Number(offset)*32000)
if(!pcm.length)throw Error('Empty audio')
globalThis.fetch=async path=>{
 if(String(path).endsWith('/whisper-node.wasm'))return new Response(readFileSync(require.resolve('@fugood/node-whisper-wasm/wasm/whisper-node.wasm')),{headers:{'content-type':'application/wasm'}})
 if(path==='tiny.bin')return new Response(readFileSync('.capture-speech/tiny.bin'))
 throw Error('Unrecognized speech asset')
}
configureWasm({threads:false})
const ctx=await initWhisper({filePath:'tiny.bin',useGpu:false})
try{
 const audio=pcm.subarray(0,25*32000)
 const result=await ctx.transcribeData(audio,{language:'en',maxThreads:1,tokenTimestamps:true,maxLen:32}).promise
 if(result.isAborted)throw Error('Transcription interrupted')
 const segments=result.segments.filter(s=>s.t0<audio.length/32).map(s=>({
  ...s,t0:Math.max(0,s.t0),t1:Math.min(s.t1,audio.length/32)
 }))
 process.stdout.write(JSON.stringify({segments,seconds:decoded.length/32000,more:pcm.length>audio.length})+'\n')
}finally{await ctx.release()}
