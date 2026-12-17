'use client'
import {isNflPath} from '@/lib/nflTeams.mjs'
import { useState, useRef, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCart } from '@/contexts/CartContext'
import { useSession, signOut } from 'next-auth/react'

export default function Navbar() {
  const pathname = usePathname()
  const { items } = useCart()
  const cartCount = items.length
  const [addOpen, setAddOpen] = useState(false)
  const addRef = useRef(null)
  const { data: session, status } = useSession()
  const isAdmin = status === 'authenticated'

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClick(e) {
      if (addRef.current && !addRef.current.contains(e.target)) setAddOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  // Close on route change
  useEffect(() => { setAddOpen(false) }, [pathname])

  // Hide navbar on login and every public storefront page — each of these
  // builds its own navy/royal header, so this admin nav would double up on
  // top of it (2026-08-18: /cart and /team/[team] were missing from this
  // list, which is why they looked like a different site once you clicked
  // in — this bar was rendering above their real header. 2026-08-19: same
  // bug on /order/confirmation, added here too; 2026-08-20: /privacy too).
  if (
    pathname.startsWith('/admin') || pathname === '/login' || pathname === '/' || pathname === '/bins' || pathname === '/cards' || pathname === '/team-sets' || pathname === '/shop' ||
    pathname === '/cart' || pathname.startsWith('/team/') || pathname.startsWith('/order/') ||
    pathname === '/privacy' || pathname === '/marketplace' || isNflPath(pathname)
  ) return null

  if (isAdmin) return null

  const adminLinks = [
    { href: '/dashboard',  label: 'Dashboard',  icon: '📈' },
    { href: '/collection', label: 'Collection', icon: '📊' },
    { href: '/scout',      label: 'Scout',      icon: '🔭' },
    { href: '/tools',      label: 'Tools',      icon: '🛠️' },
  ]

  const publicLinks = [
    { href: '/shop', label: 'Shop', icon: '🏷️' },
  ]

  const links = isAdmin ? adminLinks : publicLinks
  const isAddActive = pathname === '/add' || pathname === '/bulk-add'

  return (
    <nav className="bg-navy-900 text-white px-4 py-3 flex items-center justify-between sticky top-0 z-40">
      <Link href={isAdmin ? '/dashboard' : '/'} className="flex items-center gap-2 flex-shrink-0">
        <img src="/eetee-logo.png" alt="eetee Cards" className="w-9 h-9 object-contain" />
        <span className="font-display font-semibold text-lg tracking-tight hidden sm:block">eetee Cards</span>
      </Link>

      <div className="flex gap-1 items-center">
        {/* Desktop: icon + label */}
        {links.map(({ href, label, icon }) => (
          <Link key={href} href={href}
            className={`px-3 py-2 rounded-lg text-sm font-medium hidden lg:flex items-center gap-1 transition-colors ${
              pathname === href ? 'bg-navy-700 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'
            }`}>
            <span>{icon}</span> {label}
          </Link>
        ))}

        {/* Tablet: icons only */}
        {links.map(({ href, icon, label }) => (
          <Link key={`t-${href}`} href={href} title={label}
            className={`p-2 rounded-lg text-lg hidden sm:flex lg:hidden transition-colors ${
              pathname === href ? 'bg-navy-700' : 'hover:bg-white/10'
            }`}>
            {icon}
          </Link>
        ))}

        {/* Mobile: condensed icons */}
        {(isAdmin ? [
          { href: '/dashboard',  icon: '📈' },
          { href: '/collection', icon: '📊' },
          { href: '/tools',      icon: '🛠️' },
        ] : [
          { href: '/',      icon: '🏠' },
          { href: '/shop', icon: '🏷️' },
        ]).map(({ href, icon }) => (
          <Link key={`m-${href}`} href={href}
            className={`p-2 rounded-lg text-lg sm:hidden transition-colors ${
              pathname === href ? 'bg-navy-700' : 'hover:bg-white/10'
            }`}>
            {icon}
          </Link>
        ))}

        {/* ── Add Card split button (admin only) ── */}
        {isAdmin && (
          <div ref={addRef} className="relative ml-1">
            {/* Desktop: label + chevron */}
            <div className={`hidden lg:flex items-center rounded-lg overflow-hidden border ${isAddActive ? 'border-blue-400' : 'border-white/20'}`}>
              <Link href="/add"
                className={`px-3 py-2 text-sm font-medium flex items-center gap-1 transition-colors ${
                  pathname === '/add' ? 'bg-navy-700 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'
                }`}>
                <span>➕</span> Add Card
              </Link>
              <button onClick={() => setAddOpen(o => !o)}
                className={`px-2 py-2 text-xs border-l border-white/20 transition-colors ${
                  addOpen ? 'bg-white/20 text-white' : 'text-white/50 hover:bg-white/10 hover:text-white'
                }`}
                title="Batch upload">
                {addOpen ? '▲' : '▼'}
              </button>
            </div>

            {/* Tablet: icon + chevron */}
            <div className={`hidden sm:flex lg:hidden items-center rounded-lg overflow-hidden border ${isAddActive ? 'border-blue-400' : 'border-white/20'}`}>
              <Link href="/add" title="Add single card"
                className={`p-2 text-lg transition-colors ${pathname === '/add' ? 'bg-navy-700' : 'hover:bg-white/10'}`}>
                ➕
              </Link>
              <button onClick={() => setAddOpen(o => !o)}
                className={`px-1.5 py-2 text-[10px] border-l border-white/20 transition-colors ${addOpen ? 'bg-white/20' : 'text-white/50 hover:bg-white/10'}`}>
                {addOpen ? '▲' : '▼'}
              </button>
            </div>

            {/* Mobile: just the ➕ icon (opens dropdown) */}
            <button onClick={() => setAddOpen(o => !o)}
              className={`sm:hidden p-2 rounded-lg text-lg transition-colors ${isAddActive || addOpen ? 'bg-navy-700' : 'hover:bg-white/10'}`}>
              ➕
            </button>

            {/* Dropdown */}
            {addOpen && (
              <div className="absolute right-0 top-full mt-2 w-48 bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-hidden z-50">
                <Link href="/add"
                  className={`flex items-center gap-3 px-4 py-3 text-sm hover:bg-blue-50 transition-colors ${pathname === '/add' ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-800'}`}>
                  <span className="text-xl">🃏</span>
                  <div>
                    <p className="font-bold text-sm leading-tight">Single Card</p>
                    <p className="text-xs text-gray-400">Voice + photo, one at a time</p>
                  </div>
                </Link>
                <div className="border-t border-gray-100" />
                <Link href="/bulk-add"
                  className={`flex items-center gap-3 px-4 py-3 text-sm hover:bg-blue-50 transition-colors ${pathname === '/bulk-add' ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-800'}`}>
                  <span className="text-xl">📦</span>
                  <div>
                    <p className="font-bold text-sm leading-tight">Batch Upload</p>
                    <p className="text-xs text-gray-400">Shoot many cards, review all at once</p>
                  </div>
                </Link>
              </div>
            )}
          </div>
        )}

        {/* Cart */}
        <Link href="/cart" title="Your cart"
          className={`relative ml-1 p-2 rounded-lg transition-colors ${
            pathname === '/cart' ? 'bg-green-600' : 'hover:bg-white/10'
          }`}>
          <span className="text-lg">🛒</span>
          {cartCount > 0 && (
            <span className="absolute -top-1 -right-1 bg-green-500 text-white text-xs font-black w-5 h-5 rounded-full flex items-center justify-center leading-none">
              {cartCount}
            </span>
          )}
        </Link>

        {/* Admin: store link + logout */}
        {isAdmin && (
          <>
            <Link href="/shop" title="Storefront"
              className={`p-2 rounded-lg text-lg transition-colors ${pathname === '/shop' ? 'bg-navy-700' : 'hover:bg-white/10'}`}>
              🏷️
            </Link>
            <button
              onClick={() => signOut({ callbackUrl: '/' })}
              title="Sign out"
              className="ml-1 p-2 rounded-lg text-white/50 hover:text-white hover:bg-white/10 transition-colors text-sm font-bold"
            >
              ⎋
            </button>
          </>
        )}

        {/* Public: login link */}
        {!isAdmin && status !== 'loading' && (
          <Link href="/login"
            className="ml-1 px-3 py-2 rounded-lg text-sm font-medium text-white/50 hover:text-white hover:bg-white/10 transition-colors">
            Login
          </Link>
        )}
      </div>
    </nav>
  )
}
