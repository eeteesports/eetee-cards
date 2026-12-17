import FootballOffers from '@/components/FootballOffers'
export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'Chicago Bears Cards | eetee.cards',
  description: 'Shop Chicago Bears team lots and priced singles. Tap a card to see the exact copy.',
  robots: {index:false,follow:false},
}
export default function Page() {
  return <FootballOffers team="Chicago Bears" featuredPlayers={['Caleb Williams', 'Colston Loveland', 'Rome Odunze']} />
}
