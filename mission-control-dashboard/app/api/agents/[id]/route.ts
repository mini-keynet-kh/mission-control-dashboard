import { NextRequest } from 'next/server'
import { ok, err } from '../../_lib/response'
import { fetchSessions, sessionsToAgents } from '../../_lib/server-data'
import { buildAgentDetail } from '../../../../src/lib/agent-control'

export const dynamic = 'force-dynamic'

/** GET /api/agents/:id — agent detail (overview + ACC 6-tab data) */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const sessions = await fetchSessions()
    const agents = sessionsToAgents(sessions)
    const agent = agents.find((a: any) => a.name.toLowerCase().includes(id) || a.id === id)
    if (!agent) return err(`Agent "${id}" not found`, 404)
    const detail = buildAgentDetail(id, agents as any, [])
    return ok({ agent, detail })
  } catch (e: any) {
    return err(e?.message ?? 'Failed to fetch agent detail', 500)
  }
}
