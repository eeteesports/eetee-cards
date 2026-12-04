import EbayReviewQueue from '@/components/EbayReviewQueue'

export default function Page({searchParams = {}}) {
 const query = Object.fromEntries(
  ['batch', 'card', 'q'].map(name => [name, typeof searchParams[name] === 'string' ? searchParams[name] : ''])
 )
 return <EbayReviewQueue key={JSON.stringify(query)} query={query}/>
}
