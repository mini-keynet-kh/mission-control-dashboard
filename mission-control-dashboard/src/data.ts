import type { Activity, AgentStatus, Blocker, KPI, Project, Task } from './models'

export const projects: Project[] = [
  { id: 'p1', name: 'Resort Tracker Mobile', owner: 'Ly', status: 'On Track', progressPct: 64 },
  { id: 'p2', name: 'Mission Control Dashboard', owner: 'Build Forge', status: 'At Risk', progressPct: 42 }
]

export const tasks: Task[] = [
  { id: 't1', title: 'Wire dashboard navigation', projectId: 'p2', assignee: 'Agent Nova', status: 'In Progress', dueAt: '2026-03-05' },
  { id: 't2', title: 'Add KPI cards', projectId: 'p2', assignee: 'Agent Flux', status: 'Todo', dueAt: '2026-03-06' }
]

export const agents: AgentStatus[] = [
  { id: 'a1', name: 'Agent Nova', state: 'Running', queueDepth: 3, successRatePct: 94 },
  { id: 'a2', name: 'Agent Flux', state: 'Idle', queueDepth: 1, successRatePct: 88 }
]

export const blockers: Blocker[] = [
  { id: 'b1', title: 'Facebook API app review pending', severity: 'High', owner: 'Ly', openedAt: '2026-03-01' }
]

export const activities: Activity[] = [
  { id: 'ac1', actor: 'Agent Nova', action: 'Deployed', context: 'Staging build v0.4.2', at: '08:12' },
  { id: 'ac2', actor: 'Ly', action: 'Reviewed', context: 'Phase A checklist', at: '08:25' }
]

export const kpis: KPI[] = [
  { id: 'k1', label: 'Sprint Velocity', value: '37 pts', trend: 'up' },
  { id: 'k2', label: 'Open Blockers', value: '1', trend: 'flat' },
  { id: 'k3', label: 'Agent Success', value: '91%', trend: 'up' },
  { id: 'k4', label: 'Cycle Time', value: '2.8d', trend: 'down' }
]
