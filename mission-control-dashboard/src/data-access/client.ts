import { seedActivities, seedAgents, seedBlockers, seedKpis, seedMilestones, seedProjects, seedTasks } from '../data'
import { isSupabaseReady, getSupabaseClient } from '../lib/supabase'
import { hardenedFetch, cacheSet, cacheGet, circuitSnapshot } from '../lib/fetch-hardening'
import { gateway } from '../lib/gateway'
import type { PollClass } from '../lib/gateway'
import { isLiveOnlyMode } from '../lib/event-router'
import type { Activity, BlockerAge, Blocker, Milestone, PortfolioHealth, Project, Task, TaskStatus } from '../models'
import type { DashboardData, DashboardDataSource } from './types'

// Compute blocker age state
function blockerAge(openedAt: string): BlockerAge {
  const ageHours = (Date.now() - new Date(openedAt).getTime()) / 3600000
  if (ageHours > 8) return 'critical'
  if (ageHours > 2) return 'warning'
  return 'fresh'
}

// Compute portfolio health score (0–100)
function computeHealth(
  projects: Project[],
  openBlockers: number,
  criticalAlerts: number,
  runningAgents: number,
  totalAgents: number
): PortfolioHealth {
  const active = projects.filter((p) => ['On Track', 'Active', 'At Risk'].includes(p.status)).length
  const blocked = projects.filter((p) => p.status === 'Blocked').length
  const onTrack = projects.filter((p) => p.status === 'On Track' || p.status === 'Active').length

  // Weighted score
  let score = 100
  score -= blocked * 20
  score -= Math.min(openBlockers * 5, 30)
  score -= Math.min(criticalAlerts * 8, 24)
  if (totalAgents > 0) score += Math.round((runningAgents / totalAgents) * 10)
  score = Math.max(0, Math.min(100, score))

  return {
    score,
    activeProjects: active,
    blockedProjects: blocked,
    onTrackProjects: onTrack,
    agentUtilization: totalAgents > 0 ? Math.round((runningAgents / totalAgents) * 100) : 0,
    openBlockers,
    criticalAlerts
  }
}

const provider = (process.env.NEXT_PUBLIC_DATA_PROVIDER ?? 'openclaw').toLowerCase()

// Next.js: env vars exposed to browser must be prefixed NEXT_PUBLIC_
// The proxy path is the Next.js API route — token injection happens server-side
const ocBaseUrl = (process.env.NEXT_PUBLIC_OPENCLAW_BASE_URL) || 'http://127.0.0.1:18789'
const ocToolsPath = (process.env.NEXT_PUBLIC_OPENCLAW_TOOLS_PATH) || '/tools/invoke'
const ocProxyPath = (process.env.NEXT_PUBLIC_OPENCLAW_PROXY_PATH) || '/api/openclaw/invoke'
const ocDirect = (process.env.NEXT_PUBLIC_OPENCLAW_DIRECT) === 'true'

// Known Discord channels to read from
export const DISCORD_CHANNELS: Record<string, string> = {
  '#coder': 'channel:1476954160376315975',
  '#resort-tracker': 'channel:1477564416747634729',
  '#growth-lab': 'channel:1476954222598815814',
  '#ops-monitor': 'channel:1476954447413248000',
}

type InvokeBody = { tool: string; args?: Record<string, any> }

function unwrapToolResult<T>(raw: any): T {
  if (raw == null) return raw as T
  if (raw.result != null) return raw.result as T
  if (raw.data != null) return raw.data as T
  return raw as T
}

// ─── Raw HTTP fetch (no caching/retry — gateway calls this only) ─────────────
async function ocFetchRaw<T>(tool: string, args: Record<string, any> = {}): Promise<T> {
  const endpoint = ocDirect ? `${ocBaseUrl}${ocToolsPath}` : ocProxyPath
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool, args } satisfies InvokeBody),
  })
  if (!res.ok) {
    const e: any = new Error(
      res.status === 401 || res.status === 403 ? 'OpenClaw auth error (401/403).'
      : res.status === 404 ? `OpenClaw invoke path not found: ${endpoint}`
      : res.status === 429 ? 'OpenClaw rate limited (429).'
      : `OpenClaw API error ${res.status}`
    )
    e.status = res.status
    throw e
  }
  return unwrapToolResult<T>(await res.json())
}

