import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const DASHBOARD_KEY = process.env.DASHBOARD_API_KEY ?? ''
const SESSION_SECRET = process.env.DASHBOARD_SESSION_SECRET ?? 'dev-session-secret'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { key } = body

    // If no key configured, accept any (dev mode)
    if (!DASHBOARD_KEY || key === DASHBOARD_KEY) {
      const res = NextResponse.json({ ok: true })
      res.cookies.set('mcd-session', SESSION_SECRET, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 60 * 60 * 24, // 24 hours
        path: '/',
      })
      return res
    }

    return NextResponse.json({ error: 'Invalid key' }, { status: 401 })
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
}
