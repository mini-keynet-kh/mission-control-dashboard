import { NextRequest } from 'next/server'
import { ok, err } from '../../../_lib/response'
import { AGENT_DOCS } from '../../../../../src/lib/agent-control'

export const dynamic = 'force-dynamic'

/** GET /api/agents/:id/docs — workspace docs (AGENTS.md, HEARTBEAT.md, etc.) */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const docs = AGENT_DOCS[id]
    if (!docs) return ok({ agentsMd: null, heartbeatMd: null, note: `No docs configured for agent "${id}"` })
    return ok(docs)
  } catch (e: any) {
    return err(e?.message ?? 'Failed to fetch agent docs', 500)
  }
}
