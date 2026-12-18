// Server-side, read-only. Item commitments are never orders or inventory allocations.
export const commitmentScope = 'https://api.ebay.com/oauth/api_scope/sell.commitment.read'
export const commitmentQuery = `query PendingPurchases($input: ItemCommitmentsInput!) {
  itemCommitments {
    sellerItemCommitments(input: $input) {
      pagination { nextCursor }
      itemCommitments {
        itemCommitmentId createdAt state { __typename }
        order { orderId }
        lineItem { quantity itemSku { sellerSku } item { itemId itemIdRestReference } }
        totals { committedTotal { original { value currency } } }
      }
    }
  }
}`

export function commitmentInput(from, to, cursor) {
  if (cursor) return { itemCommitmentsPage: { pageCursor: cursor, maxPageSize: 200 } }
  return { itemCommitmentsFirstPage: {
    maxPageSize: 200,
    filter: {
      dateRange: { dateType: 'CREATED', dateTimeRange: { startDateTime: from, endDateTime: to } },
      filter: { includeActive: true, includeLocked: true },
      sort: { sortField: 'CREATED_AT', sortOrder: 'DESC' },
    },
  } }
}

function normalize(row) {
  const line = row?.lineItem
  const reference = line?.item?.itemIdRestReference
  const item = reference ? /^v1\|(\d+)\|\d+$/.exec(reference)?.[1] : line?.item?.itemId
  const state = row?.state?.__typename
  if (!row?.itemCommitmentId || !Number.isFinite(Date.parse(row.createdAt)) ||
      !/^\d+$/.test(item || '') || !Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
      !['ItemCommitmentActive', 'ItemCommitmentLocked'].includes(state) || row.order != null)
    throw Error('Invalid eBay commitment')
  const amount = row.totals?.committedTotal?.original
  return { id: row.itemCommitmentId, created: row.createdAt, item, quantity: line.quantity,
    sku: line.itemSku?.sellerSku || null, locked: state === 'ItemCommitmentLocked',
    amount: amount?.value != null && Number.isFinite(Number(amount.value)) ? Number(amount.value) : null,
    currency: amount?.currency || null }
}

export async function readCommitments(token, from, to, request = fetch) {
  const result = new Map()
  const cursors = new Set()
  let cursor
  do {
    const response = await request('https://graphqlapi.ebay.com/graphql', {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' },
      body: JSON.stringify({ query: commitmentQuery, variables: { input: commitmentInput(from, to, cursor) } }),
    })
    const body = await response.json().catch(() => null)
    const page = body?.data?.itemCommitments?.sellerItemCommitments
    if (!response.ok || body?.errors?.length || !Array.isArray(page?.itemCommitments) ||
        !Object.hasOwn(page?.pagination || {}, 'nextCursor')) {
      const denied = [401,403].includes(response.status) || body?.errors?.some(e => /authoriz|scope|permission|forbidden/i.test(e.message))
      throw Object.assign(Error('eBay commitment lookup failed'), { status: response.status, denied: !!denied })
    }
    for (const row of page.itemCommitments) {
      const item = normalize(row)
      if (result.has(item.id)) throw Error('Duplicate eBay commitment')
      result.set(item.id, item)
    }
    cursor = page.pagination.nextCursor
    if (cursor != null && (typeof cursor !== 'string' || !cursor || cursors.has(cursor) || cursors.size >= 49))
      throw Error('Invalid eBay commitment pagination')
    cursors.add(cursor)
  } while (cursor)
  return [...result.values()]
}
