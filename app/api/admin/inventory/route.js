import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {inventoryLookup,privateHeaders} from '@/lib/inventoryLookupStore'
import {sameReviewOrigin} from '@/lib/imageReviewInput.mjs'
import {recordInventoryDisposition} from '@/lib/inventoryDisposition.mjs'
import {initializeStorefrontOrders} from '@/lib/storefrontOrders'
import {getTurso} from '@/lib/db'
import teams from '@/data/team-bundles.json'
const bundleCopies = new Set(teams.bundles.flatMap(bundle => bundle.cards.map(card => card.id)))
export const dynamic='force-dynamic'
export async function GET(request){
 if(!await getServerSession(authOptions))return Response.json({error:'Owner login required.'},{status:401,headers:privateHeaders})
 try{const p=new URL(request.url).searchParams;const offset=Math.max(0,Math.min(1000000,Number.parseInt(p.get('offset')||'0')||0));return Response.json(await inventoryLookup({offset,limit:1000}),{headers:privateHeaders})}
 catch{return Response.json({error:'Inventory could not load. Refresh to try again.'},{status:503,headers:privateHeaders})}
}

export async function PATCH(request) {
 const reply = (body, status = 200) => Response.json(body, {status, headers:privateHeaders})
 if (!await getServerSession(authOptions)) return reply({error:'Owner login required.'}, 401)
 if (!sameReviewOrigin(request)) return reply({error:'Refresh inventory before saving.'}, 403)
 const body = await request.json().catch(() => null)
 try {
  await initializeStorefrontOrders()
  return reply(await recordInventoryDisposition(getTurso(), body, bundleCopies))
 } catch (error) {
  return reply({error:error.status ? error.message : 'The inventory status could not be verified. Refresh before retrying.'}, error.status || 503)
 }
}
