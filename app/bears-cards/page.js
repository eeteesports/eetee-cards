import {getTurso} from '@/lib/db'
import catalog from '@/lib/publicCatalog'
import teams from '@/data/team-bundles.json'
import {cardEditMap, applyPublicEdit} from '@/lib/cardEdits.mjs'
import {isPersonalCollection} from '@/lib/collectionScope.mjs'

export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'Chicago Bears Cards | eetee.cards',
  description: 'Browse Chicago Bears singles and team bundles from eetee.cards.',
  robots: {index: false, follow: false},
}

const team = 'Chicago Bears'
const recoveredLot = 'chicago-bears-01'
const soldLot = 'chicago-bears-02'
// 2026 Topps Holiday Football Zavion Thomas #167 base, assigned to Bundle #1.
const bundleOneAddition = '1df81fb3681ceb01'
const isBears = card => card.teams?.some(name => name.trim().toLowerCase() === 'chicago bears')
const currency = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2})
const price = cents => currency.format(cents / 100)
const singlePriceFloor = 200
const bundleSize = 30
const bundlePrice = count => Math.min(2500, Math.round(count * 25 / 30) * 100)
const choice = (subject, body) => 'mailto:eeteecards@gmail.com?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body)
const saleButton = 'inline-flex items-center justify-center rounded-lg bg-gold-300 px-4 py-2.5 text-sm font-semibold text-navy-950 hover:bg-gold-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-300'

// The older lot ended unsold. These eBay records identify exact copies pulled
// from that lot or offered singly, as of the December 4 seller readback.
const ebaySingles = {
  '83252079f86dfec5': [249, '920164375238'],
  '9879c6e6f77b31ac': [199, '920164375799'],
  '232cc37223580fa0': [149, '920154610381'],
  '11beae4f2a93f46b': [449, '920170201870'],
  '601bfa190d63d87b': [449, '920170202841'],
  'cec41c55a7b51b38': [249, '920170204599'],
  '9e8c0a8ff430613e': [199, '920173503238'],
}
// Saved local asking prices not present in the public storefront or eBay.
const otherAskingPrices = {'7fe90b375ff55858': 699, 'b249fba3169e0bc9': 599}

