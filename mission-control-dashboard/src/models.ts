export type ProjectStatus = 'On Track' | 'At Risk' | 'Blocked'
export type TaskStatus = 'Todo' | 'In Progress' | 'Review' | 'Done'
export type TaskPriority = 'P0' | 'P1' | 'P2' | 'P3'

export interface Project {
  id: string
  name: string
  owner: string
  status: ProjectStatus
  progressPct: number
  targetDate: string
}

export interface Task {
  id: string
  title: string
  projectId: string
  assignee: string
  status: TaskStatus
  priority: TaskPriority
  dueAt: string
  slaMinutes: number
  createdAt: string
  updatedAt: string
}

export interface AgentStatus {
  id: string
  name: string
  state: 'Idle' | 'Running' | 'Blocked' | 'Offline'
  queueDepth: number
  successRatePct: number
  heartbeatAt: string
}

export interface Blocker {
  id: string
  title: string
  severity: 'Low' | 'Medium' | 'High' | 'Critical'
  owner: string
  openedAt: string
  projectId?: string
  resolved: boolean
}

export interface Activity {
  id: string
  actor: string
  action: string
  context: string
  at: string
  level: 'info' | 'warn' | 'error'
}

export interface KPI {
  id: string
  label: string
  value: number
  unit?: string
  trend: 'up' | 'down' | 'flat'
  target?: number
}

export interface DiscordSyncEvent {
  id: string
  channel: string
  kind: 'task_update' | 'blocker_opened' | 'sla_breach' | 'agent_state'
  payload: string
  syncedAt: string
}

export interface AlertItem {
  id: string
  source: 'SLA' | 'BLOCKER' | 'AGENT' | 'SYNC'
  severity: 'info' | 'warning' | 'critical'
  message: string
  createdAt: string
}
