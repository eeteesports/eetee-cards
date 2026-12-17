'use client'

import {useRef,useState} from 'react'
import styles from './TeamPhoto.module.css'

export default function TeamPhoto({front,back,label,preview=false}) {
  const dialog = useRef(null)
  const [open,setOpen] = useState(false)
  const [flipped,setFlipped] = useState(false)
  return <>
    <button type="button" className={styles.photo} aria-label={'Enlarge '+label}
      onClick={() => {setOpen(true); dialog.current.showModal()}}>
      <img loading="lazy" decoding="async" src={front} alt={label+' front'}
        className={preview ? 'aspect-[4/5] w-full object-contain' : 'h-full w-full object-contain'} />
    </button>
    <dialog ref={dialog} aria-label={label} className={styles.viewer}
      onClick={event => {if (event.target === dialog.current) dialog.current.close()}}
      onClose={() => {setOpen(false); setFlipped(false)}}>
      {open && <div className="p-4">
        <div className="mb-3 flex items-center justify-between gap-4">
          <p className="font-semibold">{label}</p>
          <button className="rounded-lg bg-navy-700 px-4 py-3" onClick={() => dialog.current.close()}>Close</button>
        </div>
        <div className={styles.stage}>
          <div className={styles.turn} data-back={flipped}>
            <img src={front} alt={label+' front'} aria-hidden={flipped} />
            {back && <img src={back} alt={label+' back'} aria-hidden={!flipped} />}
          </div>
        </div>
        {back && <button className="mt-3 w-full rounded-lg bg-gold-300 p-3 font-semibold text-navy-950"
          onClick={() => setFlipped(f => !f)}>{flipped ? 'Show front' : 'Show back'}</button>}
      </div>}
    </dialog>
  </>
}
