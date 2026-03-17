export type ProjectStatus = 'On Track' | 'At Risk' | 'Blocked' | 'Active' | 'Paused' | 'Done' | 'Archived'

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
  | 'Archived'

export type TaskPriority = 'P0' | 'P1' | 'P2' | 'P3'
export type BlockerAge = 'fresh' | 'warning' | 'critical'

// P2: Transition guard map
// Gate Engine: the ONLY path to Done is Approved → Done.
// No direct In Progress → Done. No Review → Done. Approved requires leng PASS verdict.
export const TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  'Backlog':     ['Todo'],
  'Todo':        ['In Progress', 'Backlog'],
  'In Progress': ['Peer Review', 'Blocked', 'Todo'],   // NO direct → Done
  'Peer Review': ['Review', 'In Progress'],
  'Review':      ['Approved', 'In Progress', 'Blocked'], // NO direct → Done
  'Approved':    ['Done'],                               // only valid final path; guarded by PASS verdict
  'Done':        [],
  'Blocked':     ['In Progress', 'Backlog'],
  'Archived':    [],
}

/** Tasks that require a reviewer PASS verdict before final transition */
export const REQUIRES_REVIEW_PASS: Partial<Record<TaskStatus, TaskStatus>> = {
  'Approved': 'Done',    // Approved → Done requires reviewRecord.action === 'PASS'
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
  reviewerId?: string           // Discord user id of reviewer
  comment?: string
  reviewedAt: string
  sourceChannel?: string        // channel where verdict was posted
  sourceChannelName?: string    // human-readable channel name
  sourceMessageId?: string      // Discord message id of verdict
  sourceThreadId?: string       // thread id if in a thread
}

/** Item 5: event-sourced audit entry — every transition stores provenance */
export interface AuditEvent {
  id: string                    // uuid / ts-based
  taskId: string
  projectId: string
  fromStatus?: TaskStatus
  toStatus: TaskStatus
  actor: string                 // agent or user id
  actorName: string
  ts: string                    // ISO timestamp
  // source provenance
  sourceChannel?: string        // e.g. 'channel:1476954160376315975'
  sourceChannelName?: string    // e.g. '#coder'
  sourceMessageId?: string      // Discord message id
  sourceThreadId?: string
  sourceEventKind?: 'discord_message' | 'api_call' | 'ui_action' | 'heartbeat' | 'gate_pass'
  // payload
  note?: string
  commitHash?: string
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
  // Item 5/F: event-source provenance
  sourceChannel?: string
  sourceChannelName?: string
  sourceMessageId?: string    // Discord message id — must be real, never synthetic
  sourceEventKind?: string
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
  isUserManaged?: boolean
  description?: string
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
  // Item 5: event-sourced audit trail
  auditLog?: AuditEvent[]           // ordered list of all state transitions
  // Item 6: review channel tracking
  reviewRequestMessageId?: string   // Discord msg id of the [REVIEW_REQUEST] post
  reviewRequestChannel?: string     // channel where review was posted
  // Task integration: source tracking & delegation
  source?: 'discord' | 'ui'        // where the task was created
  sourceMessageId?: string          // Discord message ID that spawned this task
  sourceChannelId?: string          // Discord channel ID
  delegatedTo?: string[]            // agent names this task was delegated to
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
  source?: string  // e.g. '#coder', 'dm:main', 'session:build-forge', 'tg:...'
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
  name: string
  agentKey: string
  role: AgentRole
  roleLabel: string
  workspacePath: string
  ownedChannels: string[]
  toolProfile: string[]
  escalationPath: string
  status: AgentStatus['state']
  lastCheckpoint?: string
  currentTask?: string
  heartbeatAt?: string
  missedCheckpoints?: number
}

// ─── Agent Control Center types ─────────────────────────────────────────────

export interface AgentSkill {
  name: string
  version: string
  location: string
  flags: string[]      // e.g. ['active', 'pinned', 'deprecated']
}

export interface AgentWorkspaceDocs {
  agentsMd?: string
  memoryMd?: string
  heartbeatMd?: string
  operatingPlaybook?: string
}

export interface AgentToolConfig {
  allowed: string[]
  denied: string[]
  channelBindings: Record<string, string>   // channelLabel → channelId
  modelOverride?: string
  thinkingMode?: string
}

export interface AgentRuntimeHealth {
  acpStatus: 'healthy' | 'degraded' | 'down' | 'unknown'
  recentErrors: Array<{ ts: string; msg: string; kind: string }>
  lastSuccessfulRun?: string
  contextTokens?: number
  runCount?: number
}

export interface AgentTimelineEvent {
  ts: string
  kind: 'START' | 'DONE' | 'BLOCKED' | 'CHECKPOINT' | 'PROOF' | 'ERROR'
  msg: string
  proofUrl?: string
}

export interface AgentDetail {
  member: TeamMember
  status: AgentStatus
  workspaceDocs: AgentWorkspaceDocs
  skills: AgentSkill[]
  toolConfig: AgentToolConfig
  runtimeHealth: AgentRuntimeHealth
  timeline: AgentTimelineEvent[]
}

// ─── P2: Dependency Graph ─────────────────────────────────────────────────────

export interface DependencyEdge {
  from: string           // agent id/key
  to: string             // agent id/key (dependency owner)
  blockerId: string
  blockerTitle: string
  ageH: number
  severity: Blocker['severity']
  ageState: BlockerAge
}

// ─── P2: Policy Drift ────────────────────────────────────────────────────────

export type PolicyCheckStatus = 'pass' | 'warn' | 'fail' | 'unknown'

export interface PolicyCheck {
  id: string
  category: 'workspace' | 'heartbeat' | 'boundaries' | 'docs' | 'tooling'
  label: string
  description: string
  agentKey: string
  status: PolicyCheckStatus
  detail?: string
}
