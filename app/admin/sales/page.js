import { migrationGrant } from '@/lib/ebayMigration.mjs'
import { readCommitments } from '@/lib/ebayCommitments.mjs'
import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { getTurso } from '@/lib/db'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'eBay Sales · eetee.cards', robots: { index: false, follow: false } }

const DAY = 86400000
const formatDate = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York',
})
const panel = 'rounded-xl border border-slate-700 bg-slate-900 p-4 sm:p-5'
const action = 'inline-flex items-center rounded-lg border border-slate-600 px-3 py-2 font-semibold text-slate-100 hover:bg-slate-700'
const filters = [['ship', 'To ship'], ['pending', 'Awaiting payment'], ['recent', 'Last 30 days'], ['review', 'Inventory review'], ['all', 'All orders']]
const textStatus = {
  sold: 'Matched to inventory',
  'sold in Holiday inventory': 'Matched to Holiday inventory',
  'already excluded from legacy inventory': 'Already removed from legacy inventory',
  'payment exception': 'Refund or payment review',
  'conflicting inventory record': 'Conflicting inventory record',
  'needs copy match': 'Needs an exact copy match',
  unmatched: 'No inventory link found',
}

function label(state) {
  return state ? state.toLowerCase().replaceAll('_', ' ').replace(/^./, char => char.toUpperCase()) : 'Unknown'
}

function canShip(order) {
  return ['PAID', 'PARTIALLY_REFUNDED'].includes(order.payment) &&
    order.cancellation === 'NONE_REQUESTED' && order.fulfillment !== 'FULFILLED'
}

function needsReview(order) {
  return order.lines.some(line => line.inventoryPending ||
    ['unmatched', 'payment exception', 'needs copy match', 'conflicting inventory record'].includes(line.status))
}

function carrierUrl(entry) {
  const code = entry.carrier?.toUpperCase()
  if (!entry.tracking || /^ESUS/i.test(entry.tracking)) return null
  const tracking = encodeURIComponent(entry.tracking)
  if (code === 'USPS') return 'https://tools.usps.com/go/TrackConfirmAction?tLabels=' + tracking
  if (code === 'UPS') return 'https://www.ups.com/track?tracknum=' + tracking
  if (code === 'FEDEX') return 'https://www.fedex.com/fedextrack/?trknbr=' + tracking
  return null
}

function Order({ order }) {
  const id = encodeURIComponent(order.id)
  const amount = order.currency && Number.isFinite(order.total)
    ? new Intl.NumberFormat('en-US', { style: 'currency', currency: order.currency }).format(order.total)
    : null
  const packages = order.packages.filter(entry => entry.tracking)
  return (
    <article className={panel}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Order {order.id}</h2>
          <p className="text-sm text-slate-300">{formatDate.format(new Date(order.created))} ET · {label(order.payment)} · {label(order.fulfillment)}{amount && ' · ' + amount}</p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          {canShip(order) && <a className={action} href={'https://www.ebay.com/lbr/go?t=' + id}>Buy shipping label on eBay</a>}
          <a className={action} href={'https://www.ebay.com/mesh/ord/details?mode=SH&orderid=' + id}>View eBay order</a>
        </div>
      </div>
      <ul className="mt-4 divide-y divide-slate-700">
        {order.lines.map((line, index) => (
          <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
            <span>{line.quantity > 1 && line.quantity + ' × '}{line.title}</span>
            <span className={'text-sm ' + (line.inventoryPending ? 'text-amber-300' : 'text-slate-300')}>
              {line.inventoryPending ? line.inventoryPending + ' copies need an inventory check' : textStatus[line.status] || label(line.status)}
              {!!line.copyCount && !line.inventoryPending && ' · ' + line.copyCount + (line.copyCount === 1 ? ' card' : ' cards')}
            </span>
          </li>
        ))}
      </ul>
      {!!packages.length && <ul className="mt-2 space-y-1 text-sm text-slate-300" aria-label="Tracking">
        {packages.map((entry, index) => {
          const link = carrierUrl(entry)
          const name = (entry.carrier || 'Tracking') + ' ' + entry.tracking
          return <li key={entry.id || index}>{link ? <a className="text-sky-300 underline" href={link}>{name}</a> : name}</li>
        })}
      </ul>}
      {order.fulfillment === 'FULFILLED' && !packages.length &&
        <p className="mt-2 text-sm text-slate-300">{order.trackingChecked ? 'eBay supplied no tracking number.' : 'Tracking lookup pending.'}</p>}
    </article>
  )
}

