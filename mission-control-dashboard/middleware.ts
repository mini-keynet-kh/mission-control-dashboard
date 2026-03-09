/**
 * middleware.ts — JWT-based auth guard
 * Protects all routes except /login and /api/auth
 * Validates JWT session cookie using `jose` (Edge Runtime compatible)
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { jwtVerify } from 'jose'

const JWT_SECRET = new TextEncoder().encode(
  process.env.JWT_SECRET || process.env.DASHBOARD_SESSION_SECRET || 'mcd-dev-secret-change-me'
)

const SESSION_COOKIE = 'mcd-session'

// Paths that don't require authentication
const PUBLIC_PATHS = ['/login', '/api/auth', '/api/gateway', '/_next', '/favicon.ico']

async function isValidSession(token: string): Promise<boolean> {
  try {
    await jwtVerify(token, JWT_SECRET, {
      issuer: 'mcd',
      audience: 'mcd-dashboard',
    })
    return true
  } catch {
    return false
  }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  // Skip public paths
  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) {
    return NextResponse.next()
  }

  // Get session token
  const token = req.cookies.get(SESSION_COOKIE)?.value

  // API routes: require valid session or API key
  if (pathname.startsWith('/api/')) {
    // Check API key header first
    const apiKey = req.headers.get('x-api-key')
    const validKey = process.env.DASHBOARD_API_KEY
    if (validKey && apiKey === validKey) {
      return NextResponse.next()
    }

    // Check JWT session
    if (token && await isValidSession(token)) {
      return NextResponse.next()
    }

    // Dev mode: no key configured = allow
    if (!validKey && !process.env.JWT_SECRET && !process.env.DASHBOARD_SESSION_SECRET) {
      return NextResponse.next()
    }

    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Page routes: require valid JWT session
  if (!token || !(await isValidSession(token))) {
    // Dev mode: no secret configured = allow
    if (!process.env.JWT_SECRET && !process.env.DASHBOARD_SESSION_SECRET) {
      return NextResponse.next()
    }

    return NextResponse.redirect(new URL('/login', req.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
