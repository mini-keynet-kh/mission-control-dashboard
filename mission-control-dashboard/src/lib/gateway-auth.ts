import { NextResponse, type NextRequest } from 'next/server'
import { jwtVerify } from 'jose'

const JWT_SECRET = new TextEncoder().encode(
  process.env.JWT_SECRET || 'mcd-dev-secret-change-me'
)

const ALLOWED_ORIGINS = [
  'https://mcd-openclaw.netlify.app',
  'http://localhost:3000',
]

/** CORS headers for gateway routes */
export function corsHeaders(origin?: string | null): Record<string, string> {
  const allowed = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
  }
}

/** Handle CORS preflight */
export function handlePreflight(req: NextRequest): NextResponse | null {
  if (req.method === 'OPTIONS') {
    const origin = req.headers.get('origin')
    return new NextResponse(null, { status: 204, headers: corsHeaders(origin) })
  }
  return null
}

export interface GatewayAuthResult {
  valid: boolean
  scopes: string[]
  error?: string
  status?: number
}

/**
 * Validate Bearer JWT with gateway:read or admin scope
 * Returns auth result with scopes
 */
export async function validateGatewayAuth(req: NextRequest): Promise<GatewayAuthResult> {
  // Check Authorization header (Bearer token)
  const authHeader = req.headers.get('authorization')
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7)
    try {
      const { payload } = await jwtVerify(token, JWT_SECRET, {
        issuer: 'mcd',
        audience: 'mcd-dashboard',
      })

      const scopes: string[] = (payload.scopes as string[]) || []
      const isAdmin = payload.role === 'admin' || scopes.includes('admin')
      const hasGatewayRead = scopes.includes('gateway:read')

      if (!isAdmin && !hasGatewayRead) {
        return { valid: false, scopes, error: 'Insufficient scope: requires gateway:read or admin', status: 403 }
      }

      return { valid: true, scopes }
    } catch {
      return { valid: false, scopes: [], error: 'Invalid or expired token', status: 401 }
    }
  }

  // Check session cookie (for browser-based dashboard access)
  const sessionToken = req.cookies.get('mcd-session')?.value
  if (sessionToken) {
    try {
      await jwtVerify(sessionToken, JWT_SECRET, {
        issuer: 'mcd',
        audience: 'mcd-dashboard',
      })
      // Session cookie users have implicit gateway:read
      return { valid: true, scopes: ['gateway:read'] }
    } catch {
      return { valid: false, scopes: [], error: 'Invalid session', status: 401 }
    }
  }

  return { valid: false, scopes: [], error: 'Missing Authorization header or session', status: 401 }
}

/** Wrap handler with auth + CORS */
export function withGatewayAuth(
  handler: (req: NextRequest) => Promise<NextResponse>
) {
  return async (req: NextRequest): Promise<NextResponse> => {
    // CORS preflight
    const preflight = handlePreflight(req)
    if (preflight) return preflight

    const origin = req.headers.get('origin')
    const cors = corsHeaders(origin)

    // Auth check
    const auth = await validateGatewayAuth(req)
    if (!auth.valid) {
      return NextResponse.json(
        { error: auth.error },
        { status: auth.status || 401, headers: cors }
      )
    }

    // Execute handler and add CORS headers
    const response = await handler(req)
    for (const [key, value] of Object.entries(cors)) {
      response.headers.set(key, value)
    }
    return response
  }
}
