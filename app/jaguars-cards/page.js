import TeamOffers from '@/components/TeamOffers'
import {getTurso} from '@/lib/db'
import catalog from '@/lib/publicCatalog'
import teams from '@/data/team-bundles.json'
import reservations from '@/data/marketplace-reservations.json'
import {applyPublicEdit} from '@/lib/cardEdits.mjs'
import {isPersonalCollection} from '@/lib/collectionScope.mjs'

export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'Jacksonville Jaguars Cards | eetee.cards',
  description: 'Browse Jacksonville Jaguars team bundles and singles from eetee.cards.',
  robots: {index: false, follow: false},
}

const team = 'Jacksonville Jaguars'
const teamKey = team.toLowerCase()
const isJaguars = card => [card.teams].flat().some(name => typeof name === 'string' && name.trim().toLowerCase() === teamKey)
const toCents = dollars => Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : null
// Exact-copy listings verified in Seller Hub on December 5. Newer publication
// records take precedence. These cover listings created outside this app.
const sellerListings = {
  '09fc1db785862793': [9900, '920164378426'],
  'e54986fab2c69f2d': [3499, '920219150291'],
  '12c798062b6dfaa5': [2499, '920156627693'],
  '043c7487e4e018a8': [799, '920216001172'],
  '6a8e04d30f0d97d4': [599, '920154580331'],
  '750850bd856c289e': [399, '920170201302'],
  '9005a0806b20c374': [349, '920219150271', 'Hot Pink X-Fractor'],
  '6c3ce262e06fe2c4': [299, '920219150270', 'Blue Hyper'],
  '7dfbe1e88cd31d19': [299, '920219150269'],
  'b734db9b31ea52ea': [249, '920219150304'],
  'd56c3d90e7da2200': [199, '920219150277'],
  'ff1faa422d594906': [149, '920154612972'],
}
// Exact Tuten patch autographs shown by request, without a public asking price.
const offerOnlyIds = ['4c561d16fb0e2f50', '1a4be600ae295442', '4b7085277e0dfd6b']
const savedAsks = {'60c445e64067d541': 249}
const bundleListings = {
  'jacksonville-jaguars-01': [2500, '920157750753'],
  'jacksonville-jaguars-02': [2500, '920157750854'],
}

