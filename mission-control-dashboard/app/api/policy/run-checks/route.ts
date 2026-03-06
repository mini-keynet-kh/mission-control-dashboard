import { NextRequest } from 'next/server'
import { ok, err } from '../../_lib/response'
import { runPolicyChecks } from '../../../../src/lib/agent-control'
import { fetchSessions, sessionsToAgents } from '../../_lib/server-data'
import { seedActivities, seedBlockers } from '../../../../src/data'

export const dynamic = 'force-dynamic'

/** POST /api/policy/run-checks — run policy checks against live agent data */
export async function POST(_req: NextRequest) {
  try {
    const sessions = await fetchSessions()
    const agents = sessionsToAgents(sessions)
    // Activities/blockers still seed until live channel parsing is wired
    const checks = runPolicyChecks(agents as any, seedActivities, seedBlockers)
    return ok(checks)
  } catch (e: any) {
    return err(e?.message ?? 'Failed to run policy checks', 500)
  }
}
