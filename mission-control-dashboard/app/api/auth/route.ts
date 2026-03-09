import { NextRequest, NextResponse } from 'next/server'
import { createSession, verifyPassword, SESSION_COOKIE } from '@/lib/auth'
import { getSupabaseClient } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { username, password } = body

    if (!username || !password) {
      return NextResponse.json({ error: 'Username and password required' }, { status: 400 })
    }

    // Look up user in Supabase
    const sb = getSupabaseClient()
    if (sb) {
      const { data: user, error } = await sb
        .from('admin_users')
        .select('id, username, password_hash, display_name')
        .eq('username', username.toLowerCase())
        .single()

      if (error || !user) {
        return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 })
      }

      // Verify password using bcrypt
      const valid = await verifyPassword(password, user.password_hash)
      if (!valid) {
        return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 })
      }

      // Create JWT session
      const token = await createSession({
        id: user.id,
        username: user.username,
        displayName: user.display_name || user.username,
      })

      const res = NextResponse.json({ ok: true, user: { username: user.username, displayName: user.display_name } })
      res.cookies.set(SESSION_COOKIE, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 60 * 60 * 24, // 24 hours
        path: '/',
      })
      return res
    }

    // Fallback: env-based auth (dev mode)
    const envKey = process.env.DASHBOARD_API_KEY
    if (!envKey || password === envKey) {
      const token = await createSession({
        id: 'dev-user',
        username: username || 'admin',
        displayName: username || 'Admin',
      })

      const res = NextResponse.json({ ok: true })
      res.cookies.set(SESSION_COOKIE, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 60 * 60 * 24,
        path: '/',
      })
      return res
    }

    return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 })
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
}

/** DELETE /api/auth — Logout */
export async function DELETE() {
  const res = NextResponse.json({ ok: true })
  res.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 0,
    path: '/',
  })
  return res
}

/** GET /api/auth — Check session */
export async function GET(req: NextRequest) {
  const { verifySession, SESSION_COOKIE: COOKIE } = await import('@/lib/auth')
  const token = req.cookies.get(COOKIE)?.value
  if (!token) {
    return NextResponse.json({ authenticated: false }, { status: 401 })
  }

  const session = await verifySession(token)
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 })
  }

  return NextResponse.json({
    authenticated: true,
    user: { username: session.username, displayName: session.displayName },
  })
}
