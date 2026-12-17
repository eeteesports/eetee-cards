import {isPersonalCollection} from './collectionScope.mjs'
import {applyPublicEdit} from './cardEdits.mjs'

export const team = 'San Francisco 49ers'
const matches = names => [names].flat().some(name => String(name).split('/').some(part => part.trim().toLowerCase() === team.toLowerCase()))
const cents = dollars => Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : null

// Older seller SKUs from the Heritage and football mixed publication manifests.
const legacySkus = {'6ea495a579647c6e':'ETH26-p0001-0013','519d9ba0be29261a':'ET-20261117-FBMIX-17'}
const featured = {
  'san-francisco-49ers-01':['Brock Purdy','Joe Montana','Jerry Rice'],
  'san-francisco-49ers-02':['Steve Young','Christian McCaffrey','George Kittle'],
  'san-francisco-49ers-03':['Terrell Owens','Brock Purdy','Patrick Willis'],
}
const sellerOnlyLots = new Set(['san-francisco-49ers-01','san-francisco-49ers-02','san-francisco-49ers-03'])
// The Nov 22 iPad asking price is still saved locally. The Dec 15 listing ended unsold.
const savedAsks = {'545e9682c33607ef':499}

export function selectOffers({rows, catalog, bundles, reservations, listings, evidence, locks, reviews, now = Date.now()}) {
  const bySku = new Map(), byItem = new Map(), auctions = []
  for (const item of listings) {
    if (!/^\d+$/.test(item.id) || Date.parse(item.endAt) <= now) continue
    byItem.set(item.id, item)
    if (item.sku) bySku.set(item.sku.toLowerCase(), item)
    if (item.format === 'Auction' && /\b49ers\b/i.test(item.title)) auctions.push({id:item.id, title:item.title})
  }
  const singles = new Map(), members = new Map()
  const originals = new Map(catalog.map(c => [c.id,c]))
  const assigned = new Map(bundles.flatMap(b => b.cards.map(c => [c.id,c])))
  for (const row of rows) {
    const copy = JSON.parse(row.data), id = copy.publicId
    const edit = row.edits ? {data:JSON.parse(row.edits)} : null
    const original = assigned.get(id) || originals.get(id)
    const facts = {...original,...copy,...edit?.data}
    const review = reviews.get(row.copy_id)
    const card = applyPublicEdit({
      player:copy.player,brand:copy.brand,set:copy.set,number:copy.number,family:copy.family,
      parallel:copy.parallel,serial:copy.serial,rookie:copy.rookie,
      ...original,id,teams:copy.teams,year:original?.year || copy.season,
    },edit)
    const listingType = facts.listingType || facts.listing_type
    const excluded = [listingType,facts.disposition,facts.sellingDisposition,facts.selling_disposition,review?.disposition]
      .some(v => /^(hold|not[ _-]?for[ _-]?sale|sold|gifted|reserved)$/i.test(v))
    const statuses = [locks.get(id),locks.get(row.copy_id)].filter(Boolean)
    const proof = evidence.get(id)
    if (!id || !matches(card.teams) || !card.player || card.player === 'Unidentified card' ||
        copy.ownership !== 'owned' || isPersonalCollection(facts) || facts.forSale === false || excluded ||
        ['sold','scheduled','ended','withdrawn'].includes(copy.marketplaceStatus) ||
        statuses.some(s => s !== 'marketplace') || review?.issue || row.image_issue ||
        (proof && !['active','listed'].includes(proof.state)) ||
        (row.status && !['draft','verified','published'].includes(row.status))) continue
    if (row.revision_id && original) card.front = '/api/card-images/'+id+'/front?v='+encodeURIComponent(row.revision_id)
    const offer = byItem.get(String(row.item_id || proof?.item_id)) ||
      [id,row.copy_id,legacySkus[id]].filter(Boolean).flatMap(key => [key,'ET-'+key,'eetee-'+key])
        .map(key => bySku.get(key.toLowerCase())).find(Boolean)
    // A named lot owns its copies even when an older single listing still exists.
    if (assigned.has(id)) {
      const knownOverlap = id === 'b89e63b40b787632' && offer?.id === '920164388590'
      if (!statuses.length && !row.status && !proof && (!offer || knownOverlap)) members.set(id,card)
      continue
    }
    if (listingType === 'Bundle' || review?.disposition === 'Bundle') continue
    if (offer && (offer.format !== 'Buy It Now' || offer.currency !== 'USD')) continue
    const published = row.status === 'published'
    if (!offer && (statuses.length || proof || copy.marketplaceStatus === 'active' || published || legacySkus[id])) continue
    if (offer?.id === '920219150275' && !edit?.data?.parallel) card.parallel = 'Topps Logo Refractor'
    // Ready saves a fixed price before eBay publication. Estimates and starting bids are private.
    const draft = row.draft && JSON.parse(row.draft)
    if (!offer && draft && (draft.format !== 'fixed' || draft.startMode === 'scheduled')) continue
    const confirmed = draft && (row.status === 'verified' || draft.priceSource === 'Buy It Now price confirmed in Ready' ||
      ['images','identity','copy','attributes','terms'].every(k => draft.checks?.[k] === true))
    const amount = offer ? cents(offer.price) : confirmed ? cents(draft.price) :
      cents(facts.askingPrice ?? facts.asking_price_usd) ?? savedAsks[id] ?? original?.priceCents ??
      (listingType === 'Single' ? original?.binPriceCents : null)
    if (!Number.isSafeInteger(amount) || amount <= 0) continue
    if (!card.front && copy.images?.front) card.thumbnail = [row.source_id,row.copy_id]
    singles.set(id,{...card,cents:amount,ebay:offer?.id})
  }
  const lots = []
  for (const bundle of bundles) {
    if (bundle.team !== team || reservations.soldBundles?.some(b => b.id === bundle.id) ||
        !bundle.cards.every(c => members.has(c.id))) continue
    const offer = bySku.get('et-tl-'+bundle.id)
    // A current fixed-price relisting supersedes the old auction reservation.
    if (!offer && (reservations.bundles.includes(bundle.id) || sellerOnlyLots.has(bundle.id))) continue
    if (offer && (offer.format !== 'Buy It Now' || offer.currency !== 'USD')) continue
    const amount = cents(offer ? offer.price : bundle.price)
    if (amount) lots.push({id:bundle.id,title:'49ers Lot #'+Number(bundle.id.split('-').at(-1)),
      featured:featured[bundle.id],cents:amount,ebay:offer?.id,cards:bundle.cards.map(c => members.get(c.id))})
  }
  return {bundles:lots,auctions,singles:[...singles.values()].sort((a,b) => b.cents-a.cents || a.player.localeCompare(b.player) || a.id.localeCompare(b.id))}
}
