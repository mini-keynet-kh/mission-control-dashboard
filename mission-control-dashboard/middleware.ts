/**
 * middleware.ts — Auth guard for public exposure
 * Validates API key header or session cookie for API routes
 * Redirects to login for unauthenticated page requests
 */

import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

// Public paths that don't require auth
const PUBLIC_PATHS = ['/login', '/api/auth']

// API paths that require API key
const PROTECTED_API = ['/api/agents', '/api/sync', '/api/dependencies']

// Dashboard paths that require session
const PROTECTED_PAGES = ['/']

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  // Skip public paths
  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) {
    return NextResponse.next()
  }

  // API routes: check API key header
  if (pathname.startsWith('/api/')) {
    const apiKey = req.headers.get('x-api-key')
    const validKey = process.env.DASHBOARD_API_KEY
    
    // If no key configured, allow (development mode)
    if (!validKey) return NextResponse.next()
    
    // If protected API path, validate key
    if (PROTECTED_API.some((p) => pathname.startsWith(p))) {
      if (apiKey !== validKey) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
    }
    return NextResponse.next()
  }

  // Page routes: check session cookie
  const session = req.cookies.get('mcd-session')
  const validSession = process.env.DASHBOARD_SESSION_SECRET
  
  // If no secret configured, allow (development mode)
  if (!validSession) return NextResponse.next()
  
  if (PROTECTED_PAGES.includes(pathname) && session?.value !== validSession) {
    return NextResponse.redirect(new URL('/login', req.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