async function bearsInventory() {
  const db = getTurso()
  const tables = new Set((await db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")).rows.map(row => row.name))
  if (!tables.has('inventory_lookup_copies')) throw Error('Inventory mirror unavailable')
  const editedTeam = tables.has('storefront_card_edits') ? `OR EXISTS (
    SELECT 1 FROM storefront_card_edits e, json_each(e.data, '$.teams') t
    WHERE e.card_id = json_extract(inventory_lookup_copies.data, '$.publicId')
      AND lower(trim(t.value)) = 'chicago bears'
  )` : ''
  const [copies, locks, edits] = await Promise.all([
    db.execute(`SELECT source_id, copy_id, data FROM inventory_lookup_copies
      WHERE EXISTS (SELECT 1 FROM json_each(data, '$.teams') WHERE lower(trim(value)) = 'chicago bears')
      ${editedTeam}`),
    tables.has('storefront_copy_locks') ? db.execute('SELECT copy_id, status FROM storefront_copy_locks') : {rows: []},
    cardEditMap(db),
  ])
  const blocked = new Map(locks.rows.map(row => [row.copy_id, row.status]))
  const publicCards = new Map(catalog.cards.map(card => [card.id, card]))
  const bearsLots = teams.bundles.filter(bundle => bundle.team === team)
  const lotCards = new Map(bearsLots.flatMap(bundle => bundle.cards.map(card => [card.id, {...card, lot: bundle.id}])))
  const sellable = new Map()

  for (const row of copies.rows) {
    const copy = JSON.parse(row.data)
    const id = copy.publicId
    if (!id || copy.ownership !== 'owned' || copy.marketplaceStatus === 'scheduled') continue
    const status = blocked.get(id) ?? blocked.get(row.copy_id)
    if (status && !(status === 'marketplace' && ebaySingles[id])) continue
    const published = publicCards.get(id)
    const assigned = lotCards.get(id)
    if (assigned?.lot === soldLot) continue
    const original = published || assigned
    const edit = edits.get(id)
    if (isPersonalCollection({...original, ...copy, ...edit?.data})) continue
    const card = applyPublicEdit({...copy, ...original, id, year: original?.year || copy.season}, edit)
    if (!isBears({...card, teams: card.teams || copy.teams}) || !card.player || card.player === 'Unidentified card') continue
    const ebay = ebaySingles[id]
    const cents = ebay?.[0] ?? original?.priceCents ?? original?.binPriceCents ?? otherAskingPrices[id] ?? null
    sellable.set(id, {
      id, player: card.player, year: card.year, brand: card.brand, set: card.set, number: card.number,
      family: card.family, parallel: card.parallel, rookie: card.rookie === true,
      front: original?.front, cents, ebay: ebay?.[1],
      lot: assigned?.lot === recoveredLot || id === bundleOneAddition ? recoveredLot : null,
      thumbnail: !original?.front && copy.images?.front ? [row.source_id, row.copy_id] : null,
    })
  }

  const needPhotos = [...sellable.values()].filter(card => card.thumbnail)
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
  const sorted = [...sellable.values()].sort((a, b) => a.player.localeCompare(b.player) || String(b.year).localeCompare(String(a.year)))
  const bundleCards = sorted.filter(card => (card.cents ?? 0) <= singlePriceFloor)
  const loose = bundleCards.filter(card => !card.lot)
  const extraBundles = []
  for (let index = 0; index < loose.length; index += bundleSize) {
    extraBundles.push(loose.slice(index, index + bundleSize))
  }
  return {
    singles: sorted.filter(card => card.cents > singlePriceFloor),
    lot: bundleCards.filter(card => card.lot === recoveredLot),
    extraBundles,
  }
}

function cardDescription(card) {
  const set = [card.year, card.brand && !card.set?.toLowerCase().includes(card.brand.toLowerCase()) ? card.brand : null, card.set].filter(Boolean).join(' ')
  const finish = [card.family && !/^base( card)?$/i.test(card.family) ? card.family : null, card.parallel, card.number ? '#' + card.number : null].filter(Boolean).join(' · ')
  return [set, finish].filter(Boolean).join(' · ')
}

function Cards({cards, priced = false}) {
  return <ul className={priced ? "grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-5" : "grid grid-cols-2 gap-3"}>
    {cards.map(card => <li key={card.id} className="flex flex-col overflow-hidden rounded-xl border border-navy-600 bg-navy-800">
      <div className="flex aspect-[4/5] items-center justify-center bg-navy-950 p-2 sm:p-3">
        {card.front ? <img className="h-full w-full object-contain" loading="lazy" decoding="async" src={card.front} alt={card.player + ' card front'} /> : <span className="text-sm text-navy-200">Photo on request</span>}
      </div>
      <div className="flex grow flex-col gap-1 p-3">
        <h3 className="font-display font-semibold leading-tight">{card.player}</h3>
        <p className="text-sm leading-snug text-navy-100">{cardDescription(card)}</p>
        {card.rookie && <p className="text-sm font-medium text-gold-200">Rookie card</p>}
        {priced && <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
          <strong className="text-gold-300">{price(card.cents)}</strong>
          <a className="text-sm font-semibold text-royal-200 underline underline-offset-4 hover:text-white" href={card.ebay ? 'https://www.ebay.com/itm/' + card.ebay : choice('Chicago Bears single', 'Hi Evan, is this card available? ' + card.player + ' · ' + cardDescription(card) + ' · ' + price(card.cents))} aria-label={(card.ebay ? 'View on eBay: ' : 'Ask about ') + card.player}>{card.ebay ? 'eBay' : 'Ask'}</a>
        </div>}
      </div>
    </li>)}
  </ul>
}

function Bundle({cards, title, anchor, featured}) {
  if (!cards.length) return null
  const amount = price(bundlePrice(cards.length))
  const featuredCards = featured.map(name => cards.find(card => card.player === name && card.front)).filter(Boolean)
  const picks = [...new Set([...featuredCards, ...cards.filter(card => card.front)])].slice(0, 3)
  return <section id={anchor} className="scroll-mt-6 rounded-2xl border border-navy-600 bg-navy-800 p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="font-display text-2xl font-bold">{title}</h2>
        <p className="mt-1 text-navy-100">{cards.length} cards · {amount} for the bundle</p>
      </div>
      <a className={saleButton} href={choice(title, 'Hi Evan, is the ' + cards.length + '-card Bears bundle (' + amount + ') still available?')}>Ask about this bundle</a>
    </div>
    <div className="mt-4 grid grid-cols-3 gap-2" aria-label="Cards from this bundle">
      {picks.map(card => <img key={card.id} src={card.front} alt={card.player + ' card front'} loading="lazy" className="aspect-[4/5] w-full rounded-lg bg-navy-950 object-contain p-2" />)}
    </div>
    {cards.some(card => card.ebay) && <p className="mt-3 text-sm text-navy-100">Some cards are also listed on eBay. Please confirm bundle availability with me.</p>}
    <details className="mt-4">
      <summary className="cursor-pointer py-2 font-semibold text-royal-100">See all {cards.length} cards</summary>
      <div className="mt-3"><Cards cards={cards} /></div>
    </details>
  </section>
}

export default async function BearsPage() {
  let inventory
  try {
    inventory = await bearsInventory()
  } catch (error) {
    console.error('Bears catalog unavailable', error.code || error.name)
  }
  const {singles = [], lot = [], extraBundles = []} = inventory || {}
  return <div className="min-h-screen bg-navy-950 text-navy-50">
    <header className="border-b border-navy-600 bg-navy-900">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12">
        <div className="flex items-center gap-4">
          <img src="/team-logos/chicago-bears.png" alt="" width="64" height="64" className="h-14 w-14 object-contain sm:h-16 sm:w-16" />
          <h1 className="font-display text-4xl font-bold tracking-tight sm:text-6xl">Chicago Bears Cards</h1>
        </div>
        <p className="mt-4 max-w-xl text-base text-navy-100">Browse the bundles and singles below. Reply to my Marketplace message or email me to confirm availability and arrange pickup or shipping.</p>
        {inventory && <nav aria-label="On this page" className="mt-5 flex flex-wrap gap-x-5 gap-y-2 font-semibold text-gold-200">
          {lot.length > 0 && <a href="#team-lot" className="underline underline-offset-4">Bundle #1</a>}
          {extraBundles.length > 0 && <a href="#bears-bundle-1" className="underline underline-offset-4">More bundles</a>}
          {singles.length > 0 && <a href="#singles" className="underline underline-offset-4">Singles ({singles.length})</a>}
        </nav>}
      </div>
    </header>
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-8">
      {!inventory && <p>Inventory is temporarily unavailable. <a className="underline" href={choice('Chicago Bears cards', 'Hi Evan, what Bears cards are available?')}>Ask about Bears cards</a>.</p>}
      {inventory && !singles.length && !lot.length && !extraBundles.length && <p>No Bears cards are showing as available right now.</p>}
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <Bundle cards={lot} title="Bears Bundle #1" anchor="team-lot" featured={['Caleb Williams', 'Rome Odunze', 'Colston Loveland']} />
        {extraBundles.map((cards, index) => <Bundle key={index} cards={cards} title={cards.length < bundleSize ? 'Bears Mini-Bundle' : 'Bears Bundle #' + (index + 2)} anchor={'bears-bundle-' + (index + 1)} featured={['Brian Urlacher', 'William Perry', 'Colston Loveland']} />)}
      </div>
      {singles.length > 0 && <section id="singles" className="scroll-mt-6">
        <h2 className="mb-4 font-display text-2xl font-bold">Priced singles</h2>
        <Cards cards={singles} priced />
      </section>}
      <footer className="border-t border-navy-600 pt-4 text-sm text-navy-100"><a href="/" className="underline underline-offset-4">eetee.cards</a></footer>
    </div>
  </div>
}
