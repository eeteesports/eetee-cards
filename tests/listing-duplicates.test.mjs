import assert from 'node:assert/strict'
import {test} from 'node:test'
import {exactListingConflicts} from '../lib/listingDuplicates.mjs'

const title = '2026 Topps Chrome Fernando Mendoza RC #151 Blue Refractor 07/150'
const item = (ItemID,Title,SKU) => ({ItemID,Title,SKU})

test('same player and year do not match a different product, card number, finish, or serial',()=>{
 const listings=[
  item('1',title.replace('Topps Chrome','Bowman Chrome')),
  item('2',title.replace('#151','#152')),
  item('3',title.replace('Blue','Aqua')),
  item('4',title.replace('07/150','08/150')),
  item('5',title.replace('07/150','150/07'))
 ]
 assert.deepEqual(exactListingConflicts(listings,title,'web','copy'),[])
})
test('same full title can be acknowledged, while an exact copy SKU cannot',()=>{
 const equivalent='Blue Refractor 2026 Topps Chrome Fernando Mendoza #151 Rookie 07/150'
 const listings=[item('1',equivalent),item('2','Title was rewritten','eetee-copy'),item('3',title,'other')]
 assert.deepEqual(exactListingConflicts(listings,title,'web','copy',['2','3']),[
  {id:'2',title:'Title was rewritten',sameCopy:true},{id:'1',title:equivalent,sameCopy:false}
 ])
})
