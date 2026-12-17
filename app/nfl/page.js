import {divisions,teamSlug,teamLogo} from '@/lib/nflTeams.mjs'
export const metadata = {title:'NFL Cards by Team | eetee.cards',robots:{index:false,follow:false}}

export default function FootballDirectory() {
  return <div className="min-h-screen bg-navy-950 text-navy-50">
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8">
      <a href="/" className="font-semibold text-gold-200">← eetee.cards</a>
      <h1 className="mt-6 font-display text-4xl font-bold tracking-tight sm:text-6xl">NFL cards by team</h1>
      <p className="mt-3 text-navy-100">Choose your team to browse lots, flip cards and build a list to send to Evan.</p>
      <div className="mt-8 grid gap-8 md:grid-cols-2">
        {Object.entries(divisions).map(([division,clubs])=><section key={division}>
          <h2 className="mb-3 font-display text-xl font-bold text-gold-200">{division}</h2>
          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            {clubs.map(([name,color])=><a key={name} href={'/'+teamSlug(name)+'/'}
              style={{backgroundImage:'linear-gradient(120deg,'+color+',transparent 90%)'}}
              className="flex items-center gap-2 rounded-xl border border-navy-600 bg-navy-900 p-3 hover:border-gold-300 motion-safe:transition motion-safe:hover:-translate-y-1">
              <img alt="" width="48" height="48" className="h-9 w-9 object-contain sm:h-12 sm:w-12" src={teamLogo(name)} />
              <span><span className="block text-xs text-navy-100">{name.slice(0,name.lastIndexOf(' '))}</span>
                <span className="font-display font-bold sm:text-lg">{name.split(' ').at(-1)}</span></span>
            </a>)}
          </div>
        </section>)}
      </div>
    </div>
  </div>
}
