export type ProjectStatus = 'On Track' | 'At Risk' | 'Blocked' | 'Active' | 'Paused' | 'Done'

// P2: Full state-driven workflow
export type TaskStatus =
  | 'Backlog'
  | 'Todo'
  | 'In Progress'
  | 'Peer Review'
  | 'Review'
  | 'Approved'
  | 'Done'
  | 'Blocked'

export type TaskPriority = 'P0' | 'P1' | 'P2' | 'P3'
export type BlockerAge = 'fresh' | 'warning' | 'critical'

// P2: Transition guard map
export const TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  'Backlog':     ['Todo'],
  'Todo':        ['In Progress', 'Backlog'],
  'In Progress': ['Peer Review', 'Blocked', 'Todo'],
  'Peer Review': ['Review', 'In Progress'],
  'Review':      ['Approved', 'In Progress', 'Blocked'],
  'Approved':    ['Done', 'Review'],
  'Done':        [],
  'Blocked':     ['In Progress', 'Backlog'],
}

// P4: Proof & Review gates
export type ReviewAction = 'PASS' | 'CHANGES_REQUIRED'

export interface ProofArtifact {
  url: string           // commit hash, link, or description
  kind: 'commit' | 'screenshot' | 'message' | 'link' | 'text'
  submittedAt: string
  submittedBy: string
}

export interface ReviewRecord {
  action: ReviewAction
  reviewer: string
  comment?: string
  reviewedAt: string
}

// P5: Mission statement
export interface MissionStatement {
  title: string
  statement: string
  goals: string[]
  principles: string[]
  updatedAt: string
}

// P6: Memory timeline entry
export interface TimelineEntry {
  id: string
  projectId?: string
  agentId?: string
  date: string           // YYYY-MM-DD
  timestamp: string      // ISO
  kind: 'event' | 'decision' | 'lesson' | 'milestone' | 'blocker' | 'proof'
  title: string
  body: string
  tags: string[]
  actor: string
}

// P2: Ordered display sequence
export const TASK_STATUS_ORDER: TaskStatus[] = [
  'Backlog', 'Todo', 'In Progress', 'Peer Review', 'Review', 'Approved', 'Done', 'Blocked'
]

export interface Project {
  id: string
  name: string
  owner: string
  status: ProjectStatus
  stage: string
  progressPct: number
  targetDate: string
  lastUpdatedAt?: string
  openBlockers?: number
  channelId?: string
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
  evidenceUrl?: string
  dependencyOwner?: string
  // P2: state metadata
  lastTransition?: string
  transitionCount?: number
  checkpointCount?: number
  // P4: proof & review gates
  proofArtifact?: ProofArtifact     // required before Peer Review
  reviewRecord?: ReviewRecord        // required before Approved
  requiresProof?: boolean            // default true for In Progress → Peer Review
}

export interface AgentStatus {
  id: string
  name: string
  state: 'Idle' | 'Running' | 'Blocked' | 'Offline'
  currentTask?: string
  queueDepth: number
  successRatePct: number
  heartbeatAt: string
  slaState?: 'on-time' | 'late' | 'unknown'
  channelOwnership?: string[]
  // P3: heartbeat monitoring
  lastUpdateAt?: string        // ISO — last activity/message
  missedCheckpoints?: number   // consecutive missed ≤15m checkpoints
  heartbeatSlaState?: 'ok' | 'at-risk' | 'blocked'
}

export interface Blocker {
  id: string
  title: string
  severity: 'Low' | 'Medium' | 'High' | 'Critical'
  owner: string
  dependencyOwner?: string
  requiredDecision?: string
  openedAt: string
  projectId?: string
  resolved: boolean
  ageState?: BlockerAge
}

export interface Activity {
  id: string
  actor: string
  action: string
  context: string
  at: string
  level: 'info' | 'warn' | 'error'
  projectId?: string
  evidenceUrl?: string
}

export interface KPI {
  id: string
  label: string
  value: number
  unit?: string
  trend: 'up' | 'down' | 'flat'
  target?: number
  projectId?: string
}

export interface DiscordSyncEvent {
  id: string
  channel: string
  kind: 'task_update' | 'blocker_opened' | 'sla_breach' | 'agent_state' | 'message'
  payload: string
  syncedAt: string
}

export interface AlertItem {
  id: string
  source: 'SLA' | 'BLOCKER' | 'AGENT' | 'SYNC' | 'SILENCE'
  severity: 'info' | 'warning' | 'critical'
  message: string
  createdAt: string
}

export interface Milestone {
  id: string
  projectId: string
  title: string
  dueAt: string
  status: 'pending' | 'done' | 'overdue'
}

export interface PortfolioHealth {
  score: number
  activeProjects: number
  blockedProjects: number
  onTrackProjects: number
  agentUtilization: number
  openBlockers: number
  criticalAlerts: number
}

// P1: Team Registry
export type AgentRole = 'build' | 'ops' | 'growth' | 'manager' | 'analyst'

export interface TeamMember {
  id: string
  name: string            // display name e.g. "🔨 build-forge"
  agentKey: string        // openclaw session key prefix e.g. "build-forge"
  role: AgentRole
  roleLabel: string       // human label e.g. "Senior Build Agent"
  workspacePath: string
  ownedChannels: string[]
  toolProfile: string[]   // list of tool categories this agent uses
  escalationPath: string  // who to escalate to
  status: AgentStatus['state']
  lastCheckpoint?: string  // ISO — last proof-of-work update
  currentTask?: string
  heartbeatAt?: string
  missedCheckpoints?: number
}
