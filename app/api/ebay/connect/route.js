import { migrationScopes } from '@/lib/ebayMigration.mjs'
import { randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
// GET /api/ebay/connect — the "Connect eBay Account" button in the
// desktop app's Store Analytics opens this in a browser tab. It just
// redirects to eBay's own consent page; eBay redirects back to
// /api/ebay/callback once Evan approves. One-time — after this, the
// refresh token in ebay_auth keeps working without asking again.
const SCOPES = [
  'https://api.ebay.com/oauth/api_scope/sell.inventory',
  'https://api.ebay.com/oauth/api_scope/sell.fulfillment',
].join(' ')

export const dynamic = 'force-dynamic'

export async function GET(request) {
  if (!await getServerSession(authOptions)) return Response.redirect(new URL('/login?callbackUrl=' + encodeURIComponent(new URL(request.url).pathname + new URL(request.url).search), request.url))
  const { EBAY_APP_ID, EBAY_RUNAME } = process.env
  if (!EBAY_APP_ID || !EBAY_RUNAME) {
    return Response.json({ error: 'Missing EBAY_APP_ID or EBAY_RUNAME env var' }, { status: 500 })
  }

  const sales = new URL(request.url).searchParams.get('sales') === '1'
  const migration = new URL(request.url).searchParams.get('migration') === '1'
  const scopes = migration ? migrationScopes : sales
    ? SCOPES + ' https://api.ebay.com/oauth/api_scope https://api.ebay.com/oauth/api_scope/sell.fulfillment.readonly https://api.ebay.com/oauth/api_scope/commerce.notification.subscription'
    : SCOPES
  const state = randomBytes(32).toString('hex') + (migration ? '.migration' : sales ? '.sales' : '')
  cookies().set('eetee-ebay-state', state, { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 600, path: '/api/ebay' })
  const params = new URLSearchParams({
    client_id: EBAY_APP_ID,
    redirect_uri: EBAY_RUNAME, // eBay's OAuth uses the RuName here, not a literal URL
    response_type: 'code',
    scope: scopes,
    state,
  })

  return Response.redirect(`https://auth.ebay.com/oauth2/authorize?${params}`)
}