async function jaguarsInventory() {
  const db = getTurso()
  const tables = new Set((await db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")).rows.map(row => row.name))
  if (!tables.has('inventory_lookup_copies')) throw Error('Inventory mirror unavailable')
  const hasEdits = tables.has('storefront_card_edits')
  const editedTeam = hasEdits ? `OR EXISTS (
    SELECT 1 FROM storefront_card_edits e, json_each(e.data, '$.teams') t
    WHERE e.card_id = json_extract(c.data, '$.publicId') AND lower(trim(t.value)) = ?
  )` : ''
  const [copies, locks, edits, drafts] = await Promise.all([
    db.execute({
      sql: `SELECT c.source_id, c.copy_id, c.data FROM inventory_lookup_copies c
        WHERE EXISTS (SELECT 1 FROM json_each(c.data, '$.teams') WHERE lower(trim(value)) = ?) ${editedTeam}`,
      args: hasEdits ? [teamKey, teamKey] : [teamKey],
    }),
    tables.has('storefront_copy_locks') ? db.execute('SELECT copy_id, status FROM storefront_copy_locks') : {rows: []},
    hasEdits ? db.execute('SELECT card_id, data FROM storefront_card_edits') : {rows: []},
    tables.has('marketplace_listing_drafts') ? db.execute("SELECT card_id, status, data, result FROM marketplace_listing_drafts WHERE marketplace = 'ebay'") : {rows: []},
  ])
  const locked = new Map(locks.rows.map(row => [row.copy_id, row.status]))
  const edited = new Map(edits.rows.map(row => [row.card_id, {data: JSON.parse(row.data)}]))
  const draftsByCopy = new Map(drafts.rows.map(row => [row.card_id, row]))
  const publicCards = new Map(catalog.cards.map(card => [card.id, card]))
  const teamBundles = teams.bundles.filter(bundle => bundle.team === team)
  const bundleCards = new Map(teams.bundles.flatMap(bundle => bundle.cards.map(card => [card.id, {card, bundle}])))
  const unavailableBundles = new Set([...reservations.bundles, ...(reservations.soldBundles || []).map(bundle => bundle.id)])
  const singles = new Map()
  const offerOnly = new Map()
  const eligibleBundleCards = new Map()

  for (const row of copies.rows) {
    const copy = JSON.parse(row.data)
    const id = copy.publicId
    if (!id || copy.ownership !== 'owned' || ['scheduled', 'sold'].includes(copy.marketplaceStatus)) continue
    const statuses = [locked.get(id), locked.get(row.copy_id)].filter(Boolean)
    if (statuses.some(status => status !== 'marketplace')) continue
    const assigned = bundleCards.get(id)
    const original = assigned?.card || publicCards.get(id)
    const edit = edited.get(id)
    const facts = {...original, ...copy, ...edit?.data}
    const listingType = facts.listingType ?? facts.listing_type
    const disposition = String(facts.disposition || facts.sellingDisposition || facts.selling_disposition || listingType || '').toLowerCase()
    if (isPersonalCollection(facts) || ['hold', 'not for sale', 'not_for_sale'].includes(disposition) || facts.forSale === false) continue
    const card = applyPublicEdit({...copy, ...original, id, teams: copy.teams, year: original?.year || copy.season}, edit)
    if (!card.player || card.player === 'Unidentified card') continue
    const thumbnail = !original?.front && copy.images?.front ? [row.source_id, row.copy_id] : null

    const draft = draftsByCopy.get(id)
    if (['publishing', 'uncertain', 'withdrawn', 'ended', 'sold'].includes(draft?.status)) continue
    const listing = draft?.status === 'published' ? JSON.parse(draft.data) : null
    const result = listing && draft.result ? JSON.parse(draft.result) : null
    const currentListing = listing?.format === 'fixed' && /^\d+$/.test(String(result?.itemId ?? ''))
      ? [toCents(listing.price), String(result.itemId)] : null

    if (assigned) {
      if (assigned.bundle.team === team && !listing && (!statuses.length || bundleListings[assigned.bundle.id])) {
        eligibleBundleCards.set(id, {...card, thumbnail})
      }
      continue
    }

    if (!isJaguars(card) || listing && !currentListing || listingType === 'Bundle') continue
    if (offerOnlyIds.includes(id)) {
      offerOnly.set(id, {...card, thumbnail})
      continue
    }
    const offer = currentListing || sellerListings[id]
    if ((statuses.length || copy.marketplaceStatus === 'active') && !offer) continue
    const cents = offer?.[0] ?? toCents(facts.askingPrice ?? facts.asking_price_usd)
      ?? savedAsks[id] ?? original?.priceCents
      ?? (listingType === 'Single' ? original?.binPriceCents : null)
    if (!Number.isSafeInteger(cents) || cents <= 0) continue
    singles.set(id, {...card, parallel: offer?.[2] || card.parallel, cents, ebay: offer?.[1], thumbnail})
  }

  const bundles = teamBundles
    .filter(bundle => !unavailableBundles.has(bundle.id) && bundle.cards.every(card => eligibleBundleCards.has(card.id)))
    .map(bundle => ({
      id: bundle.id,
      title: 'Jaguars Bundle #' + Number(bundle.id.split('-').at(-1)),
      cents: bundleListings[bundle.id]?.[0] ?? toCents(bundle.price),
      ebay: bundleListings[bundle.id]?.[1],
      cards: bundle.cards.map(card => eligibleBundleCards.get(card.id)),
    }))

  const needPhotos = [...singles.values(), ...offerOnly.values()].filter(card => card.thumbnail)
  if (needPhotos.length && tables.has('inventory_lookup_images')) {
    const placeholders = needPhotos.map(() => '(?, ?)').join(', ')
    const photos = await db.execute({
      sql: `SELECT source_id, copy_id, data FROM inventory_lookup_images
        WHERE side = 'front' AND (source_id, copy_id) IN (VALUES ${placeholders})`,
      args: needPhotos.flatMap(card => card.thumbnail),
    })
    const fronts = new Map(photos.rows.map(row => [JSON.stringify([row.source_id, row.copy_id]), row.data]))
    for (const card of needPhotos) {
      const data = fronts.get(JSON.stringify(card.thumbnail))
      if (data) card.front = 'data:image/jpeg;base64,' + data
    }
  }

  return {
    bundles,
    offerOnly: offerOnlyIds.filter(id => offerOnly.has(id)).map(id => offerOnly.get(id)),
    singles: [...singles.values()].sort((a, b) => b.cents - a.cents || a.player.localeCompare(b.player) || a.id.localeCompare(b.id)),
  }
}

export default async function JaguarsPage() {
  let inventory
  try {
    inventory = await jaguarsInventory()
  } catch (error) {
    console.error('Jaguars catalog unavailable', error.code || error.name)
  }
  return <TeamOffers team={team} nickname="Jaguars" logo="/team-logos/jacksonville-jaguars.png"
    featuredPlayers={['Trevor Lawrence', 'Travis Hunter', 'Brian Thomas Jr.']} inventory={inventory} />
}
