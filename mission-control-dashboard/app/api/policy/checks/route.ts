import { ok } from '../../_lib/response'
import { runPolicyChecks } from '../../../../src/lib/agent-control'
import { seedAgents, seedActivities, seedBlockers } from '../../../../src/data'

export const dynamic = 'force-dynamic'

/** GET /api/policy/checks — policy drift checks (static seed data) */
export async function GET() {
  const checks = runPolicyChecks(seedAgents, seedActivities, seedBlockers)
  return ok(checks)
}
