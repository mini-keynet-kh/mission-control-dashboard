import type {
  Activity,
  AgentStatus,
  Blocker,
  DiscordSyncEvent,
  KPI,
  Project,
  Task
} from './models'

const now = new Date('2026-03-03T09:00:00+07:00')
const at = (minsAgo: number) => new Date(now.getTime() - minsAgo * 60000).toISOString()
const dueIn = (minsFromNow: number) => new Date(now.getTime() + minsFromNow * 60000).toISOString()

export const seedProjects: Project[] = [
  { id: 'p1', name: 'Resort Tracker Mobile', owner: 'Ly', status: 'On Track', progressPct: 68, targetDate: '2026-03-22' },
  { id: 'p2', name: 'Mission Control Dashboard', owner: 'Build Forge', status: 'At Risk', progressPct: 54, targetDate: '2026-03-12' }
]

export const seedTasks: Task[] = [
  {
    id: 't1',
    title: 'Wire Firestore schema migration checks',
    projectId: 'p1',
    assignee: 'Agent Nova',
    status: 'In Progress',
    priority: 'P1',
    dueAt: dueIn(80),
    slaMinutes: 120,
    createdAt: at(90),
    updatedAt: at(20)
  },
  {
    id: 't2',
    title: 'Implement dashboard task board interactions',
    projectId: 'p2',
    assignee: 'Agent Flux',
    status: 'Todo',
    priority: 'P1',
    dueAt: dueIn(150),
    slaMinutes: 180,
    createdAt: at(40),
    updatedAt: at(40)
  },
  {
    id: 't3',
    title: 'Add blocker alert routing',
    projectId: 'p2',
    assignee: 'Agent Pulse',
    status: 'Review',
    priority: 'P0',
    dueAt: dueIn(-15),
    slaMinutes: 60,
    createdAt: at(130),
    updatedAt: at(10)
  }
]

export const seedAgents: AgentStatus[] = [
  { id: 'a1', name: 'Agent Nova', state: 'Running', queueDepth: 3, successRatePct: 94, heartbeatAt: at(1) },
  { id: 'a2', name: 'Agent Flux', state: 'Idle', queueDepth: 1, successRatePct: 88, heartbeatAt: at(4) },
  { id: 'a3', name: 'Agent Pulse', state: 'Blocked', queueDepth: 2, successRatePct: 81, heartbeatAt: at(7) }
]

export const seedBlockers: Blocker[] = [
  {
    id: 'b1',
    title: 'Facebook API app review pending',
    severity: 'High',
    owner: 'Ly',
    openedAt: at(1500),
    projectId: 'p1',
    resolved: false
  },
  {
    id: 'b2',
    title: 'Missing Discord bot permission in #resort-tracker',
    severity: 'Critical',
    owner: 'Ops',
    openedAt: at(35),
    projectId: 'p2',
    resolved: false
  }
]

export const seedActivities: Activity[] = [
  { id: 'ac1', actor: 'Agent Nova', action: 'Deployed', context: 'Staging build v0.4.2', at: at(60), level: 'info' },
  { id: 'ac2', actor: 'Ly', action: 'Reviewed', context: 'Phase A checklist', at: at(45), level: 'info' },
  { id: 'ac3', actor: 'Alert Engine', action: 'Escalated', context: 'Task t3 breached SLA', at: at(8), level: 'warn' }
]

export const seedKpis: KPI[] = [
  { id: 'k1', label: 'Sprint Velocity', value: 37, unit: 'pts', trend: 'up', target: 40 },
  { id: 'k2', label: 'Open Blockers', value: 2, trend: 'flat', target: 0 },
  { id: 'k3', label: 'Agent Success', value: 91, unit: '%', trend: 'up', target: 95 },
  { id: 'k4', label: 'Cycle Time', value: 2.8, unit: 'd', trend: 'down', target: 2.5 }
]

export const seedSyncEvents: DiscordSyncEvent[] = [
  {
    id: 's1',
    channel: '#coder',
    kind: 'task_update',
    payload: 'Task t1 moved to In Progress by Agent Nova',
    syncedAt: at(12)
  },
  {
    id: 's2',
    channel: '#resort-tracker',
    kind: 'blocker_opened',
    payload: 'Critical blocker b2 opened',
    syncedAt: at(9)
  }
]
