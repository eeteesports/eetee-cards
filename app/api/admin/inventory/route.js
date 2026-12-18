import {activity} from '@/lib/capacity.mjs'
import {getServerSession} from 'next-auth'
import {authOptions} from '@/lib/auth'
import {inventoryLookup,privateHeaders} from '@/lib/inventoryLookupStore'
import {sameReviewOrigin} from '@/lib/imageReviewInput.mjs'
import {recordInventoryDisposition} from '@/lib/inventoryDisposition.mjs'
import {initializeStorefrontOrders} from '@/lib/storefrontOrders'
import {getTurso} from '@/lib/db'
import teams from '@/data/team-bundles.json'
import catalog from '@/lib/publicCatalog'
const singleCopies = new Set(catalog.cards.map(card => card.id))
const bundleCopies = new Set(teams.bundles.flatMap(bundle => bundle.cards.map(card => card.id)))
export const dynamic='force-dynamic'
export async function GET(request){
 if(!await getServerSession(authOptions))return Response.json({error:'Owner login required.'},{status:401,headers:privateHeaders})
 try{const p=new URL(request.url).searchParams;const db=getTurso()
 if(p.get('check')==='1'){
  const version=await activity(db)
  const latest=await db.execute('SELECT MAX(synced_at) AS at FROM inventory_lookup_sync')
  return Response.json({revision:version?.inventory??null,syncedAt:latest.rows[0]?.at??null},{headers:privateHeaders})
 }
 const offset=Math.max(0,Math.min(1000000,Number.parseInt(p.get('offset')||'0')||0));const version=await activity(db)
 const page=await inventoryLookup({offset,limit:1000})
 return Response.json({...page,revision:version?.inventory??null},{headers:privateHeaders})}
 catch{return Response.json({error:'Inventory could not load. Refresh to try again.'},{status:503,headers:privateHeaders})}
}

export async function PATCH(request) {
 const reply = (body, status = 200) => Response.json(body, {status, headers:privateHeaders})
 if (!await getServerSession(authOptions)) return reply({error:'Owner login required.'}, 401)
 if (!sameReviewOrigin(request)) return reply({error:'Refresh inventory before saving.'}, 403)
 const body = await request.json().catch(() => null)
 try {
  await initializeStorefrontOrders()
  return reply(await recordInventoryDisposition(getTurso(), body, bundleCopies, singleCopies))
 } catch (error) {
  return reply({error:error.status ? error.message : 'The inventory status could not be verified. Refresh before retrying.'}, error.status || 503)
 }
}
