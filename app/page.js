import PublicShop from '@/components/PublicShop'
import {getTurso} from '@/lib/db'
import {shopCatalog} from '@/lib/storefrontOrders'

export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'eetee.cards · Team sets & sports cards',
  description: 'Shop curated team sets or individual sports cards. Browse the 50¢ and $1 bins, search the full collection, and bid on current eBay auctions.',
}

const DAY = 86400000

function rankHighlights(cards, additions, now) {
  const dates = new Map(additions.map(row => [row.id, Date.parse(row.addedAt)]))
  const candidates = cards.flatMap(card => {
    const added = dates.get(card.id)
    if (!card.front || !card.player || !card.sport || !(added >= now - 45 * DAY && added <= now)) return []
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
      const identity = card.listingId || card.id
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
  let additions
  try {
    const result = await getTurso().execute({
      sql: `SELECT json_extract(c.data, '$.publicId') AS id, MAX(json_extract(c.data, '$.created')) AS addedAt
        FROM inventory_lookup_copies c
        LEFT JOIN storefront_copy_locks l ON l.copy_id = json_extract(c.data, '$.publicId')
        WHERE json_extract(c.data, '$.ownership') = 'owned'
          AND json_extract(c.data, '$.created') >= ?
          AND COALESCE(l.status, '') NOT IN ('sold', 'gifted')
        GROUP BY 1`,
      args: [new Date(now - 45 * DAY).toISOString().slice(0, 10)],
    })
    additions = result.rows
  } catch {
    console.warn('Storefront recent inventory highlights unavailable.')
    return null
  }

  const highlights = rankHighlights(cards, additions, now)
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
