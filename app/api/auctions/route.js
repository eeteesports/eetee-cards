import {unstable_cache} from 'next/cache'
import {getToken} from '@/lib/ebay'
import {sellerToken, tradingCall} from '@/lib/listingEbay'
import {selectAuctions, EBAY_SELLER} from '@/lib/liveAuctions.mjs'

export const dynamic = 'force-dynamic'

async function browseAuctions() {
  const token = await getToken()
  const params = new URLSearchParams({
    category_ids: '64482',
    filter: 'sellers:{' + EBAY_SELLER + '},buyingOptions:{AUCTION}',
    sort: 'endingSoonest',
    limit: '50',
  })
  const response = await fetch('https://api.ebay.com/buy/browse/v1/item_summary/search?' + params, {
    headers: {Authorization: 'Bearer ' + token, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US'},
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw Error('eBay Browse unavailable')
  const result = await response.json()
  return selectAuctions(result.itemSummaries || [])
}

async function sellerAuctions() {
  const token = await sellerToken()
  async function activePage(page) {
    const pagination = '<EntriesPerPage>200</EntriesPerPage><PageNumber>' + page + '</PageNumber>'
    const response = await tradingCall('GetMyeBaySelling', '<ActiveList><Include>true</Include><Sort>TimeLeft</Sort><Pagination>' + pagination + '</Pagination></ActiveList>', {token})
    const block = response.ActiveList
    if (!block?.PaginationResult) throw Error('Seller active listings unavailable')
    return block
  }
  const first = await activePage(1)
  const pages = Number(first.PaginationResult.TotalNumberOfPages)
  if (!Number.isInteger(pages) || pages < 0 || pages > 30) throw Error('Invalid seller listing page count')
  const rest = await Promise.all(Array.from({length: Math.max(0, pages - 1)}, (_, index) => activePage(index + 2)))
  const ids = [...new Set([first, ...rest].flatMap(page => [page.ItemArray?.Item].flat())
    .filter(item => item?.ListingType === 'Chinese' && /^\d+$/.test(item.ItemID))
    .map(item => item.ItemID))].slice(0, 8)
  const details = await Promise.all(ids.map(async id => {
    const {Item: item} = await tradingCall('GetItem', '<ItemID>' + id + '</ItemID>', {token})
    if (!item || item.SellingStatus?.ListingStatus !== 'Active' || item.ListingType !== 'Chinese') return null
    const amount = item.SellingStatus.CurrentPrice
    const images = [item.PictureDetails?.PictureURL].flat()
    return {
      seller: {username: item.Seller?.UserID},
      buyingOptions: ['AUCTION'],
      legacyItemId: id,
      title: item.Title,
      itemEndDate: item.ListingDetails?.EndTime,
      itemWebUrl: 'https://www.ebay.com/itm/' + id,
      image: {imageUrl: images.find(url => /^https:\/\//.test(url)) || item.PictureDetails?.GalleryURL},
      currentBidPrice: {value: amount?.['#text'], currency: amount?.['@_currencyID']},
      bidCount: item.SellingStatus.BidCount == null ? null : Number(item.SellingStatus.BidCount),
    }
  }))
  const items = selectAuctions(details.filter(Boolean))
  if (details.some(Boolean) && !items.length) throw Error('Live seller auctions could not be displayed')
  return items
}

const readAuctions = unstable_cache(async () => {
  let items = await browseAuctions().catch(() => [])
  if (!items.length) items = await sellerAuctions()
  return {items, updatedAt: new Date().toISOString()}
}, ['public-ebay-auctions-v2'], {revalidate: 60})

export async function GET() {
  const headers = {'Cache-Control': 'no-store'}
  try {
    const feed = await readAuctions()
    const now = Date.now()
    if (now - Date.parse(feed.updatedAt) > 300000) throw Error('Auction feed stale')
    const items = feed.items.filter(item => Date.parse(item.endsAt) > now)
    // A cached auction can expire between refreshes. Avoid announcing an empty feed while the cache refreshes.
    if (!items.length && feed.items.length) throw Error('Auction feed is refreshing')
    return Response.json({...feed, items}, {headers})
  } catch {
    return Response.json({items: [], unavailable: true, updatedAt: null}, {status: 503, headers})
  }
}
