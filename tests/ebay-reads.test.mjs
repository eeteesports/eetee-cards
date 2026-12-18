import test from 'node:test'
import assert from 'node:assert/strict'
import { readCommitments, commitmentQuery } from '../lib/ebayCommitments.mjs'
import { verifyMigrationGrant, migrationGrant, migrationScopes, feedbackPage } from '../lib/ebayMigration.mjs'

const row = {itemCommitmentId:'id',createdAt:'2026-12-10T00:00:00Z',state:{__typename:'ItemCommitmentActive'},
  order:null,lineItem:{quantity:2,item:{itemId:'123',itemIdRestReference:'v1|123|0'}},buyer:{username:'private'}}
const page = (rows, nextCursor = null) => ({data:{itemCommitments:{sellerItemCommitments:{itemCommitments:rows,pagination:{nextCursor}}}}})
const query = request => readCommitments('token','from','to',request)
test('unpaid reads use seller scope, follow opaque cursors and omit buyer data', async () => {
  const inputs=[]
  const result=await query(async (url,opts)=>{
    assert.equal(url,'https://graphqlapi.ebay.com/graphql')
    assert.equal(opts.headers['X-EBAY-C-MARKETPLACE-ID'],'EBAY_US')
    assert.equal(opts.redirect,'error')
    inputs.push(JSON.parse(opts.body).variables.input)
    return Response.json(inputs.length===1?page([row],'opaque'):page([{...row,itemCommitmentId:'two',state:{__typename:'ItemCommitmentLocked'}}]))
  })
  assert.equal(inputs[0].itemCommitmentsFirstPage.filter.filter.includeActive,true)
  assert.equal(inputs[1].itemCommitmentsPage.pageCursor,'opaque')
  assert.equal(result[1].locked,true)
  assert.equal(result[0].quantity,2)
  assert.doesNotMatch(JSON.stringify(result),/private/)
  assert.doesNotMatch(commitmentQuery,/mutation|buyer/)
  assert.match(migrationScopes,/sell\.commitment\.read /)
  assert.doesNotMatch(migrationScopes,/sell\.inventory|sell\.fulfillment/)
})
test('partial data, duplicates, converted purchases and malformed responses never become zero unpaid',async()=>{
  for(const body of [{...page([]),errors:[{message:'Insufficient permissions'}]},page([row,row]),page([{...row,order:{orderId:'paid'}}]),page([{...row,state:{__typename:'ItemCommitmentCancelled'}}]),{},page([row],'repeated')])
    await assert.rejects(query(async()=>Response.json(body)))
  assert.deepEqual(await query(async()=>Response.json(page([]))),[])
})
test('check seller before accepting new authorization and require both probes',async t=>{
  await assert.rejects(verifyMigrationGrant('new',async token=>({UserID:token?'wrong':'right'})),/Different/)
  const same=async()=>({UserID:'seller'})
  const mock=t.mock.method(globalThis,'fetch',async url=>Response.json(url.includes('graphql')?page([]):{pagination:{total:0,offset:0,count:0}}))
  await verifyMigrationGrant('new',same)
  assert.equal(mock.mock.calls.length,2)
  mock.mock.mockImplementation(async()=>Response.json({errors:[{message:'scope'}]}))
  await assert.rejects(verifyMigrationGrant('new',same))
})
test('isolated token refresh can only update the migration grant', async t=>{
  const calls=[]
  const db={async execute(q){calls.push(q);return {rows:[{refresh_token:'sample'}],rowsAffected:1}}}
  t.mock.method(globalThis,'fetch',async()=>Response.json({access_token:'refreshed',expires_in:3600}))
  assert.equal(await migrationGrant(db,{EBAY_APP_ID:'x',EBAY_CERT_ID:'y'}),'refreshed')
  assert.equal(calls.length,2)
  for(const q of calls)assert.ok(q.args.includes('ebay-modern')&&!q.args.includes('ebay'))
  assert.equal(await migrationGrant({execute:async()=>({rows:[]})}),null)
})
test('feedback is received from buyers only and incomplete pagination fails', async()=>{
  await assert.rejects(feedbackPage('token','seller',0,async url=>{
    assert.equal(new URL(url).searchParams.get('feedback_type'),'FEEDBACK_RECEIVED')
    assert.match(new URL(url).searchParams.get('filter'),/role:BUYER/)
    return Response.json({feedbackEntries:[],pagination:{offset:0,count:0,total:10}})
  }))
})
