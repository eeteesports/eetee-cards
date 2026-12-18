import { commitmentScope, readCommitments } from './ebayCommitments.mjs'

export const migrationId = 'ebay-modern'
export const migrationScopes = [
  'https://api.ebay.com/oauth/api_scope', // GetUser, to verify the account
  commitmentScope,
  // eBay rejects commerce.feedback.readonly for this keyset. Only GET is used.
  'https://api.ebay.com/oauth/api_scope/commerce.feedback',
  'https://api.ebay.com/oauth/api_scope/sell.listing',
].join(' ')

export function sellerIdentity(user) {
  if (!user?.UserID || !user.UserID.trim()) throw Error('Missing eBay seller identity')
  return user.UserID.trim()
}

export async function feedbackPage(token, user, offset = 0, request = fetch) {
  const params = new URLSearchParams({
    user_id: user, feedback_type: 'FEEDBACK_RECEIVED', filter: 'role:BUYER,showAutomatedFeedback:true',
    limit: '200', offset: String(offset), sort: 'TIME',
  })
  const response = await request('https://api.ebay.com/commerce/feedback/v1/feedback?' + params, {
    headers: { Authorization: 'Bearer ' + token, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' },
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw Error('eBay feedback access failed')
  const body = await response.json()
  const page = body.pagination
  const entries = body.feedbackEntries ?? (page?.total === 0 ? [] : null)
  if (body.errors?.length || !Array.isArray(entries) || page?.offset !== offset ||
      page.count !== entries.length || !Number.isInteger(page.total) || page.total < offset + entries.length ||
      Boolean(page.next) !== (offset + entries.length < page.total) || (page.next && entries.length !== 200))
    throw Error('Invalid eBay feedback page')
  return { entries, total: page.total, more: !!page.next }
}

// The existing production grant remains untouched even if consent or either probe fails.
export async function verifyMigrationGrant(token, getUser, now = Date.now()) {
  const current = sellerIdentity(await getUser())
  if (sellerIdentity(await getUser(token)) !== current) throw Error('Different eBay seller')
  const from = new Date(now - 86400000).toISOString()
  await Promise.all([readCommitments(token, from, new Date(now).toISOString()), feedbackPage(token, current)])
}

export async function migrationGrant(db, env = process.env) {
  const row = (await db.execute({sql: 'SELECT * FROM ebay_auth WHERE id=?', args: [migrationId]})).rows[0]
  if (!row?.refresh_token) return null
  if (row.access_token && Date.parse(row.access_token_expires_at) > Date.now()+300000) return row.access_token
  const response = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), cache: 'no-store',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic '+Buffer.from(env.EBAY_APP_ID+':'+env.EBAY_CERT_ID).toString('base64') },
    body: new URLSearchParams({grant_type:'refresh_token', refresh_token:row.refresh_token}),
  })
  if (!response.ok) throw Error('eBay migration authorization failed')
  const data = await response.json()
  if (!data.access_token || !(data.expires_in > 0)) throw Error('Invalid eBay migration authorization')
  const saved = await db.execute({
    sql: "UPDATE ebay_auth SET access_token=?,access_token_expires_at=?,updated_at=datetime('now') WHERE id=? AND refresh_token=?",
    args:[data.access_token, new Date(Date.now()+data.expires_in*1000).toISOString(), migrationId, row.refresh_token],
  })
  if (!saved.rowsAffected) throw Error('eBay migration authorization changed')
  return data.access_token
}
