export function titleKey(value) {
 const words = String(value || '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
  .replace(/[’‘]/g,"'").replace(/[‐‑‒–—]/g,'-')
  .replace(/\b(rc)\b(.*)\srookie$/,'$1$2').replace(/#\/(\d+)/g,'run$1')
  .match(/[a-z0-9]+(?:[/’'-][a-z0-9]+)*/g)
 return (words || []).map(word => word === 'rookie' ? 'rc' : word).sort().join(' ')
}

export function exactListingConflicts(listings, title, id, copyId, acknowledged = []) {
 const sku = new Set([id,copyId].filter(Boolean).flatMap(value => [value,'eetee-'+value,'et-'+value].map(item=>item.toLowerCase())))
 const key = titleKey(title)
 const matches = new Map()
 for (const item of listings) {
  const itemId = String(item.ItemID || '')
  if (!/^\d+$/.test(itemId)) continue
  const sameCopy = sku.has(String(item.SKU||'').trim().toLowerCase())
  if (!sameCopy && (!key || key !== titleKey(item.Title) || acknowledged.includes(itemId))) continue
  const previous = matches.get(itemId)
  if (previous?.sameCopy) continue
  matches.set(itemId,{id:itemId,title:item.Title || 'eBay listing '+itemId,sameCopy})
 }
 return [...matches.values()].sort((a,b) => Number(b.sameCopy)-Number(a.sameCopy))
}
