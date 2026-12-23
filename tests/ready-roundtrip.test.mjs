import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import sharp from 'sharp'

// Node 24. Run the actual Next server modules with their aliases and JSON imports,
// a disposable SQLite database, and no network access or marketplace credentials.
test('Flags → Ready → Inventory, storefront or eBay preserves title, scope and physical-copy locks',async t=>{
 const tmp=mkdtempSync(join(tmpdir(),'eetee-ready-'))
 process.env.TURSO_DATABASE_URL='file:'+join(tmp,'isolated.db')
 process.env.TURSO_AUTH_TOKEN='test-only'
 const hooks=registerHooks({
  resolve(spec,context,next) {
   if(spec==='server-only')return {url:'data:text/javascript,export default true',shortCircuit:true}
   if(spec.startsWith('@/'))spec=new URL('../'+spec.slice(2),import.meta.url).href
   if(spec.startsWith('.')&&!/\.[a-z]+$/i.test(spec))spec+='.js'
   if(spec.endsWith('.json')&&context.parentURL?.includes('/lib/')&&!context.parentURL.includes('node_modules')) {
    const url=new URL(spec,context.parentURL)
    return {url:'data:text/javascript,'+encodeURIComponent('export default '+readFileSync(url,'utf8')),shortCircuit:true}
   }
   return next(spec,context)
  }
 })
 const original=global.fetch
 const calls=[]
 const published=[]
 let simulate=false,charge=false
 global.fetch=async(url,options)=>{
  assert.ok(String(url).startsWith('https://api.ebay.com/')||String(url).startsWith('https://apim.ebay.com/'))
  if(String(url).includes('create_image_from_file'))return Response.json({imageUrl:'https://i.ebayimg.com/test.jpg'})
  const call=options.headers['X-EBAY-API-CALL-NAME']
  calls.push({call,xml:options.body})
  let xml=''
  if(call==='GetMyeBaySelling')xml='<ActiveList><ItemArray>'+published.map(i=>'<Item><ItemID>'+i.id+'</ItemID><ListingType>FixedPriceItem</ListingType><SellingStatus><CurrentPrice currencyID="USD">12.49</CurrentPrice></SellingStatus></Item>').join('')+'</ItemArray></ActiveList>'
  if(call==='GetUser')xml='<User><UserSubscription>EBayStoreBasic</UserSubscription></User>'
  if(simulate){
   const fee=(name,amount)=>'<Fee><Name>'+name+'</Name><Fee currencyID="USD">'+amount+'</Fee><PromotionalDiscount currencyID="USD">'+(charge?0:.25)+'</PromotionalDiscount></Fee>'
   if(call==='GetAccount'||call==='GetSellerList')xml='<PaginationResult><TotalNumberOfPages>0</TotalNumberOfPages></PaginationResult>'
   if(call==='GetMyeBaySelling')xml='<ActiveList><ItemArray><Item><ItemID>123456789012</ItemID><Title>Second copy</Title></Item></ItemArray></ActiveList><Summary><QuantityLimitRemaining>1000</QuantityLimitRemaining><AmountLimitRemaining currencyID="USD">5000</AmountLimitRemaining></Summary>'
   if(call.includes('Add')){const n=call.startsWith('Verify')?.25:0;xml='<Fees>'+fee('InsertionFee',n)+fee('ListingFee',n)+'</Fees>'}
  }
  if(['AddItem','AddFixedPriceItem'].includes(call)) {
   const id=String(123000000000+published.length)
   published.push({id})
   xml+='<ItemID>'+id+'</ItemID>'
  }
  return new Response('<'+call+'Response><Ack>Success</Ack>'+xml+'</'+call+'Response>')
 }
 t.after(()=>{hooks.deregister();global.fetch=original;rmSync(tmp,{recursive:true,force:true})})
 const {getTurso}=await import('../lib/db.js')
 const {ebayQueue,priceCorrectedCaptures}=await import('../lib/ebayQueue.js')
 const {loadListing,decideListing,saveListing,verifyListing,publishListing}=await import('../lib/listingStore.js')
 const {shopCatalog,reserveStorefront}=await import('../lib/storefrontOrders.js')
 const {mergeActive,decisions,readyProducts}=await import('../lib/readyDecisions.mjs')
 const {inventoryLookup}=await import('../lib/inventoryLookupStore.js')
 const {saveEditedCard,editableCard}=await import('../lib/cardEditorStore.js')
 const db=getTurso()
 await db.batch([
   'CREATE TABLE inventory_lookup_copies(source_id TEXT,copy_id TEXT PRIMARY KEY,data TEXT)',
   'CREATE TABLE inventory_lookup_sync(source_id TEXT,synced_at TEXT,copy_count INTEGER)',
   'CREATE TABLE inventory_lookup_images(source_id TEXT,copy_id TEXT,side TEXT,hash TEXT,data TEXT)',
   'CREATE TABLE capture_review_copies(copy_id TEXT PRIMARY KEY,data TEXT)',
   'CREATE TABLE ebay_auth(id TEXT,refresh_token TEXT,access_token TEXT,access_token_expires_at TEXT)',
   "INSERT INTO ebay_auth VALUES ('ebay','local','local','2099-01-01')",
 ],'write')
 const sha=b=>createHash('sha256').update(b).digest('hex')
 const jpeg=await sharp({create:{width:580,height:800,channels:3,background:'#446633'}}).jpeg().toBuffer()
 const back=await sharp({create:{width:580,height:800,channels:3,background:'#664433'}}).jpeg().toBuffer()
 const ids={}
 for(const kind of ['hold','collection','site','both','auction','ebay','flag','issue','price','locked','old']){
  const copyId='test-'+kind,id=sha(copyId).slice(0,16)
  ids[kind]=id
  const c={id:copyId,publicId:id,player:'Test '+kind,season:kind==='old'?'1990':'2025',brand:'Topps',set:'Chrome',
   sport:'Football',teams:['Detroit Lions'],parallel:'Red',parallelSuggested:kind==='flag',serial:'01/25',number:'23',
   rookie:true,autographed:true,relic:true,ownership:'owned',images:{front:sha(jpeg),back:sha(back)},notes:'private'}
  const r={sessionId:'batch',captureId:kind,disposition:kind==='price'?'Pricing research':'Single',
   issue:kind==='issue'?'Check the pair.':null,ask:12.49,pricing:{source:'eBay sold'}}
  if(['both'].includes(kind))r.photoQA={source:'ipad-geometry-v1',versions:{
    front:{verified:true,sha256:sha(jpeg)},back:{verified:true,sha256:sha(back)}
  }}
  await db.execute({sql:"INSERT INTO inventory_lookup_copies VALUES('web',?,?)",args:[copyId,JSON.stringify(c)]})
  await db.execute({sql:'INSERT INTO capture_review_copies VALUES(?,?)',args:[copyId,JSON.stringify(r)]})
  for(const side of ['front','back'])await db.execute({sql:"INSERT INTO inventory_lookup_images VALUES('web',?,?,?,?)",args:[copyId,side,sha(side==='front'?jpeg:back),(side==='front'?jpeg:back).toString('base64')]})
 }
 const first=await ebayQueue()
 assert.deepEqual(first.pricing.map(c=>c.id),[ids.price])
 assert.equal(first.cards.some(c=>c.id===ids.price),false)
 let lookups=0
 const empty=async()=>{lookups++;return {items:[],dataType:'none'}}
 assert.equal(await priceCorrectedCaptures(db,empty),1)
 assert.equal(await priceCorrectedCaptures(db,empty),0)
 assert.equal(lookups,1)
 const before=await ebayQueue()
 assert.equal(before.cards.length,8)
 assert.deepEqual(before.flagged.map(c=>c.id).sort(),[ids.flag,ids.old].sort())
 assert.equal(before.cards.find(c=>c.id===ids.price).price,null)
 const unpriced=await editableCard(ids.price)
 await saveEditedCard(ids.price,{metadata:{...unpriced.metadata,parallel:'Blue'},changedFields:['parallel'],revision:unpriced.revision})
 assert.deepEqual((await ebayQueue()).pricing.map(c=>c.id),[ids.price])
 const researched=await priceCorrectedCaptures(db,async (player,year,set,brand,parallel)=>{
   assert.equal(parallel,'Blue')
   return {items:[5,5.49,6].map((price,i)=>({title:'2025 Topps Chrome Blue Test price #23 Auto Relic /25',price,url:'https://www.ebay.com/itm/'+i,source:'active'}))}
 })
 assert.equal(researched,1)
 const priced=(await ebayQueue()).cards.find(c=>c.id===ids.price)
 assert.equal(priced.price,5.49)
 assert.match(priced.priceBasis,/3 active asking prices/)
 assert.ok(before.cards.every(c=>c.title.length<=80&&c.memorabilia&&c.autograph))
 const old=await editableCard(ids.flag)
 await saveEditedCard(ids.flag,{metadata:{...old.metadata,jerseyNumber:'1'},changedFields:['parallel','jerseyNumber'],revision:old.revision})
 const changedTitle=(await ebayQueue()).cards.find(c=>c.id===ids.flag).title
 assert.match(changedTitle,/01\/25 Jersey Match/)
 const edited=(await loadListing(ids.flag,'ebay')).draft.data
 assert.equal(edited.title,changedTitle)
 assert.match(edited.description,/01\/25 Jersey Match First on Print/)
 const title='Jared Goff COLOR MATCH & FIRST ON PRINT'
 const local=async(kind,cardId=ids[kind])=>{
  const d=await loadListing(cardId,'ebay')
  return {cardId,kind,price:kind==='site'?12.49:null,title,confirmed:true,revision:d.draft.revision,
   sourceRevision:d.sourceRevision,decisionRevision:d.card.decision?.revision||0}
 }
 // A saved owner price and the default raw condition must not hide research.
 const fixture=await loadListing(ids.price,'ebay')
 const draft={...fixture.draft.data,title,format:'fixed',price:8.99,priceSource:'Your edited asking price',
  conditionDescriptors:[{name:'40001',value:'400010'}]}
 await db.execute({sql:"INSERT INTO marketplace_listing_drafts VALUES('market',?,'ebay',?,'draft',1,'test',NULL,NULL,?)",
  args:[ids.price,JSON.stringify(draft),Date.now()]})
 const saved=(await ebayQueue()).cards.find(c=>c.id===ids.price)
 assert.equal(saved.price,8.99)
 assert.equal(saved.suggestedPrice,5.49)
 assert.match(saved.priceBasis,/3 active asking prices/)
 await db.execute("DELETE FROM marketplace_listing_drafts WHERE id='market'")
 const locked=await local('hold',ids.locked)
 await db.execute({sql:"INSERT INTO storefront_copy_locks VALUES(?,'other','held')",args:[ids.locked]})
 await assert.rejects(decideListing(locked))
 await assert.rejects(decideListing({...await local('site'),title:'a'.repeat(81)}))
 await assert.rejects(decideListing({...await local('hold'),confirmed:false}))
 const hold=await local('hold')
 await decideListing(hold)
 await assert.rejects(decideListing(hold))
 await decideListing(await local('collection'))
 const {savePhoto,version}=await import('../lib/queuePhotos.mjs')
 const {DEFAULT_IMAGE_SETTINGS:settings}=await import('../lib/cardEditorInput.mjs')
 const {editorImageBytes}=await import('../lib/cardEditorStore.js')
 const unapproved=await loadListing(ids.site,'ebay')
 const forged=await saveListing({cardId:ids.site,revision:0,sourceRevision:unapproved.sourceRevision,
  data:{...unapproved.draft.data,checks:{identity:true,copy:true,terms:true,attributes:true,images:true}}})
 assert.equal(forged.data.checks.images,false)
 // With no historical approvals, the actual files are checked during verification.
 const verified=await verifyListing(forged)
 assert.equal(verified.status,'verified')
 assert.equal((await loadListing(ids.site,'ebay')).draft.status,'verified')
 assert.equal((await db.execute("SELECT 1 FROM sqlite_master WHERE name='queue_photo_approvals'")).rows.length,0)
 const source=await editableCard(ids.site)
 const approve=(side,change={})=>savePhoto(db,source,side,side==='front'?jpeg:back,{approve:true,hash:sha(side==='front'?jpeg:back),version:version(source.images[side]),settings:{...settings,...change}})
 await approve('front')
 assert.equal((await verifyListing(forged)).status,'verified')
 await assert.rejects(decideListing({...await local('site'),revision:999}),/changed/)
 await approve('back',{rotation:179.5,brightness:1.03,left:.03})
 await assert.rejects(approve('back'),/changed/)
 await assert.rejects(publishListing({...verified,confirmed:true}),/changed/)
 await assert.rejects(verifyListing(forged),/changed/)
 const after=await editableCard(ids.site)
 assert.equal(after.revision,source.revision)
 assert.equal(after.images.front.revision,null)
 assert.ok(after.images.back.revision)
 assert.notEqual(sha(await editorImageBytes(after,'back')),sha(back))
 assert.deepEqual((await ebayQueue()).cards.find(c=>c.id===ids.site).photoChecks,{front:true,back:true})
 await decideListing(await local('site'))
 const inv=async id=>(await inventoryLookup()).records.find(c=>c.publicId===id)
 assert.equal((await inv(ids.collection)).collection,'Personal collection')
 assert.equal((await inv(ids.hold)).listingTitle,title)
 assert.equal((await inv(ids.site)).listing.label,'Listed on eetee.cards')
 assert.equal(published.length,0)
 assert.ok(!(await ebayQueue()).cards.some(c=>[ids.site,ids.collection,ids.hold].includes(c.id)))
 await assert.rejects(reserveStorefront({physicalIds:[ids.hold],lines:[{id:ids.hold,cents:1249}]}))
 await decideListing(await local('reopened',ids.hold))
 assert.equal((await ebayQueue()).cards.find(c=>c.id===ids.hold).title,title)
 for(const kind of ['both','auction','ebay']){
  const cardId=ids[kind],d=await loadListing(cardId,'ebay')
  const data={...d.draft.data,title,includeStorefront:kind==='both',price:12.49,
   checks:{identity:true,images:true,copy:true,attributes:true,terms:true},
   ...(kind==='auction'?{price:.99,format:'auction',startMode:'scheduled',startAt:'2099-01-02T02:00:00.000Z',bestOfferEnabled:true}:{})}
  const saved=await saveListing({cardId,sourceRevision:d.sourceRevision,revision:0,data})
  const checked=await verifyListing(saved)
  await assert.rejects(publishListing({...checked,confirmed:false}))
  const receipt=await publishListing({...checked,confirmed:true})
  assert.equal(receipt.status,'published')
  assert.ok(calls.at(-1).xml.includes('<Title>Jared Goff COLOR MATCH &amp; FIRST ON PRINT</Title>'))
  if(kind==='auction')assert.ok(calls.at(-1).xml.includes('<BestOfferEnabled>true'))
  await publishListing({...checked,confirmed:true})
 }
 assert.equal(published.length,3)
 const visible=(await shopCatalog()).cards.cards.filter(c=>Object.values(ids).includes(c.id))
 assert.equal(visible.length,2)
 assert.ok(visible.every(c=>!('notes' in c)&&c.priceCents===1249&&c.title===title))
 assert.ok(visible.find(c=>c.id===ids.both)?.ebayItem)
 const active=mergeActive({listings:published},await readyProducts(db,await decisions(db)))
 assert.equal(active.listings.length,4)
 assert.equal(active.listings.filter(c=>c.location==='eBay + eetee.cards').length,1)
 assert.equal((await ebayQueue()).cards.length,3)
 const lot=await local('teamlot',ids.flag)
 const callsBefore=calls.length
 await assert.rejects(decideListing({...lot,price:0}),/amount/)
 await assert.rejects(decideListing({...lot,revision:100,price:1}),/changed/)
 const savedLot=await decideListing(lot)
 assert.equal(savedLot.team,'Detroit Lions')
 assert.equal(savedLot.price,1)
 assert.equal(calls.length,callsBefore)
 assert.equal((await inv(ids.flag)).listing.label,'Team Lots')
 assert.equal((await inv(ids.flag)).listingType,'Bundle')
 assert.equal((await inv(ids.flag)).captureReview.disposition,'Bundle')
 assert.equal((await inv(ids.flag)).captureReview.ask,1)
 assert.equal((await inv(ids.flag)).decision.price_cents,100)
 await assert.rejects(decideListing(lot))
 assert(!(await ebayQueue()).cards.some(c=>c.id===ids.flag))
 assert(!(await shopCatalog()).cards.cards.some(c=>c.id===ids.flag))
 await assert.rejects(reserveStorefront({physicalIds:[ids.flag],lines:[{id:ids.flag,cents:100}]}))
 const other=await local('teamlot',ids.price)
 assert.equal((await decideListing({...other,price:3.25})).price,3.25)
 assert.equal((await inv(ids.price)).askingPrice,3.25)
 // A small inventory preview can slip past the prepared-photo dimension table.
 const tiny=await sharp(jpeg).resize({height:360}).jpeg().toBuffer()
 async function replacePhoto(bytes){
  await db.execute({sql:"UPDATE inventory_lookup_images SET data=?,hash=? WHERE copy_id='test-locked' AND side='front'",args:[bytes.toString('base64'),sha(bytes)]})
  await db.execute({sql:"UPDATE inventory_lookup_copies SET data=json_set(data,'$.images.front',?) WHERE copy_id='test-locked'",args:[sha(bytes)]})
 }
 await db.execute({sql:"DELETE FROM storefront_copy_locks WHERE copy_id=?",args:[ids.locked]})
 await replacePhoto(tiny)
 assert.deepEqual((await ebayQueue()).flagged.find(c=>c.id===ids.locked).checks.small,['front'])
 await replacePhoto(jpeg)
 const {enqueue,returnToReady}=await import('../lib/readyJobs.mjs')
 const {publicationRequest}=await import('../lib/readyPublication.mjs')
 const {processReadyBatch}=await import('../lib/listingStore.js')
 const {initialTerms}=await import('../lib/readyTerms.mjs')
 simulate=true
 async function submit(ack=[]){
  const c=(await ebayQueue()).cards.find(c=>c.id===ids.locked)
  const input=publicationRequest(c,{...initialTerms(c),title:'Second copy',bin:'6.49'},ack)
  const n=calls.length
  const {batch}=await enqueue(db,{confirmed:true,items:[input]})
  assert.equal(calls.length,n)
  assert.ok(!(await ebayQueue()).cards.some(c=>c.id===ids.locked))
  return (await processReadyBatch(batch)).summary[0]
 }
 const duplicate=await submit()
 assert.equal(duplicate.state,'duplicate',duplicate.message)
 assert.equal(duplicate.matches[0].id,'123456789012')
 charge=true
 const blocked=await submit(duplicate.matches)
 assert.equal(blocked.state,'fee',blocked.message)
 assert.equal(published.length,3)
 const flagged=(await ebayQueue()).flagged.find(c=>c.id===ids.locked)
 assert.equal(flagged.action,'publication')
 await returnToReady(db,flagged)
 charge=false
 const allowed=await submit(duplicate.matches)
 assert.equal(allowed.state,'done',allowed.message)
 assert.equal(published.length,4)
 db.close()
})
