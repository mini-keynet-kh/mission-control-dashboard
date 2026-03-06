import { NextRequest } from 'next/server'
import { ok, err } from '../_lib/response'
import { createClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''

function getServiceClient() {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return null
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/**
 * POST /api/sync — persist dashboard state to Supabase
 * Body: { table: string, action: 'upsert' | 'insert', rows: any[] }
 * Uses service_role key (server-side only, never exposed to browser)
 */
export async function POST(req: NextRequest) {
  const sb = getServiceClient()
  if (!sb) return err('Supabase not configured (missing SERVICE_ROLE_KEY)', 503)

  try {
    const body = await req.json()
    const { table, action, rows } = body

    if (!table || !rows || !Array.isArray(rows)) {
      return err('Invalid body: need { table, action, rows[] }', 400)
    }

    const allowed = ['projects', 'tasks', 'agents', 'blockers', 'activities', 'audit_events', 'review_requests']
    if (!allowed.includes(table)) {
      return err(`Table "${table}" not in allowlist`, 403)
    }

    if (action === 'upsert') {
      const { data, error } = await sb.from(table).upsert(rows, { onConflict: 'id' })
      if (error) return err(error.message, 500)
      return ok({ synced: rows.length, table, action: 'upsert' })
    }

    if (action === 'insert') {
      const { data, error } = await sb.from(table).insert(rows)
      if (error) return err(error.message, 500)
      return ok({ synced: rows.length, table, action: 'insert' })
    }

    return err(`Unknown action "${action}"`, 400)
  } catch (e: any) {
    return err(e?.message ?? 'Sync failed', 500)
  }
}
