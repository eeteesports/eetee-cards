import {notFound} from 'next/navigation'
import FootballOffers from '@/components/FootballOffers'
import {nfl} from '@/lib/nflTeams.mjs'

export const dynamic = 'force-dynamic'
export function generateMetadata({params}) {
  const team = nfl.get(params.slug)
  if (!team) return {}
  return {
    title: team.name+' Cards | eetee.cards',
    description: 'Shop '+team.name+' team lots and priced singles. Tap a card to see the exact copy.',
    robots: {index:false,follow:false},
  }
}

export default function Page({params}) {
  const team = nfl.get(params.slug)
  if (!team) notFound()
  return <FootballOffers team={team.name} />
}
