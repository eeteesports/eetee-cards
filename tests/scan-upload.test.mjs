import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareScan,uploadScan} from '../lib/scanUpload.mjs'

const jpeg=size=>new Blob([new Uint8Array([255,216,255]),new Uint8Array(size-3)],{type:'image/jpeg'})
const card={id:'copy',front:'/image?side=front',back:'/image?side=back'}
const success={cardId:card.id,side:'front',scan:'a'.repeat(64)}

// Stub only the browser codecs. Dimensions here are after EXIF orientation.
function camera(t,w,h,sizes) {
 const frames=[],qualities=[]
 const context={drawImage:(_,x,y,width,height)=>frames.push([x,y,width,height])}
 const canvas={getContext:()=>context,toBlob:(done,type,q)=>{
  assert.equal(type,'image/jpeg')
  qualities.push(q)
  done(jpeg(sizes.shift()||4_000_000))
 }}
 globalThis.Image=class {
  naturalWidth=w
  naturalHeight=h
  async decode(){}
 }
 globalThis.document={createElement:()=>canvas}
 t.after(()=>{delete globalThis.Image;delete globalThis.document})
 const revoke=t.mock.method(URL,'revokeObjectURL')
 return {frames,qualities,canvas,revoke}
}

test('large portrait JPEG is prepared locally with bounded size and full frame',async t=>{
 const {frames,qualities,canvas,revoke}=camera(t,3024,4032,[3_000_001,2_930_000])
 const source=jpeg(5_988_864)
 const {blob,width,height}=await prepareScan(source)
 assert.deepEqual(frames,[[0,0,1800,2400]])
 assert.deepEqual([width,height],[1800,2400])
 assert.equal(qualities.length,2)
 assert.equal(blob.size,2_930_000)
 assert.equal(revoke.mock.callCount(),1)
 assert.equal(canvas.width,0)
 assert.equal(source.size,5_988_864)
 const post=t.mock.method(globalThis,'fetch',async()=>Response.json(success))
 await uploadScan(card,'front',blob)
 const [url,options]=post.mock.calls[0].arguments
 assert.equal(url,card.front)
 assert.equal(options.body,blob)
 assert.equal(options.headers['Content-Type'],'image/jpeg')
})

test('a detailed landscape photo can step down again without changing aspect ratio',async t=>{
 const {frames}=camera(t,4032,3024,[0,0,0,2_450_000])
 await prepareScan(jpeg(5_157_233))
 assert.deepEqual(frames,[[0,0,2400,1800],[0,0,1920,1440]])
})

test('even small acceptable JPEGs are re-encoded without sending original metadata or upscaling',async t=>{
 const {frames}=camera(t,500,350,[5000])
 const source=jpeg(10400)
 assert.notEqual((await prepareScan(source)).blob,source)
 assert.deepEqual(frames,[[0,0,500,350]])
})

test('a mislabeled file, a thumbnail or an oversize export never posts',async t=>{
 const {frames,revoke}=camera(t,350,499,[])
 const post=t.mock.method(globalThis,'fetch',()=>assert.fail())
 await assert.rejects(prepareScan(new Blob(['HEIC'],{type:'image/jpeg'})),/JPEG/)
 await assert.rejects(prepareScan(jpeg(100)),/at least 500/)
 await assert.rejects(uploadScan(card,'front',jpeg(3_000_001)),/JPEG/)
 assert.equal(revoke.mock.callCount(),1)
 assert.equal(frames.length,0)
 assert.equal(post.mock.callCount(),0)
})

test('plain-text and empty HTTP failures, session expiry, server validation and mismatched receipts are actionable',async t=>{
 const responses=[
  new Response('Request Entity Too Large',{status:413}),
  new Response(null,{status:503}),
  new Response('<html>Sign in</html>',{status:401}),
  Response.json({error:'The scan does not match this side.'},{status:400}),
  Response.json({...success,side:'back'}),
  Response.json({...success,cardId:'another'}),
  new Response('error'),
 ]
 t.mock.method(globalThis,'fetch',async()=>{if(!responses.length)throw Error('offline');return responses.shift()})
 for(const problem of [/3 MB/,/503/,/Sign in/,/does not match/,/verify/,/verify/,/verify/,/connection/])
  await assert.rejects(uploadScan(card,'front',jpeg(100)),problem)
})
