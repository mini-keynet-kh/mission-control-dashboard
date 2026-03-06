import { NextRequest } from 'next/server'
import { ok, err } from '../../../_lib/response'
import { AGENT_SKILLS } from '../../../../../src/lib/agent-control'

export const dynamic = 'force-dynamic'

/** GET /api/agents/:id/skills — installed skills for agent */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const skills = AGENT_SKILLS[id] ?? []
    return ok(skills)
  } catch (e: any) {
    return err(e?.message ?? 'Failed to fetch agent skills', 500)
  }
}
