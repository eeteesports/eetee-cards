import {unstable_cache} from 'next/cache'
import {getTurso} from '@/lib/db'
import {activeSellerListings} from '@/lib/listingEbay'
import {readCopyEvidence} from '@/lib/correctionReview.mjs'
import {selectOffers,team} from '@/lib/ninersOffers.mjs'
import catalog from '@/lib/publicCatalog'
import teams from '@/data/team-bundles.json'
import reservations from '@/data/marketplace-reservations.json'
import TeamOffers from '@/components/TeamOffers'

export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'San Francisco 49ers Cards | eetee.cards',
  description: 'Shop San Francisco 49ers team lots and priced singles. Tap a card to see the exact copy.',
  robots: {index:false,follow:false},
}

// Share the seller snapshot across visitors. Ready, corrections and ownership are read on every request.
const loadListings = unstable_cache(async () => {
  const {listings} = await activeSellerListings({includeSku:true})
  return listings
}, ['team-offers-active-ebay-v1'], {revalidate:300})

async function inventoryForTeam() {
  const db = getTurso()
  const [copies,locks,evidence,listings] = await Promise.all([
    db.execute(`SELECT c.source_id,c.copy_id,c.data,e.data AS edits,d.status,d.data AS draft,
      json_extract(d.result,'$.itemId') AS item_id,f.revision_id,
      EXISTS (SELECT 1 FROM storefront_image_reviews r WHERE r.card_id=json_extract(c.data,'$.publicId')
        AND r.status NOT IN ('done','dismissed','corrected')) AS image_issue
      FROM inventory_lookup_copies c
      LEFT JOIN storefront_card_edits e ON e.card_id=json_extract(c.data,'$.publicId')
      LEFT JOIN marketplace_listing_drafts d ON d.card_id=json_extract(c.data,'$.publicId') AND d.marketplace='ebay'
      LEFT JOIN storefront_image_current f ON f.image_key=json_extract(c.data,'$.publicId')||':front'
      WHERE coalesce(json_extract(e.data,'$.teams'),json_extract(c.data,'$.teams')) LIKE '%49ers%'`),
    db.execute('SELECT copy_id,status FROM storefront_copy_locks'),
    readCopyEvidence(db),
    loadListings().catch(error => {
      console.error('49ers seller inventory unavailable',error.code || error.name)
      return null
    }),
  ])
  const ids = JSON.stringify(copies.rows.map(row => row.copy_id))
  const capture = await db.execute({
    sql:`SELECT copy_id,json_extract(data,'$.disposition') AS disposition,json_extract(data,'$.issue') AS issue
      FROM capture_recognition_jobs WHERE status IN ('complete','blocked') AND copy_id IN (SELECT value FROM json_each(?))
      UNION ALL SELECT copy_id,json_extract(data,'$.disposition'),json_extract(data,'$.issue')
      FROM capture_review_copies WHERE copy_id IN (SELECT value FROM json_each(?))`,
    args:[ids,ids],
  })
  const inventory = selectOffers({
    rows:copies.rows,catalog:catalog.cards,bundles:teams.bundles,reservations,listings:listings || [],
    locks:new Map(locks.rows.map(r => [r.copy_id,r.status])),evidence:evidence.current,
    reviews:new Map(capture.rows.map(r => [r.copy_id,r])),
  })
  // Only expose public-sized previews for eligible copies. Keep private listing scans and notes off the page.
  const missing = inventory.singles.filter(c => c.thumbnail)
  if (missing.length) {
    const images = await db.execute({
      sql:`SELECT i.copy_id,i.side,coalesce(v.output_bytes,i.data) AS data,v.id AS corrected
        FROM inventory_lookup_images i JOIN inventory_lookup_copies c USING(source_id,copy_id)
        LEFT JOIN storefront_image_current f ON f.image_key=json_extract(c.data,'$.publicId')||':'||i.side
        LEFT JOIN storefront_image_versions v ON v.id=f.revision_id
        WHERE i.side IN ('front','back') AND (i.source_id,i.copy_id) IN (VALUES ${missing.map(() => '(?,?)').join(',')})`,
      args:missing.flatMap(c => c.thumbnail),
    })
    const photos = new Map(images.rows.map(r => [r.copy_id+':'+r.side,'data:image/'+(r.corrected?'webp':'jpeg')+';base64,'+r.data]))
    for (const card of missing) {
      card.front = photos.get(card.thumbnail[1]+':front')
      card.back = photos.get(card.thumbnail[1]+':back')
    }
  }
  return {...inventory,marketplaceUnavailable:!listings}
}

export default async function NinersPage() {
  let inventory
  try {
    inventory = await inventoryForTeam()
  } catch (error) {
    console.error('49ers inventory unavailable',error.code || error.name)
  }
  return <TeamOffers team={team} nickname="49ers" logo="/team-logos/san-francisco-49ers.png"
    featuredPlayers={['Brock Purdy','Jerry Rice','Christian McCaffrey']} lots inventory={inventory} />
}
