import type {
  Activity,
  AgentStatus,
  Blocker,
  DiscordSyncEvent,
  KPI,
  Milestone,
  Project,
  Task
} from './models'

const now = new Date('2026-03-03T09:00:00+07:00')
const at = (minsAgo: number) => new Date(now.getTime() - minsAgo * 60000).toISOString()
const dueIn = (minsFromNow: number) => new Date(now.getTime() + minsFromNow * 60000).toISOString()

export const seedProjects: Project[] = [
  {
    id: 'p1', name: 'Resort Tracker Mobile', owner: 'heng', status: 'On Track',
    stage: 'MVP', progressPct: 68, targetDate: '2026-03-22',
    lastUpdatedAt: at(20), openBlockers: 1, channelId: '1477564416747634729'
  },
  {
    id: 'p2', name: 'Mission Control Dashboard', owner: 'heng', status: 'At Risk',
    stage: 'Alpha', progressPct: 54, targetDate: '2026-03-12',
    lastUpdatedAt: at(5), openBlockers: 2, channelId: '1476954160376315975'
  },
  {
    id: 'p3', name: 'Growth Lab', owner: 'growth-lab', status: 'Active',
    stage: 'Research', progressPct: 20, targetDate: '2026-04-01',
    lastUpdatedAt: at(120), openBlockers: 0, channelId: '1476954222598815814'
  }
]

export const seedTasks: Task[] = [
  {
    id: 't1', title: 'Wire Firestore schema migration checks', projectId: 'p1',
    assignee: 'heng', status: 'In Progress', priority: 'P1',
    dueAt: dueIn(80), slaMinutes: 120, createdAt: at(90), updatedAt: at(20)
  },
  {
    id: 't2', title: 'Implement dashboard task board interactions', projectId: 'p2',
    assignee: 'heng', status: 'Todo', priority: 'P1',
    dueAt: dueIn(150), slaMinutes: 180, createdAt: at(40), updatedAt: at(40)
  },
  {
    id: 't3', title: 'Add blocker alert routing', projectId: 'p2',
    assignee: 'heng', status: 'Review', priority: 'P0',
    dueAt: dueIn(-15), slaMinutes: 60, createdAt: at(130), updatedAt: at(10)
  }
]

export const seedAgents: AgentStatus[] = [
  {
    id: 'a1', name: '🔨 build-forge', state: 'Running', queueDepth: 3, successRatePct: 94,
    heartbeatAt: at(1), currentTask: 'Mission Control Dashboard implementation', slaState: 'on-time',
    channelOwnership: ['#coder', '#resort-tracker']
  },
  {
    id: 'a2', name: '🎯 main (manager)', state: 'Running', queueDepth: 1, successRatePct: 98,
    heartbeatAt: at(4), currentTask: 'Orchestrating agents', slaState: 'on-time',
    channelOwnership: ['#mission-control', '#ops-monitor']
  },
  {
    id: 'a3', name: '📡 ops-monitor', state: 'Idle', queueDepth: 0, successRatePct: 90,
    heartbeatAt: at(15), currentTask: undefined, slaState: 'on-time',
    channelOwnership: ['#ops-monitor']
  },
  {
    id: 'a4', name: '🌱 growth-lab', state: 'Idle', queueDepth: 0, successRatePct: 85,
    heartbeatAt: at(60), currentTask: undefined, slaState: 'unknown',
    channelOwnership: ['#growth-lab']
  },
  {
    id: 'a5', name: '🔍 leng (reviewer)', state: 'Idle', queueDepth: 0, successRatePct: 100,
    heartbeatAt: at(5), currentTask: 'Peer review — P0-gateway-v2', slaState: 'on-time',
    channelOwnership: ['#coder']
  }
]

export const seedBlockers: Blocker[] = [
  {
    id: 'b1', title: 'Facebook API app review pending', severity: 'High', owner: 'Ly',
    dependencyOwner: 'Meta/Facebook', requiredDecision: 'App review approval',
    openedAt: at(1500), projectId: 'p1', resolved: false, ageState: 'critical'
  },
  {
    id: 'b2', title: 'ACP runtime acpx exited code 1 — Claude Code unavailable', severity: 'Critical',
    owner: 'mini', dependencyOwner: 'openclaw (mini)', requiredDecision: 'Gateway restart / acpx fix',
    openedAt: at(90), projectId: 'p2', resolved: false, ageState: 'warning'
  }
]

export const seedActivities: Activity[] = [
  { id: 'ac1', actor: 'heng', action: 'Committed', context: 'feat: full OpenClaw live integration (75c3e61)', at: at(30), level: 'info', projectId: 'p2' },
  { id: 'ac2', actor: 'mini', action: 'Dispatched', context: 'Mission Control Dashboard v1 full build order', at: at(15), level: 'info', projectId: 'p2' },
  { id: 'ac3', actor: 'Alert Engine', action: 'Escalated', context: 'Task t3 breached SLA', at: at(8), level: 'warn', projectId: 'p2' }
]

export const seedKpis: KPI[] = [
  { id: 'k1', label: 'Sprint Velocity', value: 37, unit: 'pts', trend: 'up', target: 40 },
  { id: 'k2', label: 'Open Blockers', value: 2, trend: 'flat', target: 0 },
  { id: 'k3', label: 'Agent Success', value: 91, unit: '%', trend: 'up', target: 95 },
  { id: 'k4', label: 'Cycle Time', value: 2.8, unit: 'd', trend: 'down', target: 2.5 }
]

export const seedMilestones: Milestone[] = [
  { id: 'm1', projectId: 'p1', title: 'Firebase auth wired', dueAt: at(-2880), status: 'done' },
  { id: 'm2', projectId: 'p1', title: 'Receipt upload flow', dueAt: dueIn(2880), status: 'pending' },
  { id: 'm3', projectId: 'p2', title: 'Live OpenClaw integration', dueAt: at(-60), status: 'done' },
  { id: 'm4', projectId: 'p2', title: 'v1 Release', dueAt: dueIn(10080), status: 'pending' }
]

export const seedSyncEvents: DiscordSyncEvent[] = [
  { id: 's1', channel: '#coder', kind: 'task_update', payload: 'heng DONE commit 75c3e61', syncedAt: at(30) },
  { id: 's2', channel: '#resort-tracker', kind: 'blocker_opened', payload: 'Facebook API review pending', syncedAt: at(90) }
]
