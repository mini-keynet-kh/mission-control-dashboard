/**
 * P7: Notifications & Escalations
 * Detects START/BLOCKED/DONE events from activity feed.
 * Generates manager summary feed for #mission-control.
 */

import type { Activity, AgentStatus, Blocker, Task } from '../models'

export type NotificationKind = 'START' | 'DONE' | 'BLOCKED' | 'SLA_BREACH' | 'SLA_WARN' | 'ESCALATION' | 'CHECKPOINT'

export interface Notification {
  id: string
  kind: NotificationKind
  severity: 'info' | 'warning' | 'critical'
  actor: string
  message: string
  timestamp: string
  projectId?: string
  requiresEscalation: boolean
}

const MISSION_CONTROL_CHANNEL = 'channel:1476954060912459857'

// Pattern matchers for activity text
const START_PAT    = /\bSTART(?:ED)?\b/i
const DONE_PAT     = /\bDONE\b.*✅|✅.*\bDONE\b|\bDONE\b/i
const BLOCKED_PAT  = /\bBLOCKED\b/i
const CHECKPOINT_PAT = /checkpoint|progress|update/i

/**
 * Derive notifications from activity feed.
 */
export function deriveNotifications(
  activities: Activity[],
  tasks: Task[],
  blockers: Blocker[],
  agents: AgentStatus[],
  now = Date.now()
): Notification[] {
  const notifications: Notification[] = []

  // Activity-based: START / DONE / BLOCKED / CHECKPOINT
  for (const a of activities.slice(0, 50)) {
    const text = a.context
    if (BLOCKED_PAT.test(text)) {
      notifications.push({
        id: `notif-blk-${a.id}`,
        kind: 'BLOCKED',
        severity: 'critical',
        actor: a.actor,
        message: `🚧 BLOCKED: ${a.actor} — ${text.slice(0, 80)}`,
        timestamp: a.at,
        projectId: a.projectId,
        requiresEscalation: true,
      })
    } else if (DONE_PAT.test(text)) {
      notifications.push({
        id: `notif-done-${a.id}`,
        kind: 'DONE',
        severity: 'info',
        actor: a.actor,
        message: `✅ DONE: ${a.actor} — ${text.slice(0, 80)}`,
        timestamp: a.at,
        projectId: a.projectId,
        requiresEscalation: false,
      })
    } else if (START_PAT.test(text)) {
      notifications.push({
        id: `notif-start-${a.id}`,
        kind: 'START',
        severity: 'info',
        actor: a.actor,
        message: `🚀 START: ${a.actor} — ${text.slice(0, 80)}`,
        timestamp: a.at,
        projectId: a.projectId,
        requiresEscalation: false,
      })
    } else if (CHECKPOINT_PAT.test(text)) {
      notifications.push({
        id: `notif-cp-${a.id}`,
        kind: 'CHECKPOINT',
        severity: 'info',
        actor: a.actor,
        message: `📍 CHECKPOINT: ${a.actor} — ${text.slice(0, 80)}`,
        timestamp: a.at,
        projectId: a.projectId,
        requiresEscalation: false,
      })
    }
  }

  // SLA violations from tasks
  for (const t of tasks) {
    if (t.status === 'Done') continue
    const ageMin = (now - new Date(t.createdAt).getTime()) / 60000
    if (ageMin > t.slaMinutes) {
      const overMin = Math.round(ageMin - t.slaMinutes)
      notifications.push({
        id: `notif-sla-${t.id}`,
        kind: 'SLA_BREACH',
        severity: 'critical',
        actor: t.assignee,
        message: `⏰ SLA BREACH: "${t.title.slice(0, 50)}" — ${overMin}m over limit`,
        timestamp: new Date(now).toISOString(),
        projectId: t.projectId,
        requiresEscalation: overMin > 60,
      })
    } else if (ageMin > t.slaMinutes * 0.8) {
      const remMin = Math.round(t.slaMinutes - ageMin)
      notifications.push({
        id: `notif-slawarn-${t.id}`,
        kind: 'SLA_WARN',
        severity: 'warning',
        actor: t.assignee,
        message: `⚠️ SLA WARNING: "${t.title.slice(0, 50)}" — ${remMin}m remaining`,
        timestamp: new Date(now).toISOString(),
        projectId: t.projectId,
        requiresEscalation: false,
      })
    }
  }

  // Critical blocker escalations (>8h)
  for (const b of blockers) {
    if (b.resolved) continue
    const ageH = (now - new Date(b.openedAt).getTime()) / 3600000
    if (ageH > 8) {
      notifications.push({
        id: `notif-blkage-${b.id}`,
        kind: 'ESCALATION',
        severity: 'critical',
        actor: b.owner,
        message: `🚨 ESCALATION: Blocker unresolved ${Math.round(ageH)}h — "${b.title.slice(0, 60)}"`,
        timestamp: new Date(now).toISOString(),
        projectId: b.projectId,
        requiresEscalation: true,
      })
    }
  }

  // Sort: critical first, then newest
  return notifications
    .sort((a, b) => {
      const sev = { critical: 0, warning: 1, info: 2 }
      return (sev[a.severity] - sev[b.severity]) || b.timestamp.localeCompare(a.timestamp)
    })
    .slice(0, 40)
}

/**
 * Build a manager summary message for #mission-control.
 * Called when posting digest to Discord.
 */
export function buildManagerSummary(
  notifications: Notification[],
  agentCount: number,
  openBlockers: number,
  doneCount: number,
  healthScore: number
): string {
  const ts = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Phnom_Penh' })
  const escalations = notifications.filter((n) => n.requiresEscalation)
  const critical = notifications.filter((n) => n.severity === 'critical')

  return [
    `📊 **Mission Control Summary** — ${ts} GMT+7`,
    ``,
    `**Portfolio:** Health ${healthScore}/100 · ${agentCount} agents · ${openBlockers} open blockers · ${doneCount} done today`,
    ``,
    escalations.length > 0
      ? `🚨 **Escalations requiring action (${escalations.length}):**\n${escalations.slice(0, 3).map((n) => `  • ${n.message}`).join('\n')}`
      : `✅ No escalations pending`,
    ``,
    critical.length > 0
      ? `🔴 **Critical alerts:**\n${critical.slice(0, 3).map((n) => `  • ${n.message}`).join('\n')}`
      : ``,
    ``,
    `_Auto-generated by Mission Control Dashboard_`,
  ].filter(Boolean).join('\n')
}

export { MISSION_CONTROL_CHANNEL }
