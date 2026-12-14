// Download model weights at build time. No customer data is sent for transcription.
import {createHash} from 'node:crypto'
import {writeFileSync,mkdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'

if(process.env.VERCEL_ENV==='production'&&process.platform==='linux'&&process.arch==='x64'){
 try{
 const expected='c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b'
 const url='https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en-q5_1.bin'
 const model=execFileSync('curl',['--fail','--silent','--show-error','--location','--retry','2','--max-time','55',url],{maxBuffer:48*1024*1024})
 if(createHash('sha256').update(model).digest('hex')!==expected)throw Error('Speech model checksum failed')
 mkdirSync('.capture-speech',{recursive:true})
 writeFileSync('.capture-speech/tiny.bin',model)
 console.log('Verified capture speech model')
 }catch{console.warn('Speech weights unavailable. Capture and photo identification remain enabled.')}
}
