import test from 'node:test'
import assert from 'node:assert/strict'
import { createInput,revisionInput,sellerListing,validateOnly } from '../lib/ebayListingValidation.mjs'
import { initialListing,listingXml } from '../lib/listingDraft.mjs'
import { replayDraft } from '../lib/ebayDraftReplay.mjs'

const d=initialListing({metadata:{player:'A & B',sport:'Football',year:'2026',graded:false,value:3.99}})
const gallery=[1,2,3,4].map(i=>'https://i.ebayimg.com/'+i)
const ctx={id:'copy',uuid:'ab12'.repeat(8),pictures:gallery.slice(0,2),bestOfferEnabled:false}
test('BIN validation keeps the format, policies, descriptors, terms and ordered gallery',()=>{
 const input=createInput(d,ctx)
 assert.equal(input.idempotencyKey,ctx.uuid.toUpperCase())
 assert.deepEqual(input.product.imageUrls,ctx.pictures)
 assert.equal(input.listingTerms.bestOfferTerms.bestOfferEnabled,false)
 assert.equal(input.listingTerms.fulfillmentTerms.shippingTerms.businessPolicy.businessPolicyId,d.shippingProfileId)
 assert.equal(input.listingTerms.fulfillmentTerms.packageSpecifications.packageDimensions,undefined)
 assert.equal(input.listingItems.items[0].itemTerms.pricingTerms.fixedPrice,3.99)
 assert.equal(input.product.itemCondition.conditionDescriptors[0].values[0],'400010')
 assert.equal(input.options.operationMode,'VALIDATE')
 const saved={id:ctx.uuid,card_id:ctx.id,data:JSON.stringify(d),verified:JSON.stringify({xml:listingXml(d,ctx)})}
 assert.deepEqual(replayDraft(saved),input)
 assert.throws(()=>replayDraft({...saved,data:JSON.stringify({...d,price:4})}))
})
test('auction preserves scheduled start, opening bid, grading and package',()=>{
 const input=createInput({...d,format:'auction',price:25,conditionId:'2750',
  startMode:'scheduled',startAt:'2027-01-04T17:00:00.000Z',conditionDescriptors:[{name:'27503',additionalInfo:'123'}],
  shippingProfileId:'99',package:{length:7,width:5,height:2,weightOz:18}},ctx)
 assert.deepEqual(input.listingItems.items[0].itemTerms.pricingTerms,{auctionPrice:{startingBidPrice:25}})
 assert.equal(input.listingTerms.lifecycleTerms.scheduledToStartAt,'2027-01-04T17:00:00.000Z')
 assert.equal(input.product.itemCondition.conditionDescriptors[0].additionalInformation,'123')
 assert.deepEqual(input.listingTerms.fulfillmentTerms.packageSpecifications.packageWeight,{majorUnit:1,minorUnit:2})
})
test('revision sends available quantity, matching pairs and description without changing price',()=>{
 const plan={gallery,quantity:2,members:['a','b'],sold:1,description:'One per purchase'}
 const update=revisionInput('123',plan)
 assert.deepEqual(update.listingItems.items[0].itemTerms,{availability:{quantityAvailable:2}})
 assert.throws(()=>revisionInput('123',{...plan,gallery:gallery.slice(1)}))
 assert.throws(()=>revisionInput('123',{...plan,members:['a','a']}))
 assert.equal(update.options.operationMode,'VALIDATE')
})
test('reject execute, partial results and unexpected live responses',async()=>{
 const input=createInput(d,ctx)
 for(const options of [undefined,{}, {operationMode:'EXECUTE'}])
   await assert.rejects(validateOnly('test',{...input,options},()=>assert.fail()),/Validation only/)
 await assert.rejects(validateOnly('test',input,async()=>Response.json({data:{createListing:{__typename:'CreateListingSuccess'}}})))
 await assert.rejects(sellerListing('test','123',async()=>Response.json({errors:[{}],data:{}})))
 const result=await validateOnly('test',input,async(url,opts)=>{
   assert.equal(JSON.parse(opts.body).variables.input.options.operationMode,'VALIDATE')
   return Response.json({data:{createListing:{__typename:'CreateListingValidationSuccess',listingFees:[]}}})
 })
 assert.equal(result.__typename,'CreateListingValidationSuccess')
})
