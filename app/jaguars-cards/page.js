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
const currency = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2})
const price = cents => currency.format(cents / 100)
const toCents = dollars => Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : null
const ebayLink = item => 'https://www.ebay.com/itm/' + item
const ask = (subject, body) => 'mailto:eeteecards@gmail.com?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body)
const saleButton = 'inline-flex items-center justify-center rounded-lg bg-gold-300 px-4 py-2.5 text-sm font-semibold text-navy-950 hover:bg-gold-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-300'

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

function cardDescription(card) {
  const set = [card.year, card.brand && !card.set?.toLowerCase().includes(card.brand.toLowerCase()) ? card.brand : null, card.set].filter(Boolean).join(' ')
  const finish = [card.family && !/^base( card)?$/i.test(card.family) ? card.family : null, card.parallel, card.number ? '#' + card.number : null, card.serial].filter(Boolean)
  return [set, ...finish].filter(Boolean).join(' · ')
}

function Cards({cards, priced = false, offers = false}) {
  return <ul className={priced || offers ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-5' : 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4'}>
    {cards.map(card => <li key={card.id} className="flex flex-col overflow-hidden rounded-xl border border-navy-600 bg-navy-800">
      <div className="flex aspect-[4/5] items-center justify-center bg-navy-950 p-2 sm:p-3">
        {card.front ? <img className="h-full w-full object-contain" loading="lazy" decoding="async" src={card.front} alt={card.player + ' card front'} /> : <span className="text-sm text-navy-200">Photo on request</span>}
      </div>
      <div className="flex grow flex-col gap-1 p-3">
        <h3 className="font-display font-semibold leading-tight">{card.player}</h3>
        <p className="text-sm leading-snug text-navy-100">{cardDescription(card)}</p>
        {card.rookie && <p className="text-sm font-medium text-gold-200">Rookie card</p>}
        {offers && <a className="mt-auto pt-2 text-sm font-semibold text-royal-200 underline underline-offset-4 hover:text-white"
          href={ask(team + ' card offer', 'Hi Evan, I would like to make an offer on ' + card.player + ' · ' + cardDescription(card))}
          aria-label={'Make an offer on ' + card.player + ' · ' + cardDescription(card)}>Make an offer</a>}
        {priced && <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
          <strong className="text-gold-300">{price(card.cents)}</strong>
          <a className="text-sm font-semibold text-royal-200 underline underline-offset-4 hover:text-white" href={card.ebay ? ebayLink(card.ebay) : ask(team + ' single', 'Hi Evan, is this card available? ' + card.player + ' · ' + cardDescription(card) + ' · ' + price(card.cents))} aria-label={(card.ebay ? 'View on eBay: ' : 'Ask about ') + card.player + ' · ' + cardDescription(card)}>{card.ebay ? 'eBay' : 'Ask'}</a>
        </div>}
      </div>
    </li>)}
  </ul>
}

function Bundle({bundle}) {
  const {id, title, cents, cards, ebay} = bundle
  const featured = ['Trevor Lawrence', 'Travis Hunter', 'Brian Thomas Jr.'].map(player => cards.find(card => card.player === player && card.front)).filter(Boolean)
  const picks = [...new Set([...featured, ...cards.filter(card => card.front)])].slice(0, 3)
  const amount = cents === null ? 'Ask for price' : price(cents)
  return <article id={id} className="scroll-mt-6 rounded-2xl border border-navy-600 bg-navy-800 p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="font-display text-xl font-bold">{title}</h3>
        <p className="mt-1 text-navy-100">{cards.length} cards · {amount}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <a className={saleButton} href={ask(title, 'Hi Evan, is the ' + cards.length + '-card ' + title + ' still available?')}>Ask about this bundle</a>
        {ebay && <a href={ebayLink(ebay)} className="text-sm font-semibold text-royal-200 underline underline-offset-4">eBay</a>}
      </div>
    </div>
    <div className="mt-4 grid grid-cols-3 gap-2" aria-label="Cards from this bundle">
      {picks.map(card => <img key={card.id} src={card.front} alt={card.player + ' card front'} loading="lazy" className="aspect-[4/5] w-full rounded-lg bg-navy-950 object-contain p-2" />)}
    </div>
    <details className="mt-4">
      <summary className="cursor-pointer py-2 font-semibold text-royal-100">See all {cards.length} cards</summary>
      <div className="mt-3"><Cards cards={cards} /></div>
    </details>
  </article>
}

export default async function JaguarsPage() {
  let inventory
  try {
    inventory = await jaguarsInventory()
  } catch (error) {
    console.error('Jaguars catalog unavailable', error.code || error.name)
  }
  const {singles = [], bundles = [], offerOnly = []} = inventory || {}
  return <div className="min-h-screen bg-navy-950 text-navy-50">
    <header className="border-b border-navy-600 bg-navy-900">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12">
        <div className="flex items-center gap-4">
          <img src="/team-logos/jacksonville-jaguars.png" alt="" width="64" height="64" className="h-14 w-14 object-contain sm:h-16 sm:w-16" />
          <h1 className="font-display text-4xl font-bold tracking-tight sm:text-6xl">Jacksonville Jaguars Cards</h1>
        </div>
        <p className="mt-4 max-w-xl text-base text-navy-100">Reply to my Marketplace message or email me to confirm availability and arrange pickup or shipping.</p>
        {inventory && <nav aria-label="On this page" className="mt-5 flex flex-wrap gap-x-5 gap-y-2 font-semibold text-gold-200">
          <a href="#bundles" className="underline underline-offset-4">Team bundles ({bundles.length})</a>
          <a href="#singles" className="underline underline-offset-4">Singles ({singles.length + offerOnly.length})</a>
        </nav>}
      </div>
    </header>
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-8">
      {inventory ? <>
        <section id="bundles" className="scroll-mt-6">
          <h2 className="mb-4 font-display text-2xl font-bold">Team bundles</h2>
          {bundles.length ? <div className="grid items-start gap-4 md:grid-cols-2">
            {bundles.map(bundle => <Bundle key={bundle.id} bundle={bundle} />)}
          </div> : <p>No Jaguars team bundles are currently available.</p>}
        </section>
        <section id="singles" className="scroll-mt-6">
          <h2 className="mb-4 font-display text-2xl font-bold">Singles</h2>
          {offerOnly.length > 0 && <div className="mb-8">
            <h3 className="font-display text-xl font-semibold">On hold</h3>
            <p className="mb-3 mt-1 text-sm text-navy-100">I’m open to strong offers on these cards.</p>
            <Cards cards={offerOnly} offers />
          </div>}
          {singles.length > 0 && offerOnly.length > 0 && <h3 className="mb-3 font-display text-xl font-semibold">Priced singles</h3>}
          {singles.length ? <Cards cards={singles} priced /> : <p>No priced Jaguars singles are currently available.</p>}
        </section>
      </> : <p>Inventory is temporarily unavailable. <a className="underline" href={ask(team + ' cards', 'Hi Evan, what Jaguars cards are available?')}>Ask about Jaguars cards</a>.</p>}
      <footer className="border-t border-navy-600 pt-4 text-sm text-navy-100"><a href="/" className="underline underline-offset-4">eetee.cards</a></footer>
    </div>
  </div>
}
