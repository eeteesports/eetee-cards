import FootballOffers from '@/components/FootballOffers'
export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'San Francisco 49ers Cards | eetee.cards',
  description: 'Shop San Francisco 49ers team lots and priced singles. Tap a card to see the exact copy.',
  robots: {index:false,follow:false},
}
export default function Page() {
  return <FootballOffers team="San Francisco 49ers" featuredPlayers={['Brock Purdy', 'Jerry Rice', 'Christian McCaffrey']} />
}
