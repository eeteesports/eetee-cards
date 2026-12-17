import {Pick,TeamPicks} from './TeamPicks'
import {nfl,teamSlug} from '@/lib/nflTeams.mjs'
import TeamPhoto from './TeamPhoto'

const currency = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2})
const price = cents => currency.format(cents / 100)
const ebayLink = item => 'https://www.ebay.com/itm/' + item
const ask = (subject, body) => 'mailto:eeteecards@gmail.com?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body)
const saleButton = 'inline-flex items-center justify-center rounded-lg bg-gold-300 px-4 py-2.5 text-sm font-semibold text-navy-950 hover:bg-gold-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-300'

function cardDescription(card) {
  const set = [card.year, card.brand && !card.set?.toLowerCase().includes(card.brand.toLowerCase()) ? card.brand : null, card.set].filter(Boolean).join(' ')
  const finish = [card.family && !/^base( card)?$/i.test(card.family) ? card.family : null, card.parallel, card.number ? '#' + card.number : null, card.serial].filter(Boolean)
  return [set, ...finish].filter(Boolean).join(' · ')
}

function Cards({team, cards, interactive, priced = false, offers = false}) {
  return <ul className={priced || offers ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-5' : interactive ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6' : 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4'}>
    {cards.map(card => <li key={card.id} className="flex flex-col overflow-hidden rounded-xl border border-navy-600 bg-navy-800">
      <div className="flex aspect-[4/5] min-h-0 items-center justify-center bg-navy-950 p-2 sm:p-3">
        {card.front && interactive ? <TeamPhoto front={card.front} back={card.back} label={card.player + ' · ' + cardDescription(card)} /> : card.front ? <img className="h-full w-full object-contain" loading="lazy" decoding="async" src={card.front} alt={card.player + ' card front'} /> : <span className="text-sm text-navy-200">Photo on request</span>}
      </div>
      <div className="flex grow flex-col gap-1 p-3">
        <h3 className="font-display font-semibold leading-tight">{card.player}</h3>
        {cardDescription(card) && <p className="text-sm leading-snug text-navy-100">{cardDescription(card)}</p>}
        {card.rookie && <p className="text-sm font-medium text-gold-200">Rookie card</p>}
        {offers && <a className="mt-auto pt-2 text-sm font-semibold text-royal-200 underline underline-offset-4 hover:text-white"
          href={ask(team + ' card offer', 'Hi Evan, I would like to make an offer on ' + card.player + ' · ' + cardDescription(card))}
          aria-label={'Make an offer on ' + card.player + ' · ' + cardDescription(card)}>Make an offer</a>}
        {priced && <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
          <strong className="text-gold-300">{price(card.cents)}</strong>
          <a className="text-sm font-semibold text-royal-200 underline underline-offset-4 hover:text-white" href={card.ebay ? ebayLink(card.ebay) : ask(team + ' single', 'Hi Evan, is this card available? ' + card.player + ' · ' + cardDescription(card) + ' · ' + price(card.cents))} aria-label={(card.ebay ? 'View on eBay: ' : 'Ask about ') + card.player + ' · ' + cardDescription(card)}>{card.ebay ? 'eBay' : 'Ask'}</a>
        </div>}
        {priced && interactive && <Pick id={card.ebay || card.id} name={[card.player,cardDescription(card)].filter(Boolean).join(' · ')} cents={card.cents} />}
      </div>
    </li>)}
  </ul>
}

function Bundle({bundle, featuredPlayers, lots, solo}) {
  const {id, title, cents, cards, ebay} = bundle
  const favorites = bundle.featured || featuredPlayers || [...new Set(cards.filter(c=>c.front).map(c=>c.player))]
    .sort((a,b)=>cards.filter(c=>c.player===b).length-cards.filter(c=>c.player===a).length).slice(0,3)
  const featured = favorites.map(player => cards.find(card => card.player === player && card.front)).filter(Boolean)
  const picks = [...new Set([...featured, ...cards.filter(card => card.front)])].slice(0, 3)
  const amount = cents === null ? 'Ask for price' : price(cents)
  return <article id={id} className={'scroll-mt-6 rounded-2xl border border-navy-600 bg-navy-800 p-4 '+(lots ? 'border-t-2 border-t-gold-300 '+(solo?'col-span-full sm:grid sm:grid-cols-2 sm:gap-x-6 sm:items-center':'') : 'sm:p-6')}>
    <div className={lots ? 'flex flex-col items-start gap-3' : 'flex flex-wrap items-start justify-between gap-3'}>
      <div>
        <h3 className="font-display text-xl font-bold">{title}</h3>
        <p className="mt-1 text-navy-100">{cards.length} cards · {amount}</p>
      </div>
      {solo && featured.length>0 && <p className="text-navy-100">{featured.map(c => c.player).join(' · ')}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <a className={saleButton} href={ask(title, 'Hi Evan, is the ' + cards.length + '-card ' + title + ' still available?')}>{lots ? 'Ask about lot' : 'Ask about this bundle'}</a>
        {lots && <Pick id={ebay || id} name={title+' ('+cards.length+' cards)'} cents={cents} />}
        {ebay && <a href={ebayLink(ebay)} className="text-sm font-semibold text-royal-200 underline underline-offset-4">eBay</a>}
      </div>
    </div>
    {bundle.pair ? <div className="mx-auto mt-4 max-w-xs sm:row-span-2 sm:mt-0">
      <TeamPhoto preview front={bundle.pair.front} back={bundle.pair.back} label="Josh Allen #38 and Khalil Shakir #8" />
    </div> : <div className={'mt-4 grid grid-cols-3 gap-2 '+(solo?'sm:mt-0 sm:row-span-2':'')} aria-label="Cards from this bundle">
      {picks.map(card => lots ? <TeamPhoto key={card.id} preview front={card.front} back={card.back} label={card.player+' · '+cardDescription(card)} /> : <img key={card.id} src={card.front} alt={card.player + ' card front'} loading="lazy" className="aspect-[4/5] w-full rounded-lg bg-navy-950 object-contain p-2" />)}
    </div>}
    {bundle.pair ? <p className="mt-3">2025 Panini Origins · Josh Allen #38 and Khalil Shakir #8</p> : <details className="mt-4 open:col-span-full">
      <summary className="cursor-pointer py-2 font-semibold text-royal-100">See all {cards.length} cards</summary>
      <div className="mt-3"><Cards interactive={lots} cards={cards} /></div>
    </details>}
  </article>
}

export default function TeamOffers({team, nickname, logo, featuredPlayers, inventory, lots = false}) {
  const bundleLabel = lots ? 'Team lots' : 'Team bundles'
  const {singles = [], bundles = [], offerOnly = [], auctions = []} = inventory || {}
  const color = nfl.get(teamSlug(team))?.color
  const page = <div className="min-h-screen bg-navy-950 text-navy-50">
    <header style={lots ? {backgroundImage:'linear-gradient(112deg,'+color+',transparent 80%)'} : undefined}
      className={lots ? 'border-b border-gold-300 bg-navy-950' : 'border-b border-navy-600 bg-navy-900'}>
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12">
        {lots && <a className="mb-5 inline-block text-sm font-semibold text-gold-200 hover:underline" href="/nfl/">← All NFL teams</a>}
        <div className="flex items-center gap-4">
          <img src={logo} alt="" width="64" height="64" className="h-14 w-14 object-contain sm:h-16 sm:w-16" />
          <h1 className="font-display text-4xl font-bold tracking-tight sm:text-6xl">{team} Cards</h1>
        </div>
        <p className="mt-4 max-w-xl text-base text-navy-100">{lots ? 'Tap a photo to enlarge it. Add your favorites to a list and send it by Marketplace or email for pickup or shipping.' : 'Reply to my Marketplace message or email me to confirm availability and arrange pickup or shipping.'}</p>
        {inventory && <nav aria-label="On this page" className="mt-5 flex flex-wrap gap-x-5 gap-y-2 font-semibold text-gold-200">
          {(!lots || bundles.length>0) && <a href="#bundles" className="underline underline-offset-4">{bundleLabel} ({bundles.length})</a>}
          <a href="#singles" className="underline underline-offset-4">Singles ({singles.length + offerOnly.length})</a>
          {auctions.length>0 && <a href="#auctions" className="underline underline-offset-4">Live auctions ({auctions.length})</a>}
        </nav>}
      </div>
    </header>
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-8">
      {inventory ? <>
        {inventory.marketplaceUnavailable && <p>eBay listings are temporarily unavailable. Please check back for the full selection.</p>}
        {(!lots || bundles.length>0) && <section id="bundles" className="scroll-mt-6">
          <h2 className="mb-4 font-display text-2xl font-bold">{bundleLabel}</h2>
          {bundles.length ? <div className={lots ? 'grid items-start gap-4 sm:grid-cols-2 [&>article:has(details[open])]:col-span-full [&>article:has(details[open])>div:nth-child(2)]:hidden '+(bundles.length===3?'lg:grid-cols-3':bundles.length>=4?'lg:grid-cols-4':'') : 'grid items-start gap-4 md:grid-cols-2'}>
            {bundles.map(bundle => <Bundle solo={lots && bundles.length===1} lots={lots} featuredPlayers={featuredPlayers} key={bundle.id} bundle={bundle} />)}
          </div> : <p>No {nickname} {bundleLabel.toLowerCase()} are currently available.</p>}
        </section>}
        <section id="singles" className="scroll-mt-6">
          <h2 className="mb-4 font-display text-2xl font-bold">Singles</h2>
          {!lots && offerOnly.length > 0 && <div className="mb-8">
            <h3 className="font-display text-xl font-semibold">On hold</h3>
            <p className="mb-3 mt-1 text-sm text-navy-100">I’m open to strong offers on these cards.</p>
            <Cards team={team} cards={offerOnly} offers />
          </div>}
          {lots && singles.length > 0 && <p className="mb-4 text-sm text-navy-100">Highest price first</p>}
          {!lots && singles.length > 0 && offerOnly.length > 0 && <h3 className="mb-3 font-display text-xl font-semibold">Priced singles</h3>}
          {singles.length ? <Cards interactive={lots} team={team} cards={singles} priced /> : <p>No priced {nickname} singles are currently available.</p>}
        </section>
        {lots && offerOnly.length>0 && <section>
          <h2 className="mb-2 font-display text-2xl font-bold">On hold</h2>
          <p className="mb-4 text-navy-100">I’m open to strong offers on these cards.</p>
          <Cards team={team} cards={offerOnly} offers interactive />
        </section>}
        {auctions.length > 0 && <section id="auctions">
          <h2 className="mb-4 font-display text-2xl font-bold">Live auctions</h2>
          {auctions.map(item => <a key={item.id} className="block py-2 text-royal-200 underline underline-offset-4" href={ebayLink(item.id)}>{item.title} · Bid on eBay</a>)}
        </section>}
      </> : <p>Inventory is temporarily unavailable. <a className="underline" href={ask(team + ' cards', 'Hi Evan, what ' + nickname + ' cards are available?')}>Ask about {nickname} cards</a>.</p>}
      {lots && <p className="text-navy-100">Looking for a specific player? <a className="font-semibold text-gold-200 underline underline-offset-4" href={ask(team+' want list','Hi Evan, I’m looking for these '+nickname+' cards: ')}>Send me your want list</a></p>}
      <footer className="border-t border-navy-600 pt-4 text-sm text-navy-100"><a href="/" className="underline underline-offset-4">eetee.cards</a></footer>
    </div>
  </div>
  return lots ? <TeamPicks key={team} team={team}>{page}</TeamPicks> : page
}
