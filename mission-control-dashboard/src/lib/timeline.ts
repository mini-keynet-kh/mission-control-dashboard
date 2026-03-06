/**
 * P6: Memory Timeline
 * Searchable journal of project events, decisions, lessons.
 * Derived from activities + manual entries.
 */

import type { Activity, TimelineEntry } from '../models'

const ENTRY_KINDS: Record<string, TimelineEntry['kind']> = {
  commit:    'proof',
  deployed:  'milestone',
  blocked:   'blocker',
  resolved:  'event',
  decided:   'decision',
  lesson:    'lesson',
  done:      'milestone',
  started:   'event',
  escalated: 'blocker',
}

function detectKind(action: string, context: string): TimelineEntry['kind'] {
  const combined = `${action} ${context}`.toLowerCase()
  for (const [keyword, kind] of Object.entries(ENTRY_KINDS)) {
    if (combined.includes(keyword)) return kind
  }
  return 'event'
}

function toDateStr(iso: string): string {
  try { return iso.slice(0, 10) } catch { return '2026-01-01' }
}

/**
 * Convert activities to timeline entries.
 */
export function activitiesToTimeline(activities: Activity[]): TimelineEntry[] {
  return activities.map((a, i) => ({
    id: `tl-${i}-${a.id}`,
    projectId: a.projectId,
    agentId: undefined,
    date: toDateStr(a.at),
    timestamp: a.at,
    kind: detectKind(a.action, a.context),
    title: `${a.actor}: ${a.action}`,
    body: a.context,
    tags: [a.actor, a.action.toLowerCase(), a.level],
    actor: a.actor,
  }))
}

/**
 * Group timeline entries by date (YYYY-MM-DD), newest first.
 */
export function groupByDate(entries: TimelineEntry[]): Record<string, TimelineEntry[]> {
  const sorted = [...entries].sort((a, b) => b.timestamp.localeCompare(a.timestamp))
  const groups: Record<string, TimelineEntry[]> = {}
  for (const e of sorted) {
    if (!groups[e.date]) groups[e.date] = []
    groups[e.date].push(e)
  }
  return groups
}

/**
 * Filter timeline entries by search query, project, agent, or kind.
 */
export function filterTimeline(
  entries: TimelineEntry[],
  opts: { query?: string; projectId?: string; agentId?: string; kind?: TimelineEntry['kind'] }
): TimelineEntry[] {
  let out = entries
  const q = opts.query?.toLowerCase()
  if (q) out = out.filter((e) => `${e.title} ${e.body} ${e.tags.join(' ')}`.toLowerCase().includes(q))
  if (opts.projectId) out = out.filter((e) => e.projectId === opts.projectId)
  if (opts.agentId) out = out.filter((e) => e.agentId === opts.agentId)
  if (opts.kind) out = out.filter((e) => e.kind === opts.kind)
  return out
}

export const KIND_ICONS: Record<TimelineEntry['kind'], string> = {
  event: '📌',
  decision: '🧭',
  lesson: '💡',
  milestone: '🏁',
  blocker: '🚧',
  proof: '🔗',
}

export const KIND_COLORS: Record<TimelineEntry['kind'], string> = {
  event: 'info',
  decision: 'warning',
  lesson: 'ok',
  milestone: 'ok',
  blocker: 'danger',
  proof: 'info',
}
