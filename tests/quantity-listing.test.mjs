import test from 'node:test'
import assert from 'node:assert/strict'
import {eligibleCapture,candidates,exactItem,revision,confirmed,soldMembers} from '../lib/quantityListing.mjs'
const metadata={player:'Pat Jones',number:'396',brand:'Topps Chrome',year:'2026',sport:'Football',teams:['Tennessee Titans'],set:'Topps Chrome',family:'',rookie:true,parallel:'',graded:false,autograph:false,memorabilia:false}
const capture={hasInventory:true,disposition:'Single',reference:'official',identity:{pair:true,finish:'base'}}
const card={ownership:'owned',photoHashes:{front:'a',back:'b'},metadata,capture}
const photos=['a','b','c','d','e','f'].map(x=>'https://i.ebayimg.com/'+x)
const listing={ItemID:'1234567890',SKU:'eetee-0123456789abcdef',Title:'2026 Topps Chrome Pat Jones #396 RC Tennessee Titans',Quantity:'1',Currency:'USD',
 SellingStatus:{ListingStatus:'Active',CurrentPrice:{'#text':'2.49','@_currencyID':'USD'},QuantitySold:'0'},
 Description:'<div><p>Images shown are of the exact card you will receive, no stock photography used.</p></div>',
 ListingType:'FixedPriceItem',PrimaryCategory:{CategoryID:'261328'},ConditionID:'4000',ConditionDescriptors:{ConditionDescriptor:{Value:'400010'}},
 PictureDetails:{PictureURL:photos.slice(0,2)},ItemSpecifics:{NameValueList:Object.entries({'Player/Athlete':'Pat Jones','Card Number':'396',Team:'Tennessee Titans',Sport:'Football',Season:'2026',Manufacturer:'Topps',Set:'2026 Topps Chrome',Features:'Rookie',Autographed:'No'}).map(([Name,Value])=>({Name,Value}))}}
test('only checked, known, eligible physical cards can bypass Ready',()=>{
 assert(eligibleCapture(card))
 for(const changes of [{ownership:'pending'},{decision:{kind:'hold'}},{photoHashes:{front:'a'}},{capture:{...capture,issue:'verify'}},{capture:{...capture,disposition:'Bundle'}}])assert(!eligibleCapture({...card,...changes}))
 for(const changes of [{serial:'1/5'},{printRun:99},{condition:'Good'},{autograph:true},{graded:true},{memorabilia:null},{rookie:null},{parallel:'Wave'}])assert(!eligibleCapture({...card,metadata:{...metadata,...changes}}))
})
test('title only shortlists and exact item specifics distinguish similar copies',()=>{
 const active={title:listing.Title,format:'Buy It Now'}
 assert.deepEqual(candidates(metadata,[active,{...active,scheduled:true},{...active,format:'Auction'}]),[active])
 assert(exactItem(listing,metadata))
 for(const change of [{number:'39'},{year:'2025'},{teams:['Atlanta Falcons']},{parallel:'X-Fractor'},{family:'Instinct'},{rookie:false},{brand:'Panini'},{set:'Topps Finest'}])assert(!exactItem(listing,{...metadata,...change}))
 for(const change of [{Title:listing.Title+' Gold'},{ListingType:'Chinese'},{SKU:'ET-TL-1'},{Quantity:'0'},{Variations:{}},{ConditionID:'2750'},{Description:'Crease on the front'}])assert(!exactItem({...listing,...change},metadata))
})
test('append checked pairs once, omit sold copies and preserve terms',()=>{
 const plan=revision(listing,['a'],['a'],'b',photos.slice(2,4))
 assert.equal(plan.quantity,2)
 assert.deepEqual(plan.gallery,photos.slice(0,4))
 assert.doesNotMatch(plan.xml,/StartPrice|SellerProfiles|Title/)
 assert.throws(()=>revision(listing,['a'],['a'],'a',photos.slice(2,4)))
 assert.throws(()=>revision(listing,['a'],[],'b',photos.slice(2,4)))
 const after={...listing,Description:plan.description,Quantity:'2',PictureDetails:{PictureURL:plan.gallery}}
 assert(confirmed(after,listing,plan))
 assert(!confirmed({...after,Quantity:'1'},listing,plan))
 assert(!confirmed({...after,PictureDetails:listing.PictureDetails},listing,plan))
 assert.equal(revision(after,['a','b'],['a','b'],'c',photos.slice(4)).quantity,3)
 const sold={...after,SellingStatus:{...after.SellingStatus,QuantitySold:'1'}}
 const next=revision(sold,['a','b'],['b'],'c',photos.slice(4))
 assert.deepEqual(next.gallery,photos.slice(2))
 assert.equal(next.quantity,2)
})
test('sale allocates exactly the ordered copies and never takes another reservation',()=>{
 const item=listing.ItemID,sku=listing.SKU
 const line={quantity:1,sku,legacyItemId:item},mapping={copies:'["a","b"]',sku,item_id:item}
 const inventory=['b','a'].map(copy_id=>({copy_id,lock:'marketplace',receiptItem:item,card:{ownership:'owned'}}))
 assert.deepEqual(soldMembers({...line,quantity:2},inventory,mapping),inventory.slice().reverse())
 assert.deepEqual(soldMembers(line,inventory,mapping),[inventory[1]])
 inventory[1].lock='sold'
 assert.deepEqual(soldMembers(line,inventory,mapping),[inventory[0]])
 assert.deepEqual(soldMembers({...line,quantity:2},inventory,mapping),[])
 assert.deepEqual(soldMembers({...line,sku:'other'},inventory,mapping),[])
 inventory[0].receiptItem='other'
 assert.deepEqual(soldMembers(line,inventory,mapping),[])
})

