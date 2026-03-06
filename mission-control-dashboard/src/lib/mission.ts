/**
 * P5: Mission Statement — Global Goal Anchor
 * Source of truth for prioritization, task generation, and team alignment.
 */

import type { MissionStatement } from '../models'

export const MISSION: MissionStatement = {
  title: 'OpenClaw Operations Mission',
  statement:
    'Build, ship, and operate high-quality software products at speed — with full traceability, no silent execution, and every agent accountable to Ly.',
  goals: [
    'Deliver Resort Tracker MVP to production by target date',
    'Maintain Mission Control Dashboard as live operational nerve center',
    'Zero unresolved blockers older than 8 hours',
    'Every agent posts proof-of-work on every non-trivial task',
    'SLA: progress checkpoint ≤15 minutes during active work',
  ],
  principles: [
    'No silent execution — START, checkpoint, DONE with proof',
    'OpenClaw-first — live data from runtime, not stale mocks',
    'Blocker escalation is mandatory — never sit on a blocked task',
    'Evidence-based — commits, screenshots, and message links as proof',
    'Quality over speed — no model downgrade without Ly approval',
  ],
  updatedAt: '2026-03-06T00:00:00+07:00',
}

/**
 * Returns true if a task title/context aligns with the mission goals.
 * Used for task prioritization scoring.
 */
export function missionAlignmentScore(text: string): number {
  const t = text.toLowerCase()
  let score = 0
  if (/resort.tracker|firebase|auth|receipt|approval/i.test(t)) score += 30
  if (/mission.control|dashboard|openclaw/i.test(t)) score += 20
  if (/blocker|blocked|escalat/i.test(t)) score += 15
  if (/proof|commit|evidence|done/i.test(t)) score += 10
  if (/sla|checkpoint|progress/i.test(t)) score += 10
  return Math.min(100, score)
}
