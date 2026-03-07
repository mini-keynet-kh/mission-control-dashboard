import { NextRequest } from 'next/server'
import { ok, err } from '../../_lib/response'
import { fetchSessions, sessionsToAgents, fetchChannelMessages } from '../../_lib/server-data'
import { buildAgentDetail } from '../../../../src/lib/agent-control'

export const dynamic = 'force-dynamic'

/** GET /api/agents/:id — agent detail (overview + ACC 6-tab data) */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    // Fetch sessions + channel messages in parallel for richer detail
    const [sessions, coderMsgs] = await Promise.all([
      fetchSessions(),
      fetchChannelMessages('#coder', 50),
    ])
    const agents = sessionsToAgents(sessions)
    const agent = agents.find((a: any) => a.name.toLowerCase().includes(id) || a.id === id)
    if (!agent) return err(`Agent "${id}" not found`, 404)

    // Derive activities from channel messages for timeline
    const activities = coderMsgs
      .filter((m: any) => m?.content)
      .map((m: any, i: number) => ({
        id: `act-api-${i}`,
        actor: m?.author?.username ?? m?.author ?? 'unknown',
        action: 'Message',
        context: `[#coder] ${String(m.content).slice(0, 120)}`,
        at: m?.timestamp ?? new Date().toISOString(),
        level: /blocked|error|fail/i.test(m.content) ? 'warn' as const : 'info' as const,
      }))

    const detail = buildAgentDetail(id, agents as any, activities)
    return ok({ agent, detail })
  } catch (e: any) {
    return err(e?.message ?? 'Failed to fetch agent detail', 500)
  }
}
