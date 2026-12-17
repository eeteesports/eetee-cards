import {decisions} from '@/lib/readyDecisions.mjs'
import sharp from 'sharp'
import PublicShop from '@/components/PublicShop'
import {isPersonalCollection} from '@/lib/collectionScope.mjs'
import {getTurso} from '@/lib/db'
import {shopCatalog} from '@/lib/storefrontOrders'

export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'eetee.cards · Team sets & sports cards',
  description: 'Shop curated team sets or individual sports cards. Browse the 50¢ and $1 bins, search the full collection, and bid on current eBay auctions.',
}

const DAY = 86400000

function rankHighlights(cards, now) {
  const candidates = cards.flatMap(card => {
    const added = Date.parse(card.created)
    if ((!card.front && !card.photoRef) || !card.player || !card.sport || !(added >= now - 45 * DAY && added <= now)) return []
    const run = Number(card.printRun || String(card.serial || '').match(/\/(\d+)$/)?.[1])
    const rarity = run > 0 ? (run <= 25 ? 7 : run <= 99 ? 4 : 1) : 0
    const value = Math.min(8, Math.log2(1 + (card.priceCents || 0) / 500) * 2)
    const score = value + rarity + (card.autograph ? 7 : 0) + (card.graded ? 5 : 0) + (card.memorabilia ? 2 : 0) + 3 * (1 - (now - added) / (45 * DAY))
    return [{card, added, run, score}]
  }).sort((a, b) => b.score - a.score || b.added - a.added || a.card.id.localeCompare(b.card.id))

  const selected = []
  const sports = new Set()
  const identities = new Set()
  for (const requireNewSport of [true, false]) {
    for (const candidate of candidates) {
      const {card} = candidate
      const sport = card.sport.trim().toLowerCase()
      const identity = [sport, card.player, card.year, card.brand, card.set, card.number, card.parallel, card.grader, card.grade].join('|').toLowerCase()
      if (identities.has(identity) || (requireNewSport && sports.has(sport))) continue
      selected.push(candidate)
      sports.add(sport)
      identities.add(identity)
      if (selected.length === 6) return selected
    }
  }
  return selected
}

async function RecentlyAdded({cards}) {
  const now = Date.now()
  let highlights
  try {
    const db = getTurso()
    const choices=await decisions(db)
    const catalog = new Map(cards.map(card => [card.id, card]))
    const result = await db.execute({
      sql: `SELECT c.source_id, c.copy_id, c.data, e.data AS edits,
          EXISTS(SELECT 1 FROM inventory_lookup_images i WHERE i.source_id = c.source_id AND i.copy_id = c.copy_id AND i.side = 'front') AS hasPhoto
        FROM inventory_lookup_copies c
        LEFT JOIN storefront_copy_locks l ON l.copy_id = json_extract(c.data, '$.publicId')
        LEFT JOIN storefront_card_edits e ON e.card_id = json_extract(c.data, '$.publicId')
        WHERE json_extract(c.data, '$.ownership') = 'owned'
          AND json_extract(c.data, '$.created') >= ?
          AND COALESCE(json_extract(c.data, '$.marketplaceStatus'), '') NOT IN ('sold', 'gifted', 'traded', 'removed')
          AND COALESCE(l.status, '') NOT IN ('sold', 'gifted')`,
      args: [new Date(now - 45 * DAY).toISOString().slice(0, 10)],
    })
    const candidates = result.rows.flatMap(row => {
      const copy = JSON.parse(row.data)
      if (!copy.publicId || choices.has(copy.publicId) && !catalog.has(copy.publicId)) return []
      const listed = catalog.get(copy.publicId)
      const facts = {...copy, ...listed, ...(row.edits ? JSON.parse(row.edits) : {})}
      const disposition = String(facts.disposition || facts.sellingDisposition || facts.selling_disposition || '').toLowerCase()
      if (isPersonalCollection(facts) || ['hold', 'not for sale', 'not_for_sale'].includes(disposition) || /^(unidentified|unknown)\b/i.test(facts.player || '')) return []
      return [{
        ...facts,
        id: copy.publicId,
        year: facts.year || copy.season,
        created: copy.created,
        priceCents: Number(facts.value) > 0 ? Number(facts.value) * 100 : listed?.priceCents || 0,
        front: listed?.front,
        photoRef: row.hasPhoto ? [row.source_id, row.copy_id] : null,
      }]
    })
    const selected = rankHighlights(candidates, now)
    highlights = (await Promise.all(selected.map(async entry => {
      if (entry.card.front) return entry
      const photo = (await db.execute({
        sql: "SELECT data FROM inventory_lookup_images WHERE source_id = ? AND copy_id = ? AND side = 'front'",
        args: entry.card.photoRef,
      })).rows[0]
      if (!photo?.data) return null
      const image = await sharp(Buffer.from(photo.data, 'base64')).rotate()
        .resize({width: 300, height: 400, fit: 'inside', withoutEnlargement: true})
        .webp({quality: 78}).toBuffer().catch(() => null)
      return image ? {...entry, card: {...entry.card, front: 'data:image/webp;base64,' + image.toString('base64')}} : null
    }))).filter(Boolean)
  } catch {
    console.warn('Storefront recent inventory highlights unavailable.')
    return null
  }

  if (!highlights.length) return null

  return (
    <section className="mt-6 border-t border-[#283746] pt-5" aria-labelledby="recently-added-title">
      <h2 id="recently-added-title" className="mb-4 font-display text-[29px] font-semibold tracking-tight">Recently Added</h2>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {highlights.map(({card, run}) => {
          const features = [
            card.autograph && 'Autograph',
            run > 0 && (card.serial || '/' + run),
            card.graded && ([card.grader, card.grade].filter(Boolean).join(' ') || 'Graded'),
          ].filter(Boolean)
          return (
            <li key={card.id} className="overflow-hidden rounded-lg border border-[#283e52] bg-[#121c27]">
              <div className="aspect-[4/5] bg-[#080e15] p-3">
                <img className="h-full w-full object-contain" src={card.front} alt={card.player + ' card front'} loading="lazy" />
              </div>
              <div className="p-3">
                <p className="text-xs text-[#9cd1fa]">{card.sport}</p>
                <h3 className="mt-1 text-sm font-semibold">{card.player}</h3>
                <p className="mt-1 text-xs text-slate-300">{[card.year, card.brand, card.set, card.parallel].filter(Boolean).join(' ')}</p>
                {features.length > 0 && <p className="mt-2 text-xs text-[#9cd1fa]">{features.join(' · ')}</p>}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export default async function Home() {
  const {teams, cards} = await shopCatalog()
  return <PublicShop teams={teams} bins={cards} recentlyAdded={<RecentlyAdded cards={cards.cards} />} />
}