// ─── Gateway-backed invoke (unified request gateway) ─────────────────────────

async function ocInvoke<T>(tool: string, args: Record<string, any> = {}, pollClass: PollClass = 'normal'): Promise<T> {
  const key = `oc:${tool}:${JSON.stringify(args)}`
  const result = await gateway.fetch<T>(key, () => ocFetchRaw<T>(tool, args), { pollClass, tool })
  if (result.data === null && result.error) throw new Error(result.error)
  return result.data as T
}

async function ocInvokeWithMeta<T>(tool: string, args: Record<string, any> = {}, pollClass: PollClass = 'normal') {
  const key = `oc:${tool}:${JSON.stringify(args)}`
  return gateway.fetch<T>(key, () => ocFetchRaw<T>(tool, args), { pollClass, tool })
}

function asArray<T>(v: any): T[] {
  if (Array.isArray(v)) return v as T[]
  if (Array.isArray(v?.messages)) return v.messages as T[]
  if (Array.isArray(v?.sessions)) return v.sessions as T[]
  if (Array.isArray(v?.items)) return v.items as T[]
  return []
}

function msgText(m: any): string {
  return String(m?.content ?? m?.text ?? m?.message ?? '').trim()
}

function msgActor(m: any): string {
  return String(m?.author ?? m?.sender ?? m?.username ?? 'openclaw')
}

