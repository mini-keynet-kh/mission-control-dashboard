/**
 * Rules Engine — Mission Control Dashboard v1
 * Evaluates alert conditions and generates AlertItems.
 * Rules are stateless: evaluated on every data load.
 */

import type { AgentStatus, AlertItem, Blocker, Task } from '../models'

export type RuleId =
  | 'sla-breach'
  | 'sla-warn'
  | 'blocker-critical-age'
  | 'blocker-warning-age'
  | 'agent-offline'
  | 'agent-blocked'
  | 'silence-15m'
  | 'silence-8h'
  | 'no-agent-running'

export interface Rule {
  id: RuleId
  label: string
  enabled: boolean
  severity: 'info' | 'warning' | 'critical'
  evaluate: (ctx: RuleContext) => AlertItem[]
}

export interface RuleContext {
  tasks: Task[]
  blockers: Blocker[]
  agents: AgentStatus[]
  lastAgentActivity: Record<string, string> // agentId → ISO timestamp of last seen message
  now: number // Date.now()
}

const fmtAgo = (ms: number) => {
  const m = Math.round(ms / 60000)
  if (m < 60) return `${m}m`
  return `${Math.round(m / 60)}h`
}

export const DEFAULT_RULES: Rule[] = [
  {
    id: 'sla-breach',
    label: 'SLA Breach',
    enabled: true,
    severity: 'critical',
    evaluate({ tasks, now }) {
      return tasks
        .filter((t) => t.status !== 'Done' && now - new Date(t.createdAt).getTime() > t.slaMinutes * 60000)
        .map((t) => {
          const overMin = Math.round((now - new Date(t.createdAt).getTime()) / 60000 - t.slaMinutes)
          return {
            id: `rule-sla-breach-${t.id}`,
            source: 'SLA' as const,
            severity: 'critical' as const,
            message: `SLA breached: "${t.title.slice(0, 50)}" — ${overMin}m over`,
            createdAt: new Date(now).toISOString()
          }
        })
    }
  },
  {
    id: 'sla-warn',
    label: 'SLA Warning',
    enabled: true,
    severity: 'warning',
    evaluate({ tasks, now }) {
      return tasks
        .filter((t) => {
          if (t.status === 'Done') return false
          const ageMin = (now - new Date(t.createdAt).getTime()) / 60000
          const remMin = t.slaMinutes - ageMin
          return remMin > 0 && remMin <= 20
        })
        .map((t) => {
          const remMin = Math.round(t.slaMinutes - (now - new Date(t.createdAt).getTime()) / 60000)
          return {
            id: `rule-sla-warn-${t.id}`,
            source: 'SLA' as const,
            severity: 'warning' as const,
            message: `SLA warning: "${t.title.slice(0, 50)}" — ${remMin}m left`,
            createdAt: new Date(now).toISOString()
          }
        })
    }
  },
  {
    id: 'blocker-critical-age',
    label: 'Blocker Critical Age (>8h)',
    enabled: true,
    severity: 'critical',
    evaluate({ blockers, now }) {
      return blockers
        .filter((b) => !b.resolved && now - new Date(b.openedAt).getTime() > 8 * 3600000)
        .map((b) => {
          const h = Math.round((now - new Date(b.openedAt).getTime()) / 3600000)
          return {
            id: `rule-blk-crit-${b.id}`,
            source: 'BLOCKER' as const,
            severity: 'critical' as const,
            message: `Blocker unresolved ${h}h: "${b.title.slice(0, 55)}"`,
            createdAt: new Date(now).toISOString()
          }
        })
    }
  },
  {
    id: 'blocker-warning-age',
    label: 'Blocker Warning Age (>2h)',
    enabled: true,
    severity: 'warning',
    evaluate({ blockers, now }) {
      return blockers
        .filter((b) => !b.resolved && now - new Date(b.openedAt).getTime() > 2 * 3600000 && now - new Date(b.openedAt).getTime() <= 8 * 3600000)
        .map((b) => {
          const h = Math.round((now - new Date(b.openedAt).getTime()) / 3600000)
          return {
            id: `rule-blk-warn-${b.id}`,
            source: 'BLOCKER' as const,
            severity: 'warning' as const,
            message: `Blocker aging ${h}h: "${b.title.slice(0, 55)}"`,
            createdAt: new Date(now).toISOString()
          }
        })
    }
  },
  {
    id: 'agent-offline',
    label: 'Agent Offline',
    enabled: true,
    severity: 'critical',
    evaluate({ agents }) {
      return agents
        .filter((a) => a.state === 'Offline')
        .map((a) => ({
          id: `rule-agent-offline-${a.id}`,
          source: 'AGENT' as const,
          severity: 'critical' as const,
          message: `Agent offline: ${a.name}`,
          createdAt: new Date().toISOString()
        }))
    }
  },
  {
    id: 'agent-blocked',
    label: 'Agent Blocked',
    enabled: true,
    severity: 'warning',
    evaluate({ agents }) {
      return agents
        .filter((a) => a.state === 'Blocked')
        .map((a) => ({
          id: `rule-agent-blocked-${a.id}`,
          source: 'AGENT' as const,
          severity: 'warning' as const,
          message: `Agent blocked: ${a.name}`,
          createdAt: new Date().toISOString()
        }))
    }
  },
  {
    id: 'silence-15m',
    label: 'Agent Silence >15m',
    enabled: true,
    severity: 'warning',
    evaluate({ agents, lastAgentActivity, now }) {
      return agents
        .filter((a) => {
          if (a.state === 'Offline' || a.state === 'Idle') return false
          const lastSeen = lastAgentActivity[a.id] ?? a.heartbeatAt
          return now - new Date(lastSeen).getTime() > 15 * 60000
        })
        .map((a) => {
          const lastSeen = lastAgentActivity[a.id] ?? a.heartbeatAt
          const silenceMs = now - new Date(lastSeen).getTime()
          return {
            id: `rule-silence-15-${a.id}`,
            source: 'SILENCE' as const,
            severity: 'warning' as const,
            message: `Silent ${fmtAgo(silenceMs)}: ${a.name} — no update (SLA rule: ≤15m)`,
            createdAt: new Date(now).toISOString()
          }
        })
    }
  },
  {
    id: 'silence-8h',
    label: 'Agent Silence >8h',
    enabled: true,
    severity: 'critical',
    evaluate({ agents, lastAgentActivity, now }) {
      return agents
        .filter((a) => {
          const lastSeen = lastAgentActivity[a.id] ?? a.heartbeatAt
          return now - new Date(lastSeen).getTime() > 8 * 3600000
        })
        .map((a) => {
          const lastSeen = lastAgentActivity[a.id] ?? a.heartbeatAt
          const silenceMs = now - new Date(lastSeen).getTime()
          return {
            id: `rule-silence-8h-${a.id}`,
            source: 'SILENCE' as const,
            severity: 'critical' as const,
            message: `Long silence ${fmtAgo(silenceMs)}: ${a.name} — check agent health`,
            createdAt: new Date(now).toISOString()
          }
        })
    }
  },
  {
    id: 'no-agent-running',
    label: 'No Agents Running',
    enabled: true,
    severity: 'critical',
    evaluate({ agents }) {
      const running = agents.filter((a) => a.state === 'Running').length
      if (running > 0) return []
      return [{
        id: 'rule-no-agent',
        source: 'AGENT' as const,
        severity: 'critical' as const,
        message: 'No agents running — operations halted',
        createdAt: new Date().toISOString()
      }]
    }
  }
]

export function runRules(ctx: RuleContext, rules: Rule[] = DEFAULT_RULES): AlertItem[] {
  const all: AlertItem[] = []
  for (const rule of rules) {
    if (!rule.enabled) continue
    try {
      all.push(...rule.evaluate(ctx))
    } catch (e) {
      console.warn(`Rule ${rule.id} failed:`, e)
    }
  }
  // Deduplicate by id, sort critical first
  const seen = new Set<string>()
  return all
    .filter((a) => { if (seen.has(a.id)) return false; seen.add(a.id); return true })
    .sort((a, b) => {
      const order = { critical: 0, warning: 1, info: 2 }
      return (order[a.severity] ?? 2) - (order[b.severity] ?? 2)
    })
}
