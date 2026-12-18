// Run with the website Turso and eBay environment. No sale or draft writes.
// --validate sends at most one current verified create to eBay in VALIDATE mode.
// Never resubmit historical updates against an active listing.
import { createClient } from '@libsql/client'
import { replayDraft } from '../lib/ebayDraftReplay.mjs'
import { sellerListing, validateOnly } from '../lib/ebayListingValidation.mjs'
import { migrationGrant } from '../lib/ebayMigration.mjs'

const db=createClient({url:process.env.TURSO_DATABASE_URL,authToken:process.env.TURSO_AUTH_TOKEN})
try {
  const {rows}=await db.execute(`SELECT id,card_id,data,verified,json_extract(result,'$.itemId') itemId,status
    FROM marketplace_listing_drafts WHERE marketplace='ebay' AND status IN ('published','verified')
    AND verified IS NOT NULL ORDER BY updated_at DESC LIMIT 200`)
  const report={records:rows.length,uniqueListings:new Set(),mapped:{},exceptions:[]}
  let draft
  for(const row of rows) {
    try {
      const input=replayDraft(row)
      const kind=input.listingIdentifier?'revision':input.listingTerms.listingFormat
      report.mapped[kind]=(report.mapped[kind]||0)+1
      if(row.itemId)report.uniqueListings.add(row.itemId)
      if(!draft && row.status==='verified' && !input.listingIdentifier &&
        Date.now()-JSON.parse(row.verified).at<900000) draft=input
    } catch {
      report.exceptions.push({card:row.card_id,reason:'Saved fields or photos could not be reproduced'})
    }
  }
  const [itemId]=report.uniqueListings
  report.uniqueListings=report.uniqueListings.size
  if(process.argv.includes('--validate')) {
    const token=await migrationGrant(db)
    if(!token) throw Error('Connect eBay for API checks in Admin Sales first.')
    if(itemId) report.readback=(await sellerListing(token,itemId)).listingId===itemId
    if(draft) {
      const result=await validateOnly(token,draft)
      report.validation={status:result.__typename,fees:result.listingFees,
        warnings:result.warnings?.map(w=>w.warningCode),issues:result.violations?.map(v=>v.violationCode),
        envelopeDimensionsOmitted:!draft.listingTerms.fulfillmentTerms.packageSpecifications.packageDimensions}
    } else report.validation='No fresh verified draft. No validation sent.'
  }
  console.log(JSON.stringify(report))
  if(report.exceptions.length || report.validation?.status?.endsWith('Error'))process.exitCode=1
} finally { db.close() }
