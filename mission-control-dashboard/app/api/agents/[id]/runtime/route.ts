import { NextRequest } from 'next/server'
import { ok, err } from '../../../_lib/response'
import { AGENT_TOOL_CONFIG } from '../../../../../src/lib/agent-control'

export const dynamic = 'force-dynamic'

/** GET /api/agents/:id/runtime — runtime config (allowed tools, channel bindings, thinking mode) */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const config = AGENT_TOOL_CONFIG[id]
    if (!config) return ok({ allowed: [], denied: [], channelBindings: {}, note: `No runtime config for "${id}"` })
    return ok(config)
  } catch (e: any) {
    return err(e?.message ?? 'Failed to fetch agent runtime config', 500)
  }
}
