import { migrationId, verifyMigrationGrant } from '@/lib/ebayMigration.mjs'
import { tradingCall } from '@/lib/listingEbay'
import { cookies } from 'next/headers'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
// The existing seller grant remains in 'ebay'. The optional migration grant
// has its own row and is saved only after eBay verifies the seller and scopes.
import { getTurso } from '@/lib/db'

export async function GET(request) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const state = cookies().get('eetee-ebay-state')?.value
  if (!await getServerSession(authOptions) || !state || state !== searchParams.get('state')) {
    return new Response('Restart the eBay connection from eetee Admin.', { status: 403 })
  }
  cookies().set('eetee-ebay-state', '', { maxAge: 0, path: '/api/ebay' })
  if (searchParams.has('error')) return new Response('eBay connection declined.', { status: 403 })
  if (!code) {
    return new Response('<h1>Missing authorization code</h1>', { status: 400, headers: { 'Content-Type': 'text/html' } })
  }

  const { EBAY_APP_ID, EBAY_CERT_ID, EBAY_RUNAME } = process.env
  if (!EBAY_APP_ID || !EBAY_CERT_ID || !EBAY_RUNAME) {
    return new Response('<h1>Server missing EBAY_APP_ID / EBAY_CERT_ID / EBAY_RUNAME</h1>', { status: 500, headers: { 'Content-Type': 'text/html' } })
  }

  const basicAuth = Buffer.from(`${EBAY_APP_ID}:${EBAY_CERT_ID}`).toString('base64')
  const tokenRes = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: EBAY_RUNAME,
    }),
  })

  const tokenData = await tokenRes.json()
  if (!tokenRes.ok || !tokenData.access_token || !tokenData.refresh_token || !(tokenData.expires_in > 0)) {
    return new Response('eBay connection failed. Restart from eetee Admin.', { status: 502 })
  }

  const migration = state.endsWith('.migration')
  if (migration) {
    try {
      await verifyMigrationGrant(tokenData.access_token, async token => (await tradingCall('GetUser', '', {token})).User)
    } catch {
      return new Response('Could not verify the same seller, unpaid purchases and feedback. Existing connections were preserved. Return to Sales to retry.', {status: 422})
    }
  }
  const now = new Date()
  const accessExpiresAt = new Date(now.getTime() + tokenData.expires_in * 1000).toISOString()
  const refreshExpiresAt = tokenData.refresh_token_expires_in
    ? new Date(now.getTime() + tokenData.refresh_token_expires_in * 1000).toISOString()
    : null

  const turso = getTurso()
  await turso.execute({
    sql: `
      INSERT INTO ebay_auth (id, access_token, refresh_token, access_token_expires_at, refresh_token_expires_at, connected_at, updated_at)
      VALUES (@account, @accessToken, @refreshToken, @accessExpiresAt, @refreshExpiresAt, datetime('now'), datetime('now'))
      ON CONFLICT(id) DO UPDATE SET
        access_token = @accessToken,
        refresh_token = @refreshToken,
        access_token_expires_at = @accessExpiresAt,
        refresh_token_expires_at = @refreshExpiresAt,
        updated_at = datetime('now')
    `,
    args: {
      account: migration ? migrationId : 'ebay',
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      accessExpiresAt,
      refreshExpiresAt,
    },
  })

  if (migration) return Response.redirect(new URL('/admin/sales?view=pending', request.url), 303)
  if (state.endsWith('.sales')) return Response.redirect(new URL('/api/internal/ebay-cloud/setup', request.url), 303)

  return new Response(
    '<h1>eBay account connected!</h1><p>You can close this tab and go back to the eetee app.</p>',
    { headers: { 'Content-Type': 'text/html' } }
  )
}
