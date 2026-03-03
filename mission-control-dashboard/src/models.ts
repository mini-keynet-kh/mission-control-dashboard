export type ProjectStatus = 'On Track' | 'At Risk' | 'Blocked'
export type TaskStatus = 'Todo' | 'In Progress' | 'Review' | 'Done'

export interface Project {
  id: string
  name: string
  owner: string
  status: ProjectStatus
  progressPct: number
}

export interface Task {
  id: string
  title: string
  projectId: string
  assignee: string
  status: TaskStatus
  dueAt: string
}

export interface AgentStatus {
  id: string
  name: string
  state: 'Idle' | 'Running' | 'Blocked' | 'Offline'
  queueDepth: number
  successRatePct: number
}

export interface Blocker {
  id: string
  title: string
  severity: 'Low' | 'Medium' | 'High' | 'Critical'
  owner: string
  openedAt: string
}

export interface Activity {
  id: string
  actor: string
  action: string
  context: string
  at: string
}

export interface KPI {
  id: string
  label: string
  value: string
  trend: 'up' | 'down' | 'flat'
}
