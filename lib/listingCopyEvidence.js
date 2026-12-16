import 'server-only'
import {readCopyEvidence} from './correctionReview.mjs'

export async function listingCopyEvidence(db,cardId) {
 return (await readCopyEvidence(db,cardId)).current
}

export function listingEvidenceMessage(evidence) {
 if(evidence.state==='sold')return 'This physical copy was sold on eBay.'
 if(evidence.state==='review')return 'Verify the physical copy against the existing eBay listing.'
 return 'This physical copy already has an eBay listing. Reconcile that listing before relisting.'
}
