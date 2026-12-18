import {test} from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {measureCard,straightenCard} from '../lib/captureGeometry.mjs'

test('fit an angled card, keep the mat on four sides and turn a landscape back independently',async()=>{
 const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="100%" height="100%" fill="#222"/><polygon points="195,245 991,218 1015,1370 189,1360" fill="#eee"/><rect x="270" y="300" width="675" height="950" fill="#555"/></svg>')
 const photo=await sharp(svg).jpeg().toBuffer()
 const m=await measureCard(photo)
 assert.ok(m)
 const corners=[[195,245],[991,218],[1015,1370],[189,1360]]
 m.corners.forEach(([x,y],i)=>assert.ok(Math.hypot(x*1200-corners[i][0],y*1600-corners[i][1])<4))
 for(const turn of [0,270]){
  const {bytes,width,height,pad}=await straightenCard(photo,m.corners,turn)
  const pixels=await sharp(bytes).greyscale().raw().toBuffer()
  assert.equal(width>height,turn===270)
  for(const x of [pad+6,width-pad-6])for(const y of [pad+6,height-pad-6]){
   assert.ok(pixels[y*width+x]>215)
   assert.ok(pixels[y*width+5]<60&&pixels[y*width+width-6]<60)
   assert.ok(pixels[5*width+x]<60&&pixels[(height-6)*width+x]<60)
  }
 }
})
test('no confident boundary or implausible geometry yields no automatic crop',async()=>{
 const plain=await sharp({create:{width:1200,height:1600,channels:3,background:'#333'}}).png().toBuffer()
 assert.equal(await measureCard(plain),null)
 await assert.rejects(straightenCard(plain,[[0,0],[.4,0],[.4,1],[0,1]]),/boundaries/)
})

import {prepareSide} from '../lib/captureGeometry.mjs'
test('uncertain text, conflicting directions, sleeves and other camera distances stay unapproved',async()=>{
 const image=async(w,h)=>sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="100%" height="100%" fill="#111"/><rect x="'+(600-w/2)+'" y="'+(800-h/2)+'" width="'+w+'" height="'+h+'" fill="#fff"/></svg>')).jpeg().toBuffer()
 const source=await image(816,1142)
 const observed={frontTopEdge:'top',frontRotation:0,frontClear:true,backClear:true,backTopEdge:'bottom',backRotation:180}
 const good=await prepareSide(source,'back',observed)
 assert.equal(good.qa.verified,true)
 assert.equal(good.qa.turn,180)
 for(const extra of [{frontTopEdge:'uncertain'},{frontRotation:90},{frontClear:false},{observedIssue:'sleeve'},{graded:true}]){
  assert.equal((await prepareSide(source,'front',{...observed,...extra})).qa.verified,false)
 }
 for(const other of [await image(670,938),await image(970,1358)]){
  const r=await prepareSide(other,'front',observed)
  assert.equal(r.qa.verified,false)
  assert.equal(r.bytes,other)
 }
})

import {proof} from '../lib/queuePhotos.mjs'
test('reviewed edits bind to the output revision even when the old JPEG used a different turn',()=>{
 const front={rev:'edit',input:'prepared',sha256:'checked-output'}
 const qa={source:'Assistant · Chrome photo review 2026-12-18',versions:{front}}
 const image={revision:'edit',sourceHash:'old-turned-preview'}
 assert.equal(proof(image,qa,'front'),'checked-output')
 assert.equal(proof(image,qa,'back'),null)
 assert.equal(proof({...image,revision:'next'},qa,'front'),null)
 assert.equal(proof({...image,listingScan:'new scan'},qa,'front'),null)
 assert.equal(proof(image,{source:'owner',versions:{front}},'front'),null)
})