test('worker reserves before revision, commits one receipt, and cannot resend on timeout',async t=>{
 const {registerHooks}=await import('node:module')
 const {createClient}=await import('@libsql/client')
 const {default:sharp}=await import('sharp')
 const {mkdtempSync,rmSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const root=mkdtempSync(tmpdir()+'/eetee-quantity-')
 t.after(()=>rmSync(root,{force:true,recursive:true}))
 const img=await sharp({create:{width:600,height:800,channels:3,background:'white'}}).jpeg().toBuffer()
 const data=source=>'data:text/javascript,'+encodeURIComponent(source)
 const hook=registerHooks({resolve(spec,context,next){
  if(!context.parentURL?.endsWith('/combineCaptures.js'))return next(spec,context)
  const stub={
   'server-only':'export default true',
   './listingStore':'export const loadListing=async()=>globalThis.fixture.draft,assertAvailable=async()=>{},checkedBytes=async()=>globalThis.fixture.img',
   './listingEbay':'export const tradingCall=(...args)=>globalThis.fixture.api(...args),activeSellerListings=async()=>globalThis.fixture.active,hostedImage=async()=>globalThis.fixture.pics.shift()',
  }[spec]
  return stub?{shortCircuit:true,url:data(stub)}:next(spec,context)
 }})
 t.after(()=>{hook.deregister();delete globalThis.fixture})
 const {combineCaptures}=await import('../lib/combineCaptures.js')
 const {decisionSchema}=await import('../lib/readyDecisions.mjs')
 for(const timeout of [false,true]){
  const db=createClient({url:'file:'+root+'/'+timeout+'.sqlite'})
  t.after(()=>db.close())
  const qa={versions:{front:{verified:true},back:{verified:true}}}
  const review={...capture,sessionId:'batch',photoQA:qa}
  const id='0123456789abcdef',fresh='0123456789abcdee'
  const copy={publicId:fresh,ownership:'owned',images:{front:'a',back:'b'}}
  const images=Object.fromEntries(['front','back'].map(side=>[side,{source:'lookup:'+side,sourceHash:copy.images[side]}]))
  const current={...card,id:fresh,revision:0,images,lookup:{id:'new',source:'web-capture'},capture:review,copyId:'new',isLookup:true}
  await db.batch([decisionSchema,
   'CREATE TABLE capture_quantity_checks(card_id TEXT PRIMARY KEY,copy_id TEXT,session_id TEXT,status TEXT,next_at INTEGER,attempts INTEGER,item_id TEXT,updated_at INTEGER)',
   'CREATE TABLE storefront_card_edits(card_id TEXT,revision INTEGER)',
   'CREATE TABLE storefront_image_current(image_key TEXT,revision_id TEXT)',
   'CREATE TABLE capture_recognition_jobs(session_id TEXT,copy_id TEXT,status TEXT,data TEXT)',
   'CREATE TABLE storefront_copy_locks(copy_id TEXT PRIMARY KEY,order_id TEXT,status TEXT)',
   'CREATE TABLE ebay_cloud_listings(item_id TEXT PRIMARY KEY,sku TEXT,kind TEXT,copies TEXT,verified_at TEXT)',
   'CREATE TABLE marketplace_listing_drafts(id TEXT PRIMARY KEY,card_id TEXT UNIQUE,marketplace TEXT,data TEXT,status TEXT,revision INTEGER,source_revision TEXT,verified TEXT,result TEXT,updated_at INTEGER)',
   'CREATE TABLE inventory_lookup_copies(source_id TEXT,copy_id TEXT,data TEXT)',
   {sql:"INSERT INTO capture_quantity_checks VALUES(?,'new','batch','waiting',0,0,NULL,0)",args:[fresh]},
   {sql:"INSERT INTO capture_recognition_jobs VALUES('batch','new','complete',?)",args:[JSON.stringify(review)]},
   {sql:"INSERT INTO inventory_lookup_copies VALUES('web-capture','new',?),('web-capture','old',?)",args:[JSON.stringify(copy),JSON.stringify({...copy,publicId:id})]},
   {sql:"INSERT INTO storefront_copy_locks VALUES(?,'listing:old','marketplace')",args:[id]},
   {sql:"INSERT INTO marketplace_listing_drafts VALUES('old',?,'ebay','{}','published',1,'v',NULL,?,0)",args:[id,JSON.stringify({itemId:listing.ItemID})]},
   {sql:"INSERT INTO ready_decisions VALUES(?,'both',249,1,'old')",args:[id]}
  ],'write')
  let revisions=0
  const plan=revision(listing,['old'],['old'],'new',photos.slice(2,4))
  globalThis.fixture={draft:{card:current,draft:{data:{}},sourceRevision:'version'},pics:photos.slice(2,4),img,
   active:{listings:[{sku:listing.SKU,id:listing.ItemID,title:listing.Title,format:'Buy It Now'}]},
   async api(name,xml){
    if(name==='GetItem')return {Item:revisions?{...listing,Description:plan.description,Quantity:'2',PictureDetails:{PictureURL:plan.gallery}}:listing}
    assert.equal(name,'ReviseFixedPriceItem')
    assert.equal(xml,plan.xml)
    assert.equal((await db.execute("SELECT count(*) n FROM storefront_copy_locks")).rows[0].n,2)
    revisions++
    if(timeout)throw Error('Timeout')
    return {ItemID:listing.ItemID}
   }}
  assert.equal(await combineCaptures(db,Date.now()+30000),timeout?0:1)
  assert.equal(await combineCaptures(db,Date.now()+30000),0)
  assert.equal(revisions,1)
  const [saved]=(await db.execute("SELECT * FROM marketplace_listing_drafts WHERE id<>'old'")).rows
  assert.equal(saved.status,timeout?'uncertain':'published')
  assert.equal(JSON.parse(saved.data).price,2.49)
  if(!timeout)assert.deepEqual(JSON.parse(saved.result).copyIds,['old','new'])
 }
})
