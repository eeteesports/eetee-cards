const buyItNow = {id:'271540449012', name:'eetee Payments BIN'}
const auction = {id:'271555318012', name:'eetee Payments Auction'}

export const defaultPaymentPolicy = format => format === 'auction' ? auction : buyItNow
export const paymentPolicies = [buyItNow, auction]

export function needsFixedPricePaymentRepair(data) {
 return data?.marketplace==='ebay'&&data.format==='fixed'&&data.paymentProfileId===auction.id&&data.paymentPolicySelection!=='manual'
}
