import { NextResponse } from 'next/server'
import { ok, err } from '../_lib/response'
import { fetchSessions, sessionsToAgents } from '../_lib/server-data'

export const dynamic = 'force-dynamic'

/** GET /api/agents — list all agents with live status */
export async function GET() {
  try {
    const sessions = await fetchSessions()
    const agents = sessionsToAgents(sessions)
    return ok(agents)
  } catch (e: any) {
    return err(e?.message ?? 'Failed to fetch agents', 500)
  }
}
