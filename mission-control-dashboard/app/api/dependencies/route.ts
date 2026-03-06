import { ok } from '../_lib/response'
import { buildDependencyGraph } from '../../../src/lib/agent-control'
import { seedBlockers } from '../../../src/data'

export const dynamic = 'force-dynamic'

/** GET /api/dependencies — agent/blocker dependency graph */
export async function GET() {
  // Use seed blockers for graph structure; live enrichment happens client-side
  const graph = buildDependencyGraph(seedBlockers)
  return ok(graph)
}
