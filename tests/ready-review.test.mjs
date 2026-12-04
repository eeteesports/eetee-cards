import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mergeReadyEdits,readyPriceEvidence} from '../lib/readyReview.mjs'
import {aggregateDestinations, lineCardCount, states} from '../lib/salesRollup.mjs'

test('changing a selected asking price preserves supported attributes and adjusts default shipping',()=>{
 const draft={title:'Original',price:19.99,format:'fixed',shippingProfileId:'271539890012',package:{weightOz:2},attributes:{'Player/Athlete':'Player',Sport:'Hockey'},duplicateAcknowledged:['123456789012']}
 const changed=mergeReadyEdits(draft,{title:'New',price:25,attributes:{'Parallel/Variety':'Silver',Sport:'Baseball'}},true)
 assert.equal(changed.attributes.Sport,'Hockey')
 assert.equal(changed.attributes['Parallel/Variety'],'Silver')
 assert.equal(changed.shippingProfileId,'271651693012')
 assert.equal(changed.package.weightOz,5)
 assert.deepEqual(changed.duplicateAcknowledged,[])
 assert.ok(Object.values(changed.checks).every(Boolean))
 assert.equal(readyPriceEvidence(null).level,'low')
 assert.equal(readyPriceEvidence(4).level,'medium')
 assert.equal(readyPriceEvidence(4,'Verified','https://www.cardladder.com/card/example').level,'high')
})

test('sales count bundle cards separately from orders and US state goals exclude DC',()=>{
 assert.deepEqual(lineCardCount({title:'Chicago Bears 31 Card Team Lot #2',quantity:2}),{cards:62,unmeasured:0})
 assert.deepEqual(lineCardCount({title:'Chicago Bears Team Lot #2',quantity:1}),{cards:0,unmeasured:1})
 assert.equal(states.length,50)
 assert.equal(new Set(states.map(row=>row[0])).size,50)
 const map=aggregateDestinations([
  {country:'US',state:'Virginia',paid:true},
  {country:'US',state:'DC',paid:true},
  {country:'GB',paid:true},
  {country:'CA',paid:true,canceled:true}
 ])
 assert.deepEqual(map.byState,{VA:1,DC:1})
 assert.deepEqual(map.byContinent,{'North America':2,Europe:1})
})
