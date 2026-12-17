'use client'

import {createContext,useContext,useRef,useState} from 'react'

const Picks = createContext(null)
const usd = cents => '$'+(cents/100).toFixed(2)
const action = 'rounded-lg bg-gold-300 px-3 py-2 text-sm font-semibold text-navy-950 hover:bg-gold-200'
const secondary = 'rounded-lg border border-navy-500 px-3 py-2 text-sm font-semibold hover:border-gold-300'

export function Pick({id,name,cents}) {
  const {items,toggle} = useContext(Picks)
  const selected = items.some(item=>item.id===id)
  return <button type="button" aria-pressed={selected} aria-label={'Add to list, '+name}
    onClick={()=>toggle({id,name,cents})}
    className={secondary+' mt-1 motion-safe:transition motion-safe:active:scale-95 '+(selected?'border-gold-300 bg-gold-300 text-navy-950':'text-gold-200')}>
    {selected?'✓ In my list':'+ Add to list'}
  </button>
}

export function TeamPicks({children,team}) {
  const [items,setItems] = useState([])
  const [feedback,setFeedback] = useState('')
  const dialog = useRef(null)
  const messageBox = useRef(null)
  const total = usd(items.reduce((sum,item)=>sum+item.cents,0))
  const message = ['Hi Evan, are these '+team+' cards available?','',
    ...items.map(item=>item.name+' — '+usd(item.cents)+' ['+item.id+']'),
    '','Subtotal before shipping: '+total,'Could you confirm the total and pickup or shipping options?'].join('\n')
  const email = 'mailto:eeteecards@gmail.com?subject='+encodeURIComponent(team+' card list')+'&body='+encodeURIComponent(message)
  function toggle(item) {
    setFeedback('')
    setItems(prev=>prev.some(i=>i.id===item.id)?prev.filter(i=>i.id!==item.id):[...prev,item])
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(message)
      setFeedback('Copied. Paste your list into Marketplace.')
    } catch {
      messageBox.current.focus()
      messageBox.current.select()
      setFeedback('Select Copy to use this message in Marketplace.')
    }
  }
  return <Picks.Provider value={{items,toggle}}>
    {children}
    {items.length > 0 && <div className="h-24">
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-gold-300 bg-navy-900 px-4 pt-3 shadow-xl" style={{paddingBottom:'calc(0.75rem + env(safe-area-inset-bottom))'}}>
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2">
          <div aria-live="polite" className="text-sm text-white">{items.length} {items.length===1?'item':'items'} · {total}<div className="text-xs text-navy-100">Before shipping</div></div>
          <button type="button" className={action} onClick={()=>dialog.current.showModal()}>Review my list →</button>
        </div>
      </div>
    </div>}
    <dialog ref={dialog} aria-label="My card list" className="m-auto max-h-[90dvh] w-[94%] max-w-lg rounded-2xl border border-navy-500 bg-navy-900 p-5 text-navy-50 backdrop:bg-black/80">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-bold">My list · {total}</h2>
        <button className={secondary} onClick={()=>dialog.current.close()}>Close</button>
      </div>
      <p className="my-3 text-sm text-navy-100">Copy this into Marketplace or email Evan to confirm availability. Items aren’t reserved.</p>
      <textarea ref={messageBox} aria-label="Your message" readOnly value={message} rows={8} className="w-full rounded-lg border border-navy-600 bg-navy-950 p-3 text-base" />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button className={action} onClick={copy}>Copy message</button>
        <a className={secondary} href={email}>Email Evan</a>
        <button className="p-2 text-sm underline" onClick={()=>{dialog.current.close();setItems([]);setFeedback('')}}>Clear list</button>
      </div>
      <p role="status" className="mt-2 text-sm text-gold-200">{feedback}</p>
    </dialog>
  </Picks.Provider>
}
