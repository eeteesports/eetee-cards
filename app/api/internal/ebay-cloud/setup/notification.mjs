import 'server-only'

const api = 'https://api.ebay.com'
let appToken
const keys = new Map()

export async function publicKey(kid) {
  const cached = keys.get(kid)
  if (cached?.until > Date.now()) return cached.key
  const result = await fetch(api + '/commerce/notification/v1/public_key/' + encodeURIComponent(kid), {
    headers: { Authorization: 'Bearer ' + await applicationToken() }, cache: 'no-store', signal: AbortSignal.timeout(7500),
  })
  if (result.status === 404) return null
  if (!result.ok) throw Error('eBay signing key unavailable')
  const key = await result.json()
  if (keys.size >= 32) keys.clear()
  keys.set(kid, { key, until: Date.now() + 60 * 60000 })
  return key
}

export async function applicationToken() {
  if (!(appToken?.until > Date.now())) {
    const { EBAY_APP_ID, EBAY_CERT_ID } = process.env
    if (!EBAY_APP_ID || !EBAY_CERT_ID) throw Error('eBay credentials missing')
    const response = await fetch(api + '/identity/v1/oauth2/token', {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(7500),
      headers: {
        Authorization: 'Basic ' + Buffer.from(EBAY_APP_ID + ':' + EBAY_CERT_ID).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ grant_type: 'client_credentials', scope: api + '/oauth/api_scope' }),
    })
    if (!response.ok) throw Error('eBay application authentication failed')
    const data = await response.json()
    appToken = { value: data.access_token, until: Date.now() + (data.expires_in - 60) * 1000 }
  }
  return appToken.value
}

const notificationUrl = api + '/commerce/notification/v1'

async function notificationRequest(path, token, options = {}) {
  const response = await fetch(notificationUrl + path, {
    ...options, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  })
  if (!response.ok) {
    throw Object.assign(Error('eBay notification setup returned HTTP ' + response.status), { status: response.status })
  }
  return response
}

export async function subscribeToPaidOrders(sellerToken) {
  const { EBAY_CLOUD_ENDPOINT: endpoint, EBAY_CLOUD_VERIFICATION_TOKEN: verificationToken } = process.env
  if (!endpoint || !verificationToken) throw Error('Configure the eBay notification endpoint and verification token first.')
  const app = await applicationToken()
  const topic = 'ORDER_CONFIRMATION'
  const topicDetails = await (await notificationRequest('/topic/' + topic, app)).json()
  const schema = topicDetails.payloads?.find(value => value.format === 'JSON' && value.deliveryProtocol === 'HTTPS')
  const schemaVersion = schema?.schemaVersion || '1.0'
  const subscriptions = await (await notificationRequest('/subscription?limit=100', sellerToken)).json()
  const destinations = await (await notificationRequest('/destination?limit=100', app)).json()
  if (subscriptions.next || destinations.next) throw Error('Existing eBay notification settings need to be reviewed before setup.')
  const destination = destinations.destinations?.find(value => value.deliveryConfig?.endpoint === endpoint)
  let destinationId = destination?.destinationId
  if (!destinationId) {
    const response = await notificationRequest('/destination', app, {
      method: 'POST', body: JSON.stringify({
        name: 'eetee.cards paid orders',
        status: 'ENABLED', deliveryConfig: { endpoint, verificationToken },
      }),
    })
    destinationId = response.headers.get('location')?.split('/').at(-1)
    if (!destinationId) throw Error('eBay did not return a notification destination ID.')
  } else if (destination.status !== 'ENABLED') {
    throw Error('Enable the existing eetee destination in eBay before subscribing.')
  }
  const existing = subscriptions.subscriptions?.find(value => value.destinationId === destinationId && value.topicId === topic)
  if (existing?.status === 'ENABLED') return
  if (existing) {
    await notificationRequest('/subscription/' + encodeURIComponent(existing.subscriptionId) + '/enable', sellerToken, { method: 'POST' })
    return
  }
  await notificationRequest('/subscription', sellerToken, {
    method: 'POST', body: JSON.stringify({
      topicId: topic, destinationId, status: 'ENABLED',
      payload: { format: 'JSON', schemaVersion, deliveryProtocol: 'HTTPS' },
    }),
  })
}
