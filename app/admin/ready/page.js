import ReadyReviewTable from '@/components/ReadyReviewTable'
import {redirect} from 'next/navigation'

export default function Page({searchParams = {}}) {
 const query = Object.fromEntries(
  ['batch', 'card', 'q'].map(name => [name, typeof searchParams[name] === 'string' ? searchParams[name] : ''])
 )
 if (query.card) redirect('/admin/ready/card?'+new URLSearchParams(query))
 return <ReadyReviewTable query={query}/>
}
