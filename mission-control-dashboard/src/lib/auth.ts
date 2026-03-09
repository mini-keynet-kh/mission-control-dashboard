/**
 * Auth utilities for MCD — JWT sessions + bcrypt password hashing
 * Uses `jose` for Edge Runtime compatibility (middleware)
 * Uses `bcryptjs` for password hashing (API routes only, not Edge)
 */
import { SignJWT, jwtVerify, type JWTPayload } from 'jose'

const JWT_SECRET = new TextEncoder().encode(
  process.env.JWT_SECRET || process.env.DASHBOARD_SESSION_SECRET || 'mcd-dev-secret-change-me'
)

const JWT_ISSUER = 'mcd'
const JWT_AUDIENCE = 'mcd-dashboard'
const JWT_EXPIRY = '24h'

export interface MCDSession extends JWTPayload {
  sub: string       // user id
  username: string
  displayName: string
  role?: string
  scopes?: string[]
}

/** Create a signed JWT for the given user */
export async function createSession(user: {
  id: string
  username: string
  displayName: string
  role?: string
  scopes?: string[]
}): Promise<string> {
  return new SignJWT({
    username: user.username,
    displayName: user.displayName,
    role: user.role || 'admin',
    scopes: user.scopes || ['admin', 'gateway:read'],
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setExpirationTime(JWT_EXPIRY)
    .sign(JWT_SECRET)
}

/** Verify and decode a JWT session token */
export async function verifySession(token: string): Promise<MCDSession | null> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    })
    return payload as MCDSession
  } catch {
    return null
  }
}

/**
 * Hash password using bcrypt (cost factor 12)
 * Only use in API routes (Node.js runtime), NOT Edge/middleware
 */
export async function hashPassword(password: string): Promise<string> {
  const bcrypt = await import('bcryptjs')
  return bcrypt.hash(password, 12)
}

/**
 * Verify password against stored bcrypt hash
 * Only use in API routes (Node.js runtime), NOT Edge/middleware
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const bcrypt = await import('bcryptjs')
  return bcrypt.compare(password, storedHash)
}

export const SESSION_COOKIE = 'mcd-session'