function deriveFromMessages(
  messages: any[],
  channelLabel: string,
  projectId: string
): { tasks: Task[]; blockers: Blocker[]; activities: Activity[] } {
  const tasks: Task[] = []
  const blockers: Blocker[] = []
  const activities: Activity[] = []
  const nowIso = new Date().toISOString()
  // Track seen task hashes to deduplicate (same actor + same status keyword + similar text)
  const seenTaskKeys = new Set<string>()

  messages.forEach((m, idx) => {
    const text = msgText(m)
    if (!text) return
    // Skip rate-limit error spam
    if (/⚠️ Agent failed before reply.*rate.limit/i.test(text)) return
    const ts = m?.timestamp ?? m?.createdAt ?? nowIso
    const tsIso = typeof ts === 'number' ? new Date(ts).toISOString() : ts
    const actor = msgActor(m)
    const msgId = m?.id ?? `${channelLabel}-${idx}`
    const authorId = m?.author?.id ?? m?.authorId ?? ''

    activities.push({
      id: `act-${channelLabel}-${idx}-${ts}`,
      actor,
      action: 'Message',
      context: `[${channelLabel}] ${text.slice(0, 120)}`,
      at: tsIso,
      level: /blocked|error|fail/i.test(text) ? 'warn' : 'info'
    })

    // Helper: add task only if not duplicate
    const addTask = (status: string, priority: string, title: string, sla: number) => {
      const taskKey = `${actor}:${status}:${title.slice(0, 40).toLowerCase()}`
      if (seenTaskKeys.has(taskKey)) return
      seenTaskKeys.add(taskKey)
      tasks.push({
        id: `task-${status.toLowerCase().replace(/\s/g, '')}-${channelLabel}-${idx}`,
        title,
        projectId,
        assignee: actor,
        status: status as TaskStatus,
        priority: priority as any,
        dueAt: nowIso,
        slaMinutes: sla,
        createdAt: tsIso,
        updatedAt: tsIso
      })
    }

    // Task status detection (priority order: most specific first)
    if (/\[REVIEW_REQUEST\]/i.test(text)) {
      addTask('Peer Review', 'P0', `[REVIEW] ${text.slice(0, 60)}`, 15)
    } else if (/\bAPPROVED\b/i.test(text) && /\bPASS\b/i.test(text)) {
      addTask('Approved', 'P1', text.slice(0, 72), 60)
    } else if (/\bDONE\b.*✅|✅.*\bDONE\b|\bDONE\b/i.test(text)) {
      addTask('Done', 'P2', text.slice(0, 72), 180)
    } else if (/\bBLOCKED\b/i.test(text)) {
      addTask('Blocked', 'P0', text.slice(0, 72), 60)
    } else if (/\bSTARTED?\b/i.test(text) || /\bin progress\b/i.test(text)) {
      addTask('In Progress', 'P1', text.slice(0, 72), 180)
    } else if (/\bTODO\b|\bbacklog\b/i.test(text)) {
      addTask('Todo', 'P2', text.slice(0, 72), 480)
    }

    // Blocker detection
    if (/\bBLOCKED\b/i.test(text)) {
      // Try to extract dependency owner from "need X" / "waiting on X" patterns
      const depMatch = text.match(/(?:need|waiting on|blocked by)\s+(?:@)?(\w[\w-]*)/i)
      blockers.push({
        id: `blk-${channelLabel}-${idx}`,
        title: `[${channelLabel}] ${text.slice(0, 88)}`,
        severity: /critical|urgent|P0/i.test(text) ? 'Critical' : 'High',
        owner: actor,
        openedAt: tsIso,
        projectId,
        resolved: false,
        dependencyOwner: depMatch?.[1],
      })
    }

    if (/\bRESOLVED\b|\bUNBLOCKED\b/i.test(text)) {
      blockers.push({
        id: `blk-resolved-${channelLabel}-${idx}`,
        title: `[${channelLabel}] ${text.slice(0, 88)}`,
        severity: 'Low',
        owner: actor,
        openedAt: tsIso,
        projectId,
        resolved: true
      })
    }

    // Parse PASS / CHANGES_REQUIRED verdicts (leng only for trusted verdicts)
    const isLeng = authorId === '1479329707907612775'
    if (isLeng && (/\bPASS\b\s*✅/i.test(text) || /^\*\*PASS\*\*/i.test(text))) {
      activities.push({
        id: `verdict-pass-${channelLabel}-${idx}`,
        actor,
        action: 'Review Verdict: PASS ✅',
        context: `[${channelLabel}] ${text.slice(0, 100)}`,
        at: tsIso,
        level: 'info',
        evidenceUrl: msgId ? `discord://msg/${msgId}` : undefined,
      })
    }
    if (isLeng && /\bCHANGES_REQUIRED\b/i.test(text)) {
      activities.push({
        id: `verdict-changes-${channelLabel}-${idx}`,
        actor,
        action: 'Review Verdict: CHANGES_REQUIRED',
        context: `[${channelLabel}] ${text.slice(0, 100)}`,
        at: tsIso,
        level: 'warn',
        evidenceUrl: msgId ? `discord://msg/${msgId}` : undefined,
      })
    }

    // Parse commit references
    const commitMatch = /\bcommit[:\s`]*([a-f0-9]{7,40})/i.exec(text)
    if (commitMatch) {
      activities.push({
        id: `commit-${channelLabel}-${idx}`,
        actor,
        action: `Commit: ${commitMatch[1]}`,
        context: `[${channelLabel}] ${text.slice(0, 80)}`,
        at: tsIso,
        level: 'info',
      })
    }

    // Parse priority tags (P0/P1/P2)
    const prioMatch = /\b(P[0-2])\b/.exec(text)
    if (prioMatch && !/\bSTART\b|\bDONE\b|\bBLOCKED\b/i.test(text)) {
      activities.push({
        id: `prio-${channelLabel}-${idx}`,
        actor,
        action: `Priority: ${prioMatch[1]}`,
        context: `[${channelLabel}] ${text.slice(0, 80)}`,
        at: tsIso,
        level: prioMatch[1] === 'P0' ? 'warn' : 'info',
      })
    }
  })

  return { tasks, blockers, activities }
}

// Channel → project mapping
const CHANNEL_PROJECT_MAP: Record<string, string> = {
  '#coder': 'p1',
  '#resort-tracker': 'p2',
  '#growth-lab': 'p3',
  '#ops-monitor': 'p1',
}

export interface LiveStats {
  totalSessions: number
  agentSessions: number
  openBlockers: number
  doneCount: number
  activityCount: number
  lastRefreshed: string
  channelMessageCounts: Record<string, number>
  proxyMode: boolean
  provider: string
}

export let liveStats: LiveStats = {
  totalSessions: 0,
  agentSessions: 0,
  openBlockers: 0,
  doneCount: 0,
  activityCount: 0,
  lastRefreshed: '',
  channelMessageCounts: {},
  proxyMode: !ocDirect,
  provider,
}

class OpenClawDataSource implements DashboardDataSource {
  readonly name = 'openclaw' as const

  async listDashboardData(): Promise<DashboardData> {
    // Fetch sessions + all channel messages in parallel — hardened with stale fallback
    const channelEntries = Object.entries(DISCORD_CHANNELS)

    const [sessionsMeta, ...channelMetas] = await Promise.all([
      // sessions_list = critical (15s) — agent heartbeat must be fresh
      ocInvokeWithMeta<any>('sessions_list', { kinds: ['group', 'direct', 'other'], limit: 100, messageLimit: 1 }, 'critical'),
      // channel reads = normal (60s) — message data tolerates slight staleness
      ...channelEntries.map(([, target]) =>
        ocInvokeWithMeta<any>('message', { channel: 'discord', action: 'read', target, limit: 50 }, 'normal')
      )
    ])

    // Determine overall stale status (gateway returns { stale: boolean, error?: string })
    const allMetas = [sessionsMeta, ...channelMetas]
    const anyStale = allMetas.some((m) => m.stale)
    const anyError = allMetas.some((m) => m.data === null && !!m.error)
    const maxStaleAge = Math.max(...allMetas.map((m) => m.staleAgeMs ?? 0))

    // If sessions completely failed with no cache, throw
    if (!sessionsMeta.data) {
      throw new Error(sessionsMeta.error ?? 'Failed to fetch dashboard data')
    }

    const sessionsRaw = sessionsMeta.data
    const channelResults = channelMetas.map((m) => m.data ?? [])

    const sessions = asArray<any>(sessionsRaw)

    // Build per-channel message maps
    const channelMessageMap: Record<string, any[]> = {}
    channelEntries.forEach(([label], i) => {
      channelMessageMap[label] = asArray<any>(channelResults[i])
    })

    // Derive data from all channels
    const allTasks: Task[] = []
    const allBlockers: Blocker[] = []
    const allActivities: Activity[] = []

    for (const [label, messages] of Object.entries(channelMessageMap)) {
      const projectId = CHANNEL_PROJECT_MAP[label] ?? 'p1'
      const derived = deriveFromMessages(messages, label, projectId)
      allTasks.push(...derived.tasks)
      allBlockers.push(...derived.blockers)
      allActivities.push(...derived.activities)
    }

    // Sort activities newest first
    allActivities.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())


    // Parse clean agent name from session key: "agent:<name>:<...>" → "<name>"
    const parseAgentName = (key: string): string => {
      const parts = key.replace(/^agent:/, '').split(':')
      return parts[0] ?? key
    }

    // Group sessions by agent name, keeping the most recently active session per agent
    const agentMap = new Map<string, any>()
    for (const s of sessions) {
      const key = String(s.key ?? '')
      if (!key.startsWith('agent:')) continue
      const agentName = parseAgentName(key)
      const existing = agentMap.get(agentName)
      const ts = s.updatedAt ?? 0
      if (!existing || ts > (existing.updatedAt ?? 0)) {
        agentMap.set(agentName, s)
      }
    }

    const agents = Array.from(agentMap.entries()).map(([agentName, s], i) => {
      const lastMsg = s.messages?.[0]
      const lastText = msgText(lastMsg ?? {})
      const isBlocked = s.abortedLastRun || /blocked|timeout|error/i.test(lastText)
      const isOffline = !s.updatedAt || (Date.now() - new Date(s.updatedAt).getTime()) > 3600000
      // Friendly label map
      const labels: Record<string, string> = {
        'build-forge': '🔨 build-forge',
        'main': '🎯 main (manager)',
        'ops-monitor': '📡 ops-monitor',
        'growth-lab': '🌱 growth-lab',
        'leng': '🔍 leng (reviewer)',
      }
      return {
        id: String(s.sessionId ?? s.key ?? `s-${i}`),
        name: labels[agentName] ?? `🤖 ${agentName}`,
        state: isBlocked ? ('Blocked' as const) : isOffline ? ('Offline' as const) : ('Running' as const),
        queueDepth: Number(s.contextTokens ? Math.round(Number(s.contextTokens) / 50000) : 1),
        successRatePct: isBlocked ? 65 : 94,
        heartbeatAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : new Date().toISOString()
      }
    })

    // Enrich projects with live data
    const doneCount = allTasks.filter((t) => t.status === 'Done').length
    const inProgressCount = allTasks.filter((t) => t.status === 'In Progress').length
    const openBlockerCount = allBlockers.filter((b) => !b.resolved).length

    const projects: Project[] = seedProjects.map((p) => {
      const projectTasks = allTasks.filter((t) => t.projectId === p.id)
      const projectDone = projectTasks.filter((t) => t.status === 'Done').length
      const progressBoost = projectDone * 7
      return {
        ...p,
        progressPct: Math.min(98, p.progressPct + progressBoost),
        status: openBlockerCount > 3 ? ('At Risk' as any) : p.status
      }
    })

    // KPIs from live data
    const kpis = [
      {
        id: 'k1',
        label: 'Live Agent Sessions',
        value: agents.length,
        trend: agents.length > 3 ? ('up' as const) : ('flat' as const),
        target: 8
      },
      {
        id: 'k2',
        label: 'Open Blockers',
        value: openBlockerCount,
        trend: openBlockerCount > 2 ? ('up' as const) : ('flat' as const),
        target: 0
      },
      {
        id: 'k3',
        label: 'Tasks Done',
        value: doneCount,
        trend: doneCount > 0 ? ('up' as const) : ('flat' as const),
        target: 10
      },
      {
        id: 'k4',
        label: 'In Progress',
        value: inProgressCount,
        trend: 'flat' as const,
        target: 5
      },
      {
        id: 'k5',
        label: 'Activity Feed',
        value: allActivities.length,
        trend: allActivities.length > 20 ? ('up' as const) : ('flat' as const),
        target: 50
      },
      {
        id: 'k6',
        label: 'Channels Monitored',
        value: Object.keys(channelMessageMap).length,
        trend: 'flat' as const,
        target: Object.keys(DISCORD_CHANNELS).length
      }
    ]

    // Update live stats (exported for Settings page)
    liveStats = {
      totalSessions: sessions.length,
      agentSessions: agents.length,
      openBlockers: openBlockerCount,
      doneCount,
      activityCount: allActivities.length,
      lastRefreshed: new Date().toISOString(),
      channelMessageCounts: Object.fromEntries(
        Object.entries(channelMessageMap).map(([ch, msgs]) => [ch, msgs.length])
      ),
      proxyMode: !ocDirect,
      provider: 'openclaw',
    }

    // Annotate blocker age state
    const enrichedBlockers: Blocker[] = (allBlockers.length ? allBlockers.slice(0, 40) : seedBlockers).map((b) => ({
      ...b,
      ageState: blockerAge(b.openedAt)
    }))

    const runningAgents = agents.filter((a) => a.state === 'Running').length
    const criticalAlerts = enrichedBlockers.filter((b) => !b.resolved && b.ageState === 'critical').length
    const portfolioHealth = computeHealth(projects, openBlockerCount, criticalAlerts, runningAgents, Math.max(agents.length, 1))

    return {
      projects,
      tasks: allTasks.length ? allTasks.slice(0, 60) : (isLiveOnlyMode() ? [] : seedTasks),
      // Safe merge: in live-only mode, never fall back to seed data
      agents: (() => {
        const liveOnly = isLiveOnlyMode()
        if (!agents.length) return liveOnly ? [] : seedAgents
        if (liveOnly) return agents
        // Dev/mock: merge seed agents not present in live response
        const missing = seedAgents.filter((s) => !agents.some((a) => a.name === s.name))
        return [...agents, ...missing]
      })(),
      blockers: enrichedBlockers,
      activities: allActivities.length ? allActivities.slice(0, 80) : (isLiveOnlyMode() ? [] : seedActivities),
      kpis,
      milestones: seedMilestones,
      portfolioHealth,
      stale: anyStale,
      staleAgeMs: anyStale ? maxStaleAge : undefined,
      circuitOpenCount: gateway.snapshot().openCircuits,
      gatewayStatus: gateway.snapshot().status,
    }
  }

  async updateTaskStatus(taskId: string, status: TaskStatus): Promise<void> {
    await ocInvoke('message', {
      channel: 'discord',
      action: 'send',
      target: 'channel:1476954160376315975',
      message: `TASK_UPDATE id=${taskId} status=${status}`
    })
  }

  async resolveBlocker(blockerId: string): Promise<void> {
    await ocInvoke('message', {
      channel: 'discord',
      action: 'send',
      target: 'channel:1476954160376315975',
      message: `BLOCKER_RESOLVED id=${blockerId}`
    })
  }

  async appendActivity(input: Omit<Activity, 'id' | 'at'> & { at?: string }): Promise<void> {
    await ocInvoke('message', {
      channel: 'discord',
      action: 'send',
      target: 'channel:1476954160376315975',
      message: `ACTIVITY actor=${input.actor} action=${input.action} context=${input.context}`
    })
  }
}

// ─── Snake→Camel mappers ────────────────────────────────────────────────────

function mapAgent(row: any): any {
  return {
    id: row.id,
    name: row.name,
    state: row.state ?? 'Idle',
    queueDepth: row.queue_depth ?? 0,
    successRatePct: row.success_rate_pct ?? 0,
    heartbeatAt: row.heartbeat_at ?? row.created_at,
    currentTask: row.current_task,
    slaState: row.sla_state ?? 'unknown',
    channelOwnership: row.channel_ownership ?? [],
  }
}

// Map from agent_sessions table (live OpenClaw sync)
function mapAgentSession(row: any): any {
  return {
    id: row.id,
    name: row.agent_id,
    state: row.status ?? 'Idle',
    queueDepth: row.metadata?.queueDepth ?? 0,
    successRatePct: row.metadata?.successRate ?? 0,
    heartbeatAt: row.last_active ?? row.created_at,
    currentTask: row.current_task_id,
    slaState: 'ok',
    channelOwnership: [],
  }
}

function mapTask(row: any): any {
  return {
    id: row.id,
    title: row.title,
    projectId: row.project_id,
    assignee: row.assignee,
    status: row.status,
    priority: row.priority,
    dueAt: row.due_at,
    slaMinutes: row.sla_minutes ?? 60,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    evidenceUrl: row.evidence_url,
    dependencyOwner: row.dependency_owner,
    lastTransition: row.last_transition,
    transitionCount: row.transition_count ?? 0,
    checkpointCount: row.checkpoint_count ?? 0,
    proofArtifact: row.proof_artifact,
    reviewRecord: row.review_record,
    reviewRequestMessageId: row.review_request_message_id,
    reviewRequestChannel: row.review_request_channel,
  }
}

function mapProject(row: any): any {
  return {
    id: row.id,
    name: row.name,
    owner: row.owner,
    status: row.status,
    stage: row.stage,
    progressPct: row.progress_pct ?? 0,
    targetDate: row.target_date,
    openBlockers: row.open_blockers ?? 0,
    channelId: row.channel_id,
    lastUpdatedAt: row.updated_at,
  }
}

function mapBlocker(row: any): any {
  return {
    id: row.id,
    title: row.title,
    projectId: row.project_id,
    owner: row.owner,
    dependencyTarget: row.dependency_target,
    severity: row.severity,
    resolved: row.status === 'Resolved',
    openedAt: row.created_at,
    resolvedAt: row.resolved_at,
    ageState: blockerAge(row.created_at),
  }
}

function mapActivity(row: any): any {
  return {
    id: row.id,
    actor: row.actor,
    action: row.action,
    context: row.context ?? '',
    level: row.level ?? 'info',
    evidenceUrl: row.evidence_url,
    at: row.created_at ?? row.at,
  }
}

class SupabaseDataSource implements DashboardDataSource {
  readonly name = 'supabase' as const

  private get client() {
    const c = getSupabaseClient()
    if (!c) throw new Error('Supabase client not initialized')
    return c
  }

  async listDashboardData(): Promise<DashboardData> {
    const sb = this.client

    const [projectsRes, tasksRes, agentsRes, agentSessionsRes, blockersRes, activitiesRes] = await Promise.all([
      sb.from('projects').select('*').order('name'),
      sb.from('tasks').select('*').order('updated_at', { ascending: false }).limit(60),
      sb.from('agents').select('*').order('name'),
      sb.from('agent_sessions').select('*').order('last_active', { ascending: false }),
      sb.from('blockers').select('*').order('created_at', { ascending: false }),
      sb.from('activities').select('*').order('created_at', { ascending: false }).limit(100),
    ])

    for (const result of [projectsRes, tasksRes, agentsRes, agentSessionsRes, blockersRes, activitiesRes]) {
      if (result.error) throw result.error
    }

    const projects = (projectsRes.data ?? []).map(mapProject)
    const tasks = (tasksRes.data ?? []).map(mapTask)
    
    // Merge agent_sessions (live) with agents (seed), preferring live data
    const liveAgents = (agentSessionsRes.data ?? []).map(mapAgentSession)
    const seedAgentsData = (agentsRes.data ?? []).map(mapAgent)
    const mergedAgents = liveAgents.length > 0 ? liveAgents : seedAgentsData
    
    const blockers = (blockersRes.data ?? []).map(mapBlocker)
    const activities = (activitiesRes.data ?? []).map(mapActivity)
    const openBlockerCount = blockers.filter((b: any) => !b.resolved).length

    return {
      projects,
      tasks,
      agents: mergedAgents.length ? mergedAgents : seedAgents,
      blockers,
      activities,
      kpis: seedKpis,
      milestones: seedMilestones,
      portfolioHealth: computeHealth(projects, openBlockerCount, 0, 1, 1),
    }
  }

  async updateTaskStatus(taskId: string, status: TaskStatus): Promise<void> {
    const sb = getSupabaseClient()
    if (!sb) return
    const { error } = await sb.from('tasks').update({
      status,
      last_transition: new Date().toISOString(),
      transition_count: undefined,  // let DB handle via trigger or client increment
    }).eq('id', taskId)
    if (error) throw error
  }

  async resolveBlocker(blockerId: string): Promise<void> {
    const sb = getSupabaseClient()
    if (!sb) return
    const { error } = await sb.from('blockers').update({
      status: 'Resolved',
      resolved_at: new Date().toISOString(),
    }).eq('id', blockerId)
    if (error) throw error
  }

  async appendActivity(input: Omit<Activity, 'id' | 'at'> & { at?: string }): Promise<void> {
    const sb = getSupabaseClient()
    if (!sb) return
    const { error } = await sb.from('activities').insert({
      actor: input.actor,
      action: input.action,
      context: input.context,
      level: input.level,
      evidence_url: input.evidenceUrl,
      at: input.at ?? new Date().toISOString(),
    })
    if (error) throw error
  }
}

class MockDataSource implements DashboardDataSource {
  readonly name = 'mock' as const

  async listDashboardData(): Promise<DashboardData> {
    const bl = seedBlockers.map((b) => ({ ...b, ageState: blockerAge(b.openedAt) }))
    return {
      projects: seedProjects,
      tasks: seedTasks,
      agents: seedAgents,
      blockers: bl,
      activities: seedActivities,
      kpis: seedKpis,
      milestones: seedMilestones,
      portfolioHealth: computeHealth(seedProjects, bl.filter((b) => !b.resolved).length, 0, 2, 4)
    }
  }

  async updateTaskStatus(): Promise<void> {}
  async resolveBlocker(): Promise<void> {}
  async appendActivity(): Promise<void> {}
}

// Live-only mode: force OpenClaw regardless of env flag
export const dataSource: DashboardDataSource =
  isLiveOnlyMode()
    ? new OpenClawDataSource()
    : provider === 'mock'
      ? new MockDataSource()
      : provider === 'supabase' && isSupabaseReady()
        ? new SupabaseDataSource()
        : new OpenClawDataSource()