async function PendingPurchases({orders}) {
  let purchases
  let failed = false
  try {
    const token = await migrationGrant(getTurso())
    const now = Date.now()
    if (token) purchases = await readCommitments(token, new Date(now-89.999*DAY).toISOString(), new Date(now).toISOString())
  } catch { failed = true }
  if (!purchases) return <section className={panel}>
    <h2 className="text-lg font-bold">Unpaid purchases {failed ? 'could not be checked' : 'need eBay permission'}</h2>
    <p className="mb-4 mt-2">Check Seller Hub while this view is unavailable. Paid sales continue to sync separately.</p>
    <p className="mb-4 text-sm text-slate-300">Connect the same eBay seller to read unpaid purchases and feedback and test listing changes. eBay grants permission to manage feedback and listings. This connection only reads data and validates listings. It cannot publish through this workflow.</p>
    <a className={action} href="/api/ebay/connect?migration=1">{failed ? 'Reconnect' : 'Connect'} eBay for API checks</a>
  </section>
  const titles = new Map(orders.flatMap(order => order.lines.map(line => [line.item, line.title])))
  return <section className={panel}>
    <h2 className="text-lg font-bold">Awaiting payment · {purchases.length}</h2>
    <p className="my-2 text-slate-300">Open commitments created in the past 90 days. Hold these cards until a paid order arrives.</p>
    <ul className="divide-y divide-slate-700">{purchases.map(purchase => <li key={purchase.id} className="py-3">
      <a className="underline" href={'https://www.ebay.com/itm/'+purchase.item}>{purchase.quantity} × {titles.get(purchase.item) || purchase.sku || 'Listing '+purchase.item}</a>
      <p className="text-sm text-slate-300">{formatDate.format(new Date(purchase.created))} ET · {purchase.locked ? 'Payment in progress' : 'Unpaid'} · {purchase.item}</p>
    </li>)}</ul>
  </section>
}

export default async function SalesPage({ searchParams }) {
  if (!await getServerSession(authOptions)) redirect('/login?callbackUrl=/admin/sales')
  const params = await searchParams
  const filter = filters.some(([key]) => key === params?.view) ? params.view : 'recent'
  let snapshot
  let failed = false
  try {
    const db = getTurso()
    const available = await db.execute("SELECT 1 FROM sqlite_master WHERE name='ebay_sales_workspace'")
    if (available.rows.length) {
      const row = (await db.execute('SELECT data FROM ebay_sales_workspace WHERE id=1')).rows[0]
      if (row) snapshot = JSON.parse(row.data)
    }
  } catch {
    failed = true
  }
  const now = Date.now()
  const stale = snapshot && now - Date.parse(snapshot.checkedAt) > 36 * 3600000
  const orders = (snapshot?.orders || []).slice().sort((a, b) => b.created.localeCompare(a.created))
  const filtered = orders.filter(order => {
    if (filter === 'ship') return canShip(order)
    if (filter === 'review') return needsReview(order)
    if (filter === 'recent') return now - Date.parse(order.created) < 30 * DAY
    return true
  })
  return (
    <section className="mx-auto max-w-5xl space-y-4 p-4 text-slate-100 sm:p-6">
      <header className={panel}>
        <h1 className="text-3xl font-bold">eBay Sales</h1>
        <p className="mt-2 text-slate-300">
          {snapshot ? 'Last successful orders and inventory sync (nightly) ' + formatDate.format(new Date(snapshot.checkedAt)) + ' ET'
            : failed ? 'Sales could not load. Refresh to retry.' : 'Waiting for the first successful eBay sync.'}
        </p>
        {stale && <p className="mt-2 text-amber-300" role="status">Sync is behind. New sales and changes may be missing.</p>}
        {!!snapshot?.inventoryConflicts && <p className="mt-2 text-amber-300">{snapshot.inventoryConflicts} physical copies need an inventory check.</p>}
        <nav className="mt-4 flex flex-wrap gap-2 text-sm" aria-label="eBay order filters">
          {filters.map(([key, name]) => <a key={key} className={action + (key === filter ? ' bg-slate-700' : '')}
            aria-current={key === filter ? 'page' : undefined} href={'?view=' + key}>{name}</a>)}
          <a className={action} href="/admin/inventory">Inventory</a>
        </nav>
      </header>
      {filter === 'pending' ? <PendingPurchases orders={orders} /> : <>
      {snapshot && <p className="text-sm text-slate-300">{filtered.length} {filtered.length === 1 ? 'order' : 'orders'}</p>}
      {filtered.map(order => <Order key={order.id} order={order} />)}
      </>}
    </section>
  )
}
