import { createHash } from 'node:crypto'
import { XMLParser } from 'fast-xml-parser'
import { createInput, revisionInput } from './ebayListingValidation.mjs'

const parser = new XMLParser({parseTagValue:false,trimValues:false})
// For comparisons only. A historical receipt does not establish current availability.
export function replayDraft(row) {
  const d=JSON.parse(row.data), saved=JSON.parse(row.verified)
  const xml=parser.parse(saved.xml).Item
  const members=saved.members || [row.card_id]
  const pictures=xml.PictureDetails.PictureURL
  if (Number(xml.Quantity)!==members.length) throw Error('Copy count mismatch')
  if (xml.ItemID) {
    if (xml.ItemID!==row.itemId) throw Error('Revision ID mismatch')
    return revisionInput(xml.ItemID,{members,quantity:members.length,description:xml.Description,gallery:pictures})
  }
  // Each copy can have its own draft. The listing SKU belongs to the first
  // gallery member, even when replaying a later member's receipt.
  const publicIds=members.map(id=>createHash('sha256').update(id).digest('hex').slice(0,16))
  const grouped=members.length>1
  if(grouped && !publicIds.includes(row.card_id))throw Error('Unknown gallery member')
  const input=createInput(d,{id:grouped?publicIds[0]:row.card_id,uuid:xml.UUID || row.id,pictures,members,
    bestOfferEnabled:xml.BestOfferDetails.BestOfferEnabled==='true'})
  if (input.sku!==xml.SKU || input.product.title!==xml.Title || d.price!==Number(xml.StartPrice)) throw Error('Terms mismatch')
  if (input.product.description!==xml.Description) throw Error('Description mismatch')
  return input
}
