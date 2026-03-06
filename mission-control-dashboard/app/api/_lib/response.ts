import { NextResponse } from 'next/server'

export type ApiEnvelope<T> = {
  ok: true
  data: T
  stale?: boolean
  staleAgeMs?: number
  ts: string
} | {
  ok: false
  error: string
  ts: string
}

export function ok<T>(data: T, stale = false, staleAgeMs?: number): NextResponse {
  const body: ApiEnvelope<T> = { ok: true, data, stale, ...(staleAgeMs != null ? { staleAgeMs } : {}), ts: new Date().toISOString() }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Cache-Control': stale ? 'no-store' : 'public, max-age=10, stale-while-revalidate=20',
    'X-Stale': String(stale),
  }
  return new NextResponse(JSON.stringify(body), { status: 200, headers })
}

export function err(message: string, status = 503): NextResponse {
  const body: ApiEnvelope<null> = { ok: false, error: message, ts: new Date().toISOString() }
  return new NextResponse(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}

export function staleOrErr(result: { data: null; error: string } | { data: any; stale: any; ageMs?: number }): NextResponse {
  if ((result as any).error) return err((result as any).error)
  return ok((result as any).data, (result as any).stale, (result as any).ageMs)
}
