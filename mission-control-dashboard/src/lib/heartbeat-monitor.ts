/**
 * Heartbeat / Activity Monitor — P3
 * SLA rules:
 *   >15m no update → AT-RISK
 *   Missed 2+ consecutive checkpoints → BLOCKED
 */

import type { AgentStatus, Activity } from '../models'

export type HeartbeatSlaState = 'ok' | 'at-risk' | 'blocked'

export interface HeartbeatEntry {
  agentName: string
  agentId: string
  state: AgentStatus['state']
  currentTask?: string
  lastUpdateAt: string       // ISO
  lastUpdateAgo: number      // ms since last update
  slaState: HeartbeatSlaState
  missedCheckpoints: number
  checkpointSlaMinutes: number
}

const CHECKPOINT_SLA_MS = 15 * 60 * 1000   // 15 minutes
const BLOCKED_THRESHOLD = 2                  // missed checkpoints → BLOCKED

/**
 * Derive heartbeat SLA state from time since last update.
 */
export function computeHeartbeatSla(
  lastUpdateAt: string,
  missedCheckpoints: number,
  now = Date.now()
): HeartbeatSlaState {
  const elapsed = now - new Date(lastUpdateAt).getTime()
  if (missedCheckpoints >= BLOCKED_THRESHOLD) return 'blocked'
  if (elapsed > CHECKPOINT_SLA_MS) return 'at-risk'
  return 'ok'
}

/**
 * Derive last update time per agent from activity feed.
 * Maps agentName (lowercase) → most recent activity ISO timestamp.
 */
export function deriveLastUpdateMap(activities: Activity[]): Record<string, string> {
  const map: Record<string, string> = {}
  for (const a of activities) {
    const key = a.actor.toLowerCase().replace(/[^a-z0-9-]/g, '')
    if (!map[key] || new Date(a.at) > new Date(map[key])) {
      map[key] = a.at
    }
  }
  return map
}

/**
 * Compute missed checkpoints: how many 15m windows have passed since last update.
 */
export function computeMissedCheckpoints(lastUpdateAt: string, now = Date.now()): number {
  const elapsed = now - new Date(lastUpdateAt).getTime()
  return Math.max(0, Math.floor(elapsed / CHECKPOINT_SLA_MS) - 1)
}

/**
 * Build full heartbeat monitor entries for all active agents.
 */
export function buildHeartbeatMonitor(
  agents: AgentStatus[],
  activities: Activity[],
  now = Date.now()
): HeartbeatEntry[] {
  const lastUpdateMap = deriveLastUpdateMap(activities)

  return agents.map((a) => {
    const agentKey = a.name.toLowerCase().replace(/[^a-z0-9-]/g, '')
    // Find best match in activity map
    const matchKey = Object.keys(lastUpdateMap).find((k) => agentKey.includes(k) || k.includes(agentKey))
    const lastUpdateAt = matchKey ? lastUpdateMap[matchKey] : a.heartbeatAt
    const lastUpdateAgo = now - new Date(lastUpdateAt).getTime()
    const missed = computeMissedCheckpoints(lastUpdateAt, now)
    const slaState = a.state === 'Idle' || a.state === 'Offline'
      ? 'ok'
      : computeHeartbeatSla(lastUpdateAt, missed, now)

    return {
      agentName: a.name,
      agentId: a.id,
      state: a.state,
      currentTask: a.currentTask,
      lastUpdateAt,
      lastUpdateAgo,
      slaState,
      missedCheckpoints: missed,
      checkpointSlaMinutes: 15,
    }
  })
}

export function fmtElapsed(ms: number): string {
  const m = Math.floor(ms / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  return `${Math.floor(m / 60)}h ${m % 60}m ago`
}
