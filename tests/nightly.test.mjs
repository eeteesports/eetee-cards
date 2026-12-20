import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {drainNightly} from '../lib/nightlyQueue.mjs'

const source = path => readFileSync(new URL('../'+path,import.meta.url),'utf8')
test('each service has one nightly UTC start and the owner pages do not poll',()=>{
  assert.deepEqual(JSON.parse(source('vercel.json')).crons,[
    {path:'/api/internal/ebay-cloud', schedule:'0 5 * * *'},
    {path:'/api/internal/capture-processing', schedule:'15 7 * * *'}
  ])
  for (const path of ['components/OwnerWorkspace','components/useOwnerQueue','components/CaptureWorkflowQueue',
    'components/LiveAuctions','app/admin/capture/CaptureDesk','app/admin/inventory/InventoryLookup',
    'app/admin/image-reviews/page','app/admin/card-tasks/page']) {
    assert.doesNotMatch(source(path+'.js'),/setInterval\s*\(/,path)
  }
})
test('idle, full batch and deadline paths never poll an empty queue',async()=>{
  let calls=0
  assert.deepEqual(await drainNightly(async()=>{calls++;return 'empty'},Infinity),{})
  assert.equal(calls,1)
  let pending=40
  const next=async()=>pending-- > 0 ? 'complete':'empty'
  assert.deepEqual(await drainNightly(next,Infinity),{complete:40})
  assert.deepEqual(await drainNightly(()=>assert.fail(),10,10,()=>10),{deferredCheck:true})
  assert.deepEqual(await drainNightly(async()=>'prepared',Infinity,11),{prepared:11,deferredCheck:true})
})
