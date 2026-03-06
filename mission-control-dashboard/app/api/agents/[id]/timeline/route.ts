import { NextRequest } from 'next/server'
import { ok, err } from '../../../_lib/response'
import { fetchChannelMessages } from '../../../_lib/server-data'

export const dynamic = 'force-dynamic'

/** GET /api/agents/:id/timeline — recent activity timeline for agent (from #coder reads) */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    // Read recent messages from #coder and filter to those mentioning this agent
    const messages = await fetchChannelMessages('#coder', 30)
    const agentMentions = messages.filter((m: any) =>
      (m.content ?? '').toLowerCase().includes(id) ||
      (m.authorName ?? '').toLowerCase().includes(id)
    )
    const timeline = agentMentions.map((m: any, i: number) => ({
      id: `tl-${id}-${i}`,
      date: (m.timestamp ?? new Date().toISOString()).slice(0, 10),
      timestamp: m.timestamp ?? new Date().toISOString(),
      kind: 'event',
      title: `${m.authorName ?? 'unknown'}: ${(m.content ?? '').slice(0, 80)}`,
      body: m.content ?? '',
      tags: [id],
      actor: m.authorName ?? 'unknown',
      sourceMessageId: m.id,
      sourceChannel: 'channel:1476954160376315975',
      sourceChannelName: '#coder',
    }))
    return ok(timeline)
  } catch (e: any) {
    return err(e?.message ?? 'Failed to fetch agent timeline', 500)
  }
}
