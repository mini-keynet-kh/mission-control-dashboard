'use client'

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { dataSource, liveStats, DISCORD_CHANNELS } from './data-access/client'
import { runRules, DEFAULT_RULES } from './lib/rules-engine'
import { buildTeamRegistry } from './lib/team-registry'
import { buildAgentDetail, buildDependencyGraph, runPolicyChecks } from './lib/agent-control'
import { checkGate, isReviewPending, routeToReview, announceDone, isLiveOnlyMode } from './lib/event-router'
import type { GateResult } from './lib/event-router'
import { auditTransition, auditForTask, auditRecent, sourceFromDiscord, channelName, auditAsTimeline } from './lib/audit-store'
import type { AuditEvent } from './models'
import { startReviewerPoller, forceReviewerPoll } from './lib/reviewer-poller'
import type { VerdictEvent } from './lib/reviewer-poller'
import { SYNC_INTERVALS_MS } from './lib/sync-loop'
import { buildHeartbeatMonitor, fmtElapsed } from './lib/heartbeat-monitor'
import { MISSION } from './lib/mission'
import { activitiesToTimeline, groupByDate, filterTimeline, KIND_ICONS, KIND_COLORS } from './lib/timeline'
import { deriveNotifications, buildManagerSummary } from './lib/notifications'
import { createPollingState, nextPollInterval, POLL_NORMAL_MS, circuitSnapshot } from './lib/fetch-hardening'
import { gateway } from './lib/gateway'
import type { GatewaySnapshot } from './lib/gateway'
import { metrics } from './lib/gateway-metrics'
import type { GatewayMetrics } from './lib/gateway-metrics'
import { runAllTests } from './lib/acceptance-tests'
import type { TestResult } from './lib/acceptance-tests'
import { useRealtime } from './hooks/useRealtime'
import type { Activity, AgentDetail, AlertItem, AgentStatus, Blocker, DependencyEdge, DiscordSyncEvent, KPI, Milestone, PolicyCheck, PortfolioHealth, Project, ProofArtifact, ReviewRecord, Task, TaskStatus, TeamMember, TimelineEntry } from './models'
import { TASK_TRANSITIONS, TASK_STATUS_ORDER } from './models'

const sections = ['Overview', 'Projects', 'Agents', 'Tasks', 'KPIs', 'Blockers', 'Activity Log', 'Timeline', 'Team Registry', 'Notifications', 'Dependencies', 'Policy', 'Settings'] as const
type Section = (typeof sections)[number]

const REFRESH_INTERVAL = 30

const AGENT_TOOL_CONFIG_PREVIEW: Record<string, string> = {
  'build-forge': 'claude-sonnet-4-6 · thinking: adaptive',
  'main': 'claude-sonnet-4-6 · thinking: adaptive',
  'ops-monitor': 'default · thinking: off',
  'growth-lab': 'default · thinking: adaptive',
  'leng': 'default · role: reviewer',
}

const fmtAgo = (iso: string) => {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const h = Math.floor(diffMin / 60)
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`
}

const fmtTime = (iso: string) => {
  try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }
  catch { return iso }
}

const fmtDate = (iso: string) => {
  try { return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' }) }
  catch { return iso }
}

const slaState = (task: Task) => {
  const ageMin = (Date.now() - new Date(task.createdAt).getTime()) / 60000
  if (task.status === 'Done') return { label: 'closed', tone: 'ok' as const }
  if (ageMin > task.slaMinutes) return { label: `breached ${Math.round(ageMin - task.slaMinutes)}m`, tone: 'danger' as const }
  const rem = Math.max(0, Math.round(task.slaMinutes - ageMin))
  return { label: `${rem}m left`, tone: rem <= 20 ? ('warn' as const) : ('ok' as const) }
}

function Panel({ title, right, children, className }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel ${className ?? ''}`}>
      <div className="panel-head"><h3>{title}</h3>{right}</div>
      {children}
    </section>
  )
}

function StatBadge({ label, value, tone, sub }: { label: string; value: string | number; tone?: string; sub?: string }) {
  return (
    <div className={`stat-badge ${tone ?? 'info'}`}>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
      {sub && <span className="stat-sub">{sub}</span>}
    </div>
  )
}

function HealthScore({ score }: { score: number }) {
  const color = score >= 75 ? 'var(--ok)' : score >= 50 ? 'var(--warn)' : 'var(--danger)'
  const label = score >= 75 ? 'Healthy' : score >= 50 ? 'At Risk' : 'Critical'
  return (
    <div className="health-score">
      <svg viewBox="0 0 120 120" width="120" height="120">
        <circle cx="60" cy="60" r="50" fill="none" stroke="var(--line)" strokeWidth="10" />
        <circle cx="60" cy="60" r="50" fill="none" stroke={color} strokeWidth="10"
          strokeDasharray={`${(score / 100) * 314} 314`}
          strokeLinecap="round" transform="rotate(-90 60 60)" style={{ transition: 'stroke-dasharray .6s ease' }} />
        <text x="60" y="58" textAnchor="middle" fill={color} fontSize="22" fontWeight="700">{score}</text>
        <text x="60" y="74" textAnchor="middle" fill="var(--muted)" fontSize="10">{label}</text>
      </svg>
    </div>
  )
}

export default function App() {
  const [active, setActive] = useState<Section>('Overview')
  const [query, setQuery] = useState('')
  const [activityFilter, setActivityFilter] = useState<string>('all')
  const [denseMode, setDenseMode] = useState(false)
  const [selectedProject, setSelectedProject] = useState<string | null>(null)
  const [selectedTab, setSelectedTab] = useState<'Summary' | 'Tasks' | 'Blockers' | 'Updates' | 'KPI'>('Summary')
  const searchRef = useRef<HTMLInputElement | null>(null)

  const [projects, setProjects] = useState<Project[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [agents, setAgents] = useState<AgentStatus[]>([])
  const [blockers, setBlockers] = useState<Blocker[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [kpis, setKpis] = useState<KPI[]>([])
  const [milestones, setMilestones] = useState<Milestone[]>([])
  const [health, setHealth] = useState<PortfolioHealth>({ score: 0, activeProjects: 0, blockedProjects: 0, onTrackProjects: 0, agentUtilization: 0, openBlockers: 0, criticalAlerts: 0 })
  const [enabledRules, setEnabledRules] = useState<Set<string>>(new Set(DEFAULT_RULES.map((r) => r.id)))
  const [teamRegistry, setTeamRegistry] = useState<TeamMember[]>([])
  // P4: proof/review gate state
  const [proofInput, setProofInput] = useState<Record<string, string>>({}) // taskId → proof text
  const [reviewInput, setReviewInput] = useState<Record<string, string>>({}) // taskId → reviewer comment
  // P6: timeline filter
  const [timelineQuery, setTimelineQuery] = useState('')
  const [timelineKind, setTimelineKind] = useState<string>('all')
  const [timelineProject, setTimelineProject] = useState<string>('all')
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null)  // agentKey
  const [agentDetailTab, setAgentDetailTab] = useState<number>(0)
  const [summaryPosted, setSummaryPosted] = useState(false)
  const [syncEvents, setSyncEvents] = useState<DiscordSyncEvent[]>([])
  const [syncEnabled, setSyncEnabled] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [rateLimited, setRateLimited] = useState(false)
  const [rateLimitCooldown, setRateLimitCooldown] = useState(0) // seconds remaining
  const [lastSuccess, setLastSuccess] = useState<string>('') // ISO of last successful poll
  const [staleData, setStaleData] = useState(false) // data served from cache
  const [circuitOpenCount, setCircuitOpenCount] = useState(0)
  const [gatewaySnap, setGatewaySnap] = useState<GatewaySnapshot | null>(null)
  const [gatewayMetrics, setGatewayMetrics] = useState<GatewayMetrics | null>(null)
  const [auditLog, setAuditLog] = useState<AuditEvent[]>([])
  const [verdictNotice, setVerdictNotice] = useState<string | null>(null)
  const [testResults, setTestResults] = useState<TestResult[] | null>(null)
  const [testRunning, setTestRunning] = useState(false)
  const pollingState = useRef(createPollingState())
  const [lastRefreshed, setLastRefreshed] = useState('')
  const [countdown, setCountdown] = useState(REFRESH_INTERVAL)
  const [stats, setStats] = useState(liveStats)

  // Cooldown ticker — decrements rateLimitCooldown every second
  useEffect(() => {
    if (rateLimitCooldown <= 0) return
    const t = setInterval(() => setRateLimitCooldown((c) => Math.max(0, c - 1)), 1000)
    return () => clearInterval(t)
  }, [rateLimitCooldown > 0])

  useEffect(() => {
    let mounted = true
    let failCount = 0
    let timerId: ReturnType<typeof setTimeout>

    const load = async () => {
      try {
        if (mounted) setLoading(true)
        const data = await dataSource.listDashboardData()
        if (!mounted) return
        // Success — update all data
        setProjects(data.projects)
        setTasks(data.tasks)
        setAgents(data.agents)
        setBlockers(data.blockers)
        setActivities(data.activities)
        setKpis(data.kpis)
        setMilestones(data.milestones)
        setHealth(data.portfolioHealth)
        setLastRefreshed(new Date().toISOString())
        setStaleData(data.stale ?? false)
        setCircuitOpenCount(data.circuitOpenCount ?? 0)
        setGatewaySnap(gateway.snapshot())
        setGatewayMetrics(metrics.compute())
        if (!data.stale) {
          setLastSuccess(new Date().toISOString())
          setError(null)
          setRateLimited(false)
          setRateLimitCooldown(0)
        }
        // Advance adaptive polling state
        const nextMs = nextPollInterval(pollingState.current, true, false)
        setCountdown(Math.round(nextMs / 1000))
        setStats({ ...liveStats })
        setTeamRegistry(buildTeamRegistry(data.agents))
        failCount = 0
        const freshEvents: DiscordSyncEvent[] = data.activities.slice(0, 15).map((a, i) => ({
          id: `sx-${i}-${a.id}`,
          channel: a.context.startsWith('[#') ? a.context.slice(1, a.context.indexOf(']')) : '#coder',
          kind: 'message' as const,
          payload: a.context.replace(/^\[#[^\]]+\]\s*/, '').slice(0, 80),
          syncedAt: a.at
        }))
        setSyncEvents(freshEvents)
      } catch (e: any) {
        failCount++
        if (!mounted) return
        const msg: string = e?.message ?? ''
        const status: number = e?.status ?? 0
        const is429 = status === 429 || msg.includes('429') || /rate.?limit/i.test(msg)
        // Advance adaptive polling state — determines next backoff interval
        const nextMs = nextPollInterval(pollingState.current, false, is429)
        const cooldownSec = Math.round(nextMs / 1000)
        setCountdown(cooldownSec)
        if (is429) {
          setRateLimited(true)
          setRateLimitCooldown(cooldownSec)
          // Keep existing data — no state clear
        } else {
          setRateLimited(false)
          setRateLimitCooldown(0)
          setError(msg || 'Failed to load data')
        }
      } finally {
        if (mounted) setLoading(false)
      }
    }

    load()
    const schedule = () => {
      // Use gateway's adaptive next poll interval for sessions_list (critical class)
      const delay = gateway.nextPollMs('oc:sessions_list:{"kinds":["group","direct","other"],"limit":100,"messageLimit":1}', 'critical')
      const clampedDelay = Math.max(10_000, Math.min(delay, 300_000))
      setCountdown(Math.round(clampedDelay / 1000))
      timerId = setTimeout(async () => {
        if (!mounted) return
        await load()
        schedule()
      }, clampedDelay)
    }
    schedule()
    return () => { mounted = false; clearTimeout(timerId) }
  }, [])

  useEffect(() => {
    if (!lastRefreshed && !rateLimited) return
    const id = setInterval(() => {
      const elapsed = Math.floor((Date.now() - new Date(lastRefreshed).getTime()) / 1000)
      setCountdown(Math.max(0, REFRESH_INTERVAL - elapsed))
    }, 1000)
    return () => clearInterval(id)
  }, [lastRefreshed])

  // Item 6: Reviewer poller — live verdict detection from #coder / #peer-review
  useEffect(() => {
    const stop = startReviewerPoller((verdict: VerdictEvent) => {
      // Apply PASS/CHANGES_REQUIRED to matching task
      setTasks((prev) => prev.map((t) => {
        if (t.id !== verdict.taskId && !t.title.toLowerCase().includes(verdict.taskId)) return t
        const updated = {
          ...t,
          reviewRecord: verdict.record,
          status: verdict.record.action === 'PASS'
            ? ('Approved' as const)
            : ('In Progress' as const),
          updatedAt: new Date().toISOString(),
        }
        // Emit audit event for this live verdict
        auditTransition({
          taskId: t.id,
          projectId: t.projectId,
          fromStatus: t.status,
          toStatus: updated.status,
          actor: verdict.record.reviewerId ?? 'leng',
          actorName: verdict.record.reviewer,
          sourceChannel: verdict.record.sourceChannel,
          sourceChannelName: verdict.record.sourceChannelName,
          sourceMessageId: verdict.record.sourceMessageId,
          sourceEventKind: 'discord_message',
          note: verdict.record.comment,
        })
        setAuditLog(auditRecent())
        return updated
      }))
      const notice = verdict.record.action === 'PASS'
        ? `✅ leng PASS verdict received for task \`${verdict.taskId}\` — moved to Approved`
        : `⚠️ leng CHANGES_REQUIRED for task \`${verdict.taskId}\` — moved back to In Progress`
      setVerdictNotice(notice)
      setTimeout(() => setVerdictNotice(null), 10_000)
    })
    return stop
  }, [])

  // Item 5: Supabase Realtime — live updates from DB changes
  const [realtimeEnabled, setRealtimeEnabled] = useState(true)
  useRealtime(
    ['projects', 'tasks', 'agents', 'activities'],
    (e) => {
      console.log('[Realtime]', e.table, e.event, e.payload?.id)
      // Trigger a background refresh when data changes
      // (debounced to avoid storm on bulk updates)
      if (realtimeEnabled) {
        setLastRefreshed((prev) => {
          // Only refresh if it's been >5s since last refresh
          const elapsed = Date.now() - new Date(prev).getTime()
          if (elapsed > 5000) {
            // Soft refresh: update the timestamp to trigger the polling effect
            return new Date().toISOString()
          }
          return prev
        })
      }
    },
    realtimeEnabled
  )

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement
      if (t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA') return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const alerts = useMemo<AlertItem[]>(() => {
    const activeRules = DEFAULT_RULES.map((r) => ({ ...r, enabled: enabledRules.has(r.id) }))
    const ctx = {
      tasks,
      blockers,
      agents,
      lastAgentActivity: Object.fromEntries(agents.map((a) => [a.id, a.heartbeatAt])),
      now: Date.now()
    }
    const ruleAlerts = runRules(ctx, activeRules)
    if (!syncEnabled) ruleAlerts.push({ id: 'sync-off', source: 'SYNC', severity: 'warning', message: 'Discord sync paused — alerts local only', createdAt: new Date().toISOString() })
    return ruleAlerts.slice(0, 15)
  }, [agents, blockers, syncEnabled, tasks, enabledRules])

  const dq = useDeferredValue(query.trim().toLowerCase())
  const filteredProjects = useMemo(() => !dq ? projects : projects.filter((p) => `${p.name} ${p.owner} ${p.status} ${p.stage}`.toLowerCase().includes(dq)), [projects, dq])
  const filteredTasks = useMemo(() => !dq ? tasks : tasks.filter((t) => `${t.title} ${t.assignee} ${t.status} ${t.priority}`.toLowerCase().includes(dq)), [tasks, dq])
  const filteredBlockers = useMemo(() => !dq ? blockers : blockers.filter((b) => `${b.title} ${b.owner} ${b.severity}`.toLowerCase().includes(dq)), [blockers, dq])
  const filteredActivities = useMemo(() => {
    let list = !dq ? activities : activities.filter((a) => `${a.actor} ${a.action} ${a.context}`.toLowerCase().includes(dq))
    if (activityFilter !== 'all') list = list.filter((a) => a.level === activityFilter || a.projectId === activityFilter)
    return list
  }, [activities, dq, activityFilter])

  const taskBuckets = useMemo(() => {
    const map = Object.fromEntries(TASK_STATUS_ORDER.map((s) => [s, [] as Task[]])) as Record<TaskStatus, Task[]>
    filteredTasks.forEach((t) => { if (map[t.status]) map[t.status].push(t) })
    return map
  }, [filteredTasks])

  const heartbeatEntries = useMemo(
    () => buildHeartbeatMonitor(agents, activities),
    [agents, activities]
  )

  // Merge activity-derived timeline with event-sourced audit trail
  // Audit entries carry real sourceMessageId; activity entries may not
  const allTimelineEntries = useMemo(() => {
    const fromActivities = activitiesToTimeline(activities)
    const fromAudit = auditAsTimeline()
    // Deduplicate by id prefix (audit entries are tl-ae-*, activity are distinct)
    const seen = new Set(fromActivities.map((e) => e.id))
    const merged = [...fromActivities, ...fromAudit.filter((e) => !seen.has(e.id))]
    // Sort newest first
    return merged.sort((a, b) => b.timestamp.localeCompare(a.timestamp))
  }, [activities, auditLog])

  const filteredTimeline = useMemo(() => {
    const q = timelineQuery.trim()
    return filterTimeline(allTimelineEntries, {
      query: q || undefined,
      projectId: timelineProject !== 'all' ? timelineProject : undefined,
      kind: timelineKind !== 'all' ? timelineKind as TimelineEntry['kind'] : undefined,
    })
  }, [allTimelineEntries, timelineQuery, timelineProject, timelineKind])

  const timelineGroups = useMemo(() => groupByDate(filteredTimeline), [filteredTimeline])

  const notifications = useMemo(
    () => deriveNotifications(activities, tasks, blockers, agents),
    [activities, tasks, blockers, agents]
  )

  const dependencyGraph = useMemo(() => buildDependencyGraph(blockers), [blockers])

  const policyChecks = useMemo(() => runPolicyChecks(agents, activities, blockers), [agents, activities, blockers])

  const policyFailCount = useMemo(() => policyChecks.filter((c) => c.status === 'fail').length, [policyChecks])

  const agentDetail = useMemo((): AgentDetail | null => {
    if (!selectedAgent) return null
    return buildAgentDetail(selectedAgent, agents, activities)
  }, [selectedAgent, agents, activities])

  const managerSummary = useMemo(
    () => buildManagerSummary(notifications, agents.length, blockers.filter((b) => !b.resolved).length, tasks.filter((t) => t.status === 'Done').length, health.score),
    [notifications, agents.length, blockers, tasks, health.score]
  )

  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? id

  const moveTask = async (taskId: string, next: TaskStatus) => {
    const changed = tasks.find((t) => t.id === taskId)
    if (!changed) return
    // P2: Transition guard
    const allowed = TASK_TRANSITIONS[changed.status] ?? []
    if (!allowed.includes(next)) {
      setError(`Transition not allowed: ${changed.status} → ${next}. Valid: ${allowed.join(', ') || 'none'}`)
      return
    }
    // P4: Proof gate — require proof artifact before Peer Review
    if (next === 'Peer Review' && !changed.proofArtifact && !proofInput[taskId]) {
      setError(`Proof required before moving "${changed.title.slice(0, 40)}" to Peer Review. Enter proof below the task card.`)
      return
    }
    // Gate Engine: hard block Approved → Done without PASS verdict
    if (next === 'Done') {
      const gate: GateResult = checkGate(changed, 'Done')
      if (!gate.allowed) {
        setError(`🚫 GATE BLOCKED: ${gate.reason}${gate.requiredAction ? ` — ${gate.requiredAction}` : ''}`)
        return
      }
    }
    const now = new Date().toISOString()
    // Attach proof artifact if provided
    if (next === 'Peer Review' && proofInput[taskId]) {
      const proof: ProofArtifact = { url: proofInput[taskId], kind: 'text', submittedAt: now, submittedBy: changed.assignee }
      setTasks((prev) => prev.map((t) => t.id === taskId ? { ...t, proofArtifact: proof } : t))
      setProofInput((prev) => { const n = { ...prev }; delete n[taskId]; return n })
    }
    setTasks((prev) => prev.map((t) => t.id === taskId
      ? { ...t, status: next, updatedAt: now, lastTransition: now, transitionCount: (t.transitionCount ?? 0) + 1 }
      : t
    ))
    setActivities((prev) => [{
      id: `ac-${Date.now()}`, actor: 'Task Board', action: 'Transitioned',
      context: `${changed.title.slice(0, 55)} [${changed.status} → ${next}]`,
      at: now, level: 'info' as const
    }, ...prev].slice(0, 80))
    try {
      await dataSource.updateTaskStatus(taskId, next)
      // Item 5: emit audit event for this transition
      const ae = auditTransition({
        taskId: changed.id,
        projectId: changed.projectId,
        fromStatus: changed.status,
        toStatus: next,
        actor: 'heng',
        actorName: '🔨 build-forge',
        sourceChannel: 'channel:1476954160376315975',
        sourceChannelName: '#coder',
        sourceEventKind: next === 'Done' ? 'gate_pass' : 'ui_action',
        note: next === 'Done' ? `Gate passed — reviewer PASS by ${changed.reviewRecord?.reviewer}` : undefined,
        commitHash: changed.proofArtifact?.url,
      })
      setAuditLog(auditRecent())
      // Event Router: auto-post review request when task reaches Approved
      if (next === 'Approved') {
        routeToReview(changed).then((result) => {
          if (result.posted && result.messageId) {
            // Store review request message id + thread on the task for gate engine reference
            setTasks((prev) => prev.map((t) =>
              t.id === taskId
                ? { ...t, reviewRequestMessageId: result.messageId, reviewRequestChannel: result.threadId }
                : t
            ))
          }
        }).catch(() => {/* non-blocking */})
      }
      // Event Router: announce DONE to #coder when fully closed
      if (next === 'Done' && changed.reviewRecord) {
        announceDone(changed, changed.reviewRecord.reviewer, {
          commitHash: changed.proofArtifact?.url,
        }).catch(() => {/* non-blocking */})
      }
    } catch (e: any) { setError(e?.message ?? 'Failed to update task') }
  }

  const resolveBlocker = async (id: string) => {
    const target = blockers.find((b) => b.id === id)
    setBlockers((prev) => prev.map((b) => b.id === id ? { ...b, resolved: true } : b))
    if (target) {
      setActivities((prev) => [{ id: `ac-${Date.now()}`, actor: 'Alert Engine', action: 'Resolved', context: `Blocker: ${target.title.slice(0, 60)}`, at: new Date().toISOString(), level: 'info' as const }, ...prev].slice(0, 80))
      try { await dataSource.resolveBlocker(id) } catch (e: any) { setError(e?.message ?? 'Failed to resolve blocker') }
    }
  }

  // P4: Review action
  const submitReview = (taskId: string, action: 'PASS' | 'CHANGES_REQUIRED') => {
    const now = new Date().toISOString()
    const comment = reviewInput[taskId] ?? ''
    const record: ReviewRecord = { action, reviewer: 'reviewer', comment, reviewedAt: now }
    setTasks((prev) => prev.map((t) => t.id === taskId
      ? { ...t, reviewRecord: record, status: action === 'CHANGES_REQUIRED' ? 'In Progress' : t.status }
      : t
    ))
    setReviewInput((prev) => { const n = { ...prev }; delete n[taskId]; return n })
    setActivities((prev) => [{
      id: `ac-rv-${Date.now()}`, actor: 'Reviewer', action: action,
      context: `Task review ${action}${comment ? ': ' + comment.slice(0, 60) : ''}`,
      at: now, level: action === 'CHANGES_REQUIRED' ? 'warn' as const : 'info' as const
    }, ...prev].slice(0, 80))
  }

  const openBlockerCount = blockers.filter((b) => !b.resolved).length
  const runningAgents = agents.filter((a) => a.state === 'Running').length
  const blockedAgents = agents.filter((a) => a.state === 'Blocked').length

  // Project detail page
  const detailProject = selectedProject ? projects.find((p) => p.id === selectedProject) : null
  const detailTasks = detailProject ? tasks.filter((t) => t.projectId === detailProject.id) : []
  const detailBlockers = detailProject ? blockers.filter((b) => b.projectId === detailProject.id) : []
  const detailActivities = detailProject ? activities.filter((a) => a.projectId === detailProject.id || a.context.toLowerCase().includes(detailProject.name.toLowerCase())) : []
  const detailMilestones = detailProject ? milestones.filter((m) => m.projectId === detailProject.id) : []
  const detailKpis = detailProject ? kpis.filter((k) => k.projectId === detailProject.id) : kpis.slice(0, 3)

  const body = useMemo(() => {
    // PROJECT DETAIL VIEW
    if (detailProject && active === 'Projects') {
      return (
        <div className="detail-view">
          <div className="detail-header">
            <button className="back-btn" onClick={() => setSelectedProject(null)}>← Back</button>
            <h2>{detailProject.name}</h2>
            <span className={`pill ${detailProject.status === 'On Track' || detailProject.status === 'Active' ? 'ok' : detailProject.status === 'Blocked' ? 'danger' : 'warning'}`}>{detailProject.status}</span>
            <span className="pill info">{detailProject.stage}</span>
          </div>
          <div className="detail-tabs">
            {(['Summary', 'Tasks', 'Blockers', 'Updates', 'KPI'] as const).map((tab) => (
              <button key={tab} className={selectedTab === tab ? 'active' : ''} onClick={() => setSelectedTab(tab)}>{tab}</button>
            ))}
          </div>
          <div className="detail-body">
            {selectedTab === 'Summary' && (
              <div className="grid two">
                <Panel title="Project Info">
                  <ul className="settings-list">
                    <li><label>Owner</label><span>{detailProject.owner}</span></li>
                    <li><label>Stage</label><span className="pill info">{detailProject.stage}</span></li>
                    <li><label>Status</label><span className={`pill ${detailProject.status === 'On Track' ? 'ok' : 'warning'}`}>{detailProject.status}</span></li>
                    <li><label>Target date</label><span>{detailProject.targetDate}</span></li>
                    <li><label>Open blockers</label><span className={`pill ${openBlockerCount > 0 ? 'danger' : 'ok'}`}>{detailBlockers.filter((b) => !b.resolved).length}</span></li>
                    <li><label>Last updated</label><span>{detailProject.lastUpdatedAt ? fmtAgo(detailProject.lastUpdatedAt) : '—'}</span></li>
                  </ul>
                </Panel>
                <Panel title="Progress">
                  <div className="kpi-row" style={{ marginBottom: 12 }}>
                    <div><strong>Completion</strong><span>{detailProject.progressPct}%</span></div>
                    <div className="bar large"><i style={{ width: `${detailProject.progressPct}%` }} /></div>
                  </div>
                  <ul className="tight">
                    {detailMilestones.map((m) => (
                      <li key={m.id} className="milestone-row">
                        <span className={`pill ${m.status === 'done' ? 'ok' : m.status === 'overdue' ? 'danger' : 'info'}`}>{m.status}</span>
                        <span>{m.title}</span>
                        <em className="muted">{fmtDate(m.dueAt)}</em>
                      </li>
                    ))}
                  </ul>
                </Panel>
              </div>
            )}
            {selectedTab === 'Tasks' && (
              <div className="board compact">
                {TASK_STATUS_ORDER.filter((s) => s !== 'Backlog').map((s) => {
                  const bucket = detailTasks.filter((t) => t.status === s)
                  return (
                    <section key={s} className="column">
                      <h4>{s} <span className="count">({bucket.length})</span></h4>
                      {bucket.map((t) => {
                        const sla = slaState(t)
                        return (
                          <article key={t.id} className="card">
                            <strong>{t.title}</strong>
                            <small>👤 {t.assignee} · <span className="pill info">{t.priority}</span></small>
                            <small className={`sla ${sla.tone}`}>⏱ {sla.label}</small>
                          </article>
                        )
                      })}
                      {bucket.length === 0 && <div className="empty-col">Empty</div>}
                    </section>
                  )
                })}
              </div>
            )}
            {selectedTab === 'Blockers' && (
              <ul className="tight">
                {detailBlockers.length === 0 && <li className="muted">No blockers ✅</li>}
                {detailBlockers.map((b) => (
                  <li key={b.id} className={`blocker-row ${b.resolved ? 'resolved' : ''}`}>
                    <span className={`pill ${b.ageState === 'critical' ? 'danger' : b.ageState === 'warning' ? 'warning' : 'ok'}`}>{b.ageState}</span>
                    <span>{b.title}</span>
                    <em className="muted"> · {b.owner} · {fmtAgo(b.openedAt)}</em>
                    {!b.resolved && <button className="resolve-btn" onClick={() => resolveBlocker(b.id)}>Resolve ✓</button>}
                  </li>
                ))}
              </ul>
            )}
            {selectedTab === 'Updates' && (
              <ul className="tight activity-log">
                {detailActivities.length === 0 && <li className="muted">No updates yet</li>}
                {detailActivities.map((a) => (
                  <li key={a.id} className="activity-row">
                    <span className={`pill ${a.level === 'error' ? 'critical' : a.level === 'warn' ? 'warning' : 'ok'}`}>{a.level.toUpperCase()}</span>
                    <span className="activity-actor">{a.actor}</span>
                    <span className="activity-action">{a.action}</span>
                    <span className="activity-ctx">{a.context}</span>
                    <em className="ts">{fmtAgo(a.at)}</em>
                  </li>
                ))}
              </ul>
            )}
            {selectedTab === 'KPI' && (
              <div className="kpi-list">
                {detailKpis.map((k) => {
                  const target = (k.target ?? k.value) || 1
                  const ratio = target === 0 ? 0 : Math.min(100, Math.round((k.value / target) * 100))
                  return (
                    <div key={k.id} className="kpi-row">
                      <div><strong>{k.label}</strong><span>{k.value}{k.unit ?? ''} / {target}</span></div>
                      <div className="bar"><i style={{ width: `${ratio}%` }} /></div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )
    }

    switch (active) {
      case 'Overview':
        return (
          <div className="overview-layout">
            {/* Last-success timestamp row */}
            {lastSuccess && (
              <div className="last-success-row">
                <span className="pill ok">✅ Live</span>
                <span className="ls-label">Last successful sync: <strong>{fmtTime(lastSuccess)}</strong></span>
                {rateLimited && <span className="pill warning">⏳ Backing off — {rateLimitCooldown > 0 ? `retry in ${rateLimitCooldown}s` : 'retrying…'}</span>}
              </div>
            )}

            {/* P5: Mission Statement anchor */}
            <div className="mission-banner">
              <div className="mission-icon">🎯</div>
              <div className="mission-body">
                <strong>{MISSION.title}</strong>
                <p>{MISSION.statement}</p>
                <div className="mission-goals">
                  {MISSION.goals.map((g, i) => <span key={i} className="mission-goal">✦ {g}</span>)}
                </div>
              </div>
            </div>

            {/* Row 1: KPI stat cards */}
            <div className="stat-row">
              <StatBadge label="Active Projects" value={health.activeProjects} tone={health.activeProjects > 0 ? 'ok' : 'warn'} />
              <StatBadge label="Blocked Projects" value={health.blockedProjects} tone={health.blockedProjects > 0 ? 'danger' : 'ok'} />
              <StatBadge label="Open Blockers" value={health.openBlockers} tone={health.openBlockers > 0 ? 'danger' : 'ok'} />
              <StatBadge label="Critical Alerts" value={health.criticalAlerts} tone={health.criticalAlerts > 0 ? 'danger' : 'ok'} />
              <StatBadge label="Agent Utilization" value={`${health.agentUtilization}%`} tone={health.agentUtilization > 50 ? 'ok' : 'warn'} />
            </div>

            <div className="grid three-one">
              {/* Left: health score + alerts + project health */}
              <div className="grid-col">
                <div className="grid two">
                  <Panel title="Portfolio Health">
                    <div className="health-center">
                      <HealthScore score={health.score} />
                      <ul className="health-meta tight">
                        <li>🟢 On track: <strong>{health.onTrackProjects}</strong></li>
                        <li>🔴 Blocked: <strong>{health.blockedProjects}</strong></li>
                        <li>🤖 Agents running: <strong>{runningAgents}</strong></li>
                      </ul>
                    </div>
                  </Panel>

                  <Panel title="⚡ Critical Alerts" right={<span className={`pill ${alerts.filter((a) => a.severity === 'critical').length > 0 ? 'danger' : 'ok'}`}>{alerts.length}</span>}>
                    {alerts.length === 0
                      ? <p className="muted">No alerts — all clear ✅</p>
                      : <ul className="tight">
                          {alerts.slice(0, 6).map((a) => (
                            <li key={a.id}>
                              <span className={`pill ${a.severity}`}>{a.source}</span> {a.message}
                              <em className="ts"> · {fmtAgo(a.createdAt)}</em>
                            </li>
                          ))}
                        </ul>
                    }
                  </Panel>
                </div>

                <Panel title="📂 Project Health">
                  <ul className="project-list">
                    {filteredProjects.map((p) => (
                      <li key={p.id} className="project-item">
                        <div className="project-meta">
                          <strong>{p.name}</strong>
                          <div className="row">
                            <span className={`pill ${p.status === 'On Track' || p.status === 'Active' ? 'ok' : p.status === 'Blocked' ? 'danger' : 'warning'}`}>{p.status}</span>
                            <span className="pill info">{p.stage}</span>
                          </div>
                        </div>
                        <div className="bar"><i style={{ width: `${p.progressPct}%` }} /></div>
                        <div className="project-stats">
                          <span>{p.progressPct}% done</span>
                          <span>{p.openBlockers ?? 0} blockers</span>
                          <span>target {p.targetDate}</span>
                          {p.lastUpdatedAt && <span>updated {fmtAgo(p.lastUpdatedAt)}</span>}
                        </div>
                      </li>
                    ))}
                  </ul>
                </Panel>
              </div>

              {/* Right: agent utilization + sync + milestones */}
              <div className="grid-col">
                <Panel title="🤖 Agent Utilization">
                  <div className="agent-util-list">
                    {agents.map((a) => (
                      <div key={a.id} className="agent-util-row">
                        <span className="agent-util-name">{a.name}</span>
                        <span className={`pill ${a.state === 'Running' ? 'ok' : a.state === 'Blocked' ? 'danger' : 'warning'}`}>{a.state}</span>
                        {a.currentTask && <span className="agent-task-snippet">↳ {a.currentTask.slice(0, 45)}</span>}
                        <div className="bar"><i style={{ width: `${a.successRatePct}%` }} /></div>
                        <small className="muted">♥ {fmtAgo(a.heartbeatAt)}</small>
                      </div>
                    ))}
                  </div>
                </Panel>

                <Panel title="🗓 Latest Milestones">
                  <ul className="tight">
                    {milestones.slice(0, 6).map((m) => (
                      <li key={m.id} className="milestone-row">
                        <span className={`pill ${m.status === 'done' ? 'ok' : m.status === 'overdue' ? 'danger' : 'info'}`}>{m.status}</span>
                        <span>{m.title}</span>
                        <em className="ts">{fmtDate(m.dueAt)}</em>
                      </li>
                    ))}
                    {milestones.length === 0 && <li className="muted">No milestones yet</li>}
                  </ul>
                </Panel>

                <Panel title="💬 Discord Sync" right={<span className={`pill ${syncEnabled ? 'ok' : 'warning'}`}>{syncEnabled ? 'LIVE' : 'OFF'}</span>}>
                  <button onClick={() => setSyncEnabled((v) => !v)} style={{ marginBottom: 8 }}>{syncEnabled ? 'Pause' : 'Resume'}</button>
                  <ul className="tight">
                    {syncEvents.slice(0, 5).map((e) => (
                      <li key={e.id}>
                        <span className="pill info">{e.channel}</span> {e.payload.slice(0, 50)}
                        <em className="ts"> · {fmtAgo(e.syncedAt)}</em>
                      </li>
                    ))}
                    {syncEvents.length === 0 && <li className="muted">No sync events yet</li>}
                  </ul>
                </Panel>
              </div>
            </div>
          </div>
        )

      case 'Projects':
        return (
          <Panel title="📂 Projects — Live" right={<span className="pill info">{filteredProjects.length} projects</span>}>
            <div className="project-list full">
              {filteredProjects.map((p) => (
                <div key={p.id} className="project-card" onClick={() => { setSelectedProject(p.id); setSelectedTab('Summary') }}>
                  <div className="project-meta">
                    <strong>{p.name}</strong>
                    <div className="row">
                      <span className={`pill ${p.status === 'On Track' || p.status === 'Active' ? 'ok' : p.status === 'Blocked' ? 'danger' : 'warning'}`}>{p.status}</span>
                      <span className="pill info">{p.stage}</span>
                    </div>
                  </div>
                  <div className="project-row">
                    <span className="muted">Owner: {p.owner}</span>
                    <span className="muted">Target: {p.targetDate}</span>
                    {p.lastUpdatedAt && <span className="muted">Updated: {fmtAgo(p.lastUpdatedAt)}</span>}
                    <span className={`muted ${(p.openBlockers ?? 0) > 0 ? 'danger' : ''}`}>{p.openBlockers ?? 0} blockers</span>
                  </div>
                  <div className="bar large"><i style={{ width: `${p.progressPct}%` }} /></div>
                  <div className="project-stats">
                    <span>{p.progressPct}% complete</span>
                    <span>{tasks.filter((t) => t.projectId === p.id && t.status === 'Done').length} done</span>
                    <span>{tasks.filter((t) => t.projectId === p.id && t.status === 'In Progress').length} in progress</span>
                  </div>
                  <span className="open-link muted">Click for details →</span>
                </div>
              ))}
            </div>
          </Panel>
        )

      case 'Agents': {
        const ACC_AGENT_KEYS = ['build-forge', 'main', 'ops-monitor', 'growth-lab', 'leng']
        const DETAIL_TABS = ['Summary', 'Workspace Docs', 'Skills', 'Tools & Config', 'Runtime Health', 'Timeline'] as const

        if (selectedAgent && agentDetail) {
          const { member, status, workspaceDocs, skills, toolConfig, runtimeHealth, timeline } = agentDetail
          return (
            <div className="acc-detail">
              <div className="acc-detail-header">
                <button onClick={() => { setSelectedAgent(null); setAgentDetailTab(0) }}>← Back</button>
                <div className="acc-detail-title">
                  <span className="acc-name">{member.name}</span>
                  <span className={`pill ${status.state === 'Running' ? 'ok' : status.state === 'Blocked' ? 'danger' : 'warning'}`}>{status.state}</span>
                  <span className="muted">{member.roleLabel}</span>
                </div>
              </div>
              <div className="acc-tabs">
                {DETAIL_TABS.map((t, i) => (
                  <button key={t} className={`tab-btn ${agentDetailTab === i ? 'active' : ''}`} onClick={() => setAgentDetailTab(i)}>{t}</button>
                ))}
              </div>

              {agentDetailTab === 0 && (
                <div className="acc-tab-body grid two">
                  <Panel title="Agent Summary">
                    <ul className="settings-list">
                      <li><label>Role</label><span>{member.roleLabel}</span></li>
                      <li><label>State</label><span className={`pill ${status.state === 'Running' ? 'ok' : status.state === 'Blocked' ? 'danger' : 'warning'}`}>{status.state}</span></li>
                      <li><label>Current task</label><span>{status.currentTask ?? member.currentTask ?? '—'}</span></li>
                      <li><label>Workspace</label><code className="acc-path">{member.workspacePath}</code></li>
                      <li><label>Escalation</label><span>{member.escalationPath}</span></li>
                      <li><label>Heartbeat</label><span>{status.heartbeatAt ? fmtAgo(status.heartbeatAt) : '—'}</span></li>
                      <li><label>SLA state</label><span className={`pill ${status.heartbeatSlaState === 'ok' ? 'ok' : status.heartbeatSlaState === 'at-risk' ? 'warning' : 'danger'}`}>{status.heartbeatSlaState ?? 'unknown'}</span></li>
                      <li><label>Missed checkpoints</label><span>{status.missedCheckpoints ?? 0}</span></li>
                      <li><label>Success rate</label><span>{status.successRatePct}%</span></li>
                    </ul>
                  </Panel>
                  <Panel title="Owned Channels">
                    <ul className="tight">
                      {member.ownedChannels.map((ch) => <li key={ch} className="row"><span className="pill info">{ch}</span></li>)}
                    </ul>
                    <div style={{ marginTop: 12 }}>
                      <div className="tag-row">{member.toolProfile.map((t) => <span key={t} className="tool-tag">{t}</span>)}</div>
                    </div>
                  </Panel>
                </div>
              )}

              {agentDetailTab === 1 && (
                <div className="acc-tab-body">
                  {(['agentsMd', 'memoryMd', 'heartbeatMd', 'operatingPlaybook'] as const).map((key) => {
                    const labels: Record<string, string> = { agentsMd: 'AGENTS.md', memoryMd: 'MEMORY.md', heartbeatMd: 'HEARTBEAT.md', operatingPlaybook: 'OPERATING_PLAYBOOK.md' }
                    const content = workspaceDocs[key]
                    return content ? (
                      <Panel key={key} title={`📄 ${labels[key]}`}>
                        <pre className="doc-pre">{content}</pre>
                      </Panel>
                    ) : (
                      <Panel key={key} title={`📄 ${labels[key]}`}><p className="muted">Not found</p></Panel>
                    )
                  })}
                </div>
              )}

              {agentDetailTab === 2 && (
                <div className="acc-tab-body">
                  <Panel title={`🔌 Skills (${skills.length})`}>
                    {skills.length === 0 ? <p className="muted">No skills registered</p> : (
                      <div className="skill-grid">
                        {skills.map((s) => (
                          <div key={s.name} className="skill-card">
                            <div className="row"><strong>{s.name}</strong><span className="pill info">v{s.version}</span></div>
                            <code className="acc-path">{s.location}</code>
                            <div className="tag-row">{s.flags.map((f) => <span key={f} className={`tool-tag ${f === 'deprecated' ? 'warn-tag' : ''}`}>{f}</span>)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Panel>
                </div>
              )}

              {agentDetailTab === 3 && (
                <div className="acc-tab-body grid two">
                  <Panel title="✅ Allowed Tools">
                    <div className="tag-row">{toolConfig.allowed.map((t) => <span key={t} className="tool-tag ok-tag">{t}</span>)}</div>
                  </Panel>
                  <Panel title="🚫 Denied Tools">
                    {toolConfig.denied.length === 0 ? <p className="muted">No restrictions</p>
                      : <div className="tag-row">{toolConfig.denied.map((t) => <span key={t} className="tool-tag deny-tag">{t}</span>)}</div>}
                  </Panel>
                  <Panel title="📡 Channel Bindings">
                    <ul className="tight">
                      {Object.entries(toolConfig.channelBindings).map(([label, id]) => (
                        <li key={label} className="row"><span className="pill info">{label}</span><code className="muted">{id}</code></li>
                      ))}
                    </ul>
                  </Panel>
                  <Panel title="⚙️ Runtime Config">
                    <ul className="settings-list">
                      <li><label>Model</label><span>{toolConfig.modelOverride ?? 'default'}</span></li>
                      <li><label>Thinking</label><span>{toolConfig.thinkingMode ?? 'default'}</span></li>
                    </ul>
                  </Panel>
                </div>
              )}

              {agentDetailTab === 4 && (
                <div className="acc-tab-body">
                  <Panel title={`🏥 Runtime Health — ACP: ${runtimeHealth.acpStatus.toUpperCase()}`} right={
                    <span className={`pill ${runtimeHealth.acpStatus === 'healthy' ? 'ok' : runtimeHealth.acpStatus === 'degraded' ? 'warning' : 'danger'}`}>{runtimeHealth.acpStatus}</span>
                  }>
                    <ul className="settings-list">
                      <li><label>Last success</label><span>{runtimeHealth.lastSuccessfulRun ? fmtAgo(runtimeHealth.lastSuccessfulRun) : '—'}</span></li>
                      <li><label>Context tokens</label><span>{runtimeHealth.contextTokens ? `~${Math.round(runtimeHealth.contextTokens / 1000)}k` : '—'}</span></li>
                      <li><label>Run count</label><span>{runtimeHealth.runCount ?? 0} activities</span></li>
                      <li><label>Recent errors</label><span className={`pill ${runtimeHealth.recentErrors.length > 0 ? 'danger' : 'ok'}`}>{runtimeHealth.recentErrors.length}</span></li>
                    </ul>
                  </Panel>
                  {runtimeHealth.recentErrors.length > 0 && (
                    <Panel title="Recent Errors">
                      <ul className="tight">
                        {runtimeHealth.recentErrors.map((e, i) => (
                          <li key={i} className="error-row">
                            <span className="pill danger">{e.kind}</span>
                            <span>{e.msg}</span>
                            <em className="ts">{fmtAgo(e.ts)}</em>
                          </li>
                        ))}
                      </ul>
                    </Panel>
                  )}
                </div>
              )}

              {agentDetailTab === 5 && (
                <div className="acc-tab-body">
                  <Panel title={`📋 Agent Timeline (${timeline.length} events)`}>
                    {timeline.length === 0 ? <p className="muted">No timeline events</p> : (
                      <ul className="tight acc-timeline">
                        {timeline.map((e, i) => (
                          <li key={i} className={`acc-tl-row tl-kind-${e.kind.toLowerCase()}`}>
                            <span className={`pill ${e.kind === 'DONE' ? 'ok' : e.kind === 'BLOCKED' || e.kind === 'ERROR' ? 'danger' : e.kind === 'PROOF' ? 'info' : 'warning'}`}>{e.kind}</span>
                            <span className="acc-tl-msg">{e.msg}</span>
                            {e.proofUrl && <a href={e.proofUrl} target="_blank" rel="noreferrer" className="proof-link">🔗 proof</a>}
                            <em className="ts">{fmtAgo(e.ts)}</em>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>
                </div>
              )}
            </div>
          )
        }

        // Overview grid
        return (
          <div className="acc-layout">
            <div className="acc-header row">
              <h3>🤖 Agent Control Center</h3>
              <div className="row">
                <span className="pill ok">{runningAgents} running</span>
                <span className="pill danger">{blockedAgents} blocked</span>
                <span className="pill info">{agents.length} total</span>
              </div>
            </div>
            <div className="acc-grid">
              {ACC_AGENT_KEYS.map((key) => {
                const agent = agents.find((a) => a.name.toLowerCase().includes(key))
                const member = teamRegistry.find((m) => m.agentKey === key)
                if (!agent && !member) return null
                const name = member?.name ?? agent?.name ?? key
                const state = agent?.state ?? member?.status ?? 'Offline'
                const hbEntry = heartbeatEntries.find((h) => h.agentName.toLowerCase().includes(key))
                return (
                  <div key={key} className={`acc-card state-${state.toLowerCase()}`} onClick={() => { setSelectedAgent(key); setAgentDetailTab(0) }}>
                    <div className="acc-card-head">
                      <div>
                        <div className="acc-card-name">{name}</div>
                        <div className="acc-card-role">{member?.roleLabel ?? 'Agent'}</div>
                      </div>
                      <span className={`pill ${state === 'Running' ? 'ok' : state === 'Blocked' ? 'danger' : 'warning'}`}>{state}</span>
                    </div>
                    <div className="acc-card-task">{agent?.currentTask ?? member?.currentTask ?? 'No active task'}</div>
                    <div className="acc-card-meta">
                      <span>♥ {agent?.heartbeatAt ? fmtAgo(agent.heartbeatAt) : '—'}</span>
                      <span className={`pill ${hbEntry?.slaState === 'ok' ? 'ok' : hbEntry?.slaState === 'at-risk' ? 'warning' : 'danger'}`} style={{ fontSize: '0.7rem' }}>
                        SLA: {hbEntry?.slaState ?? 'ok'}
                      </span>
                    </div>
                    <div className="acc-card-path">{member?.workspacePath ?? '—'}</div>
                    <div className="acc-card-model">{AGENT_TOOL_CONFIG_PREVIEW[key]}</div>
                    <div className="acc-card-footer">
                      <button onClick={(e) => { e.stopPropagation(); setSelectedAgent(key); setAgentDetailTab(0) }}>View Details →</button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      }

      case 'Tasks':
        return (
          <div>
            <div className="task-legend row" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 6 }}>
              <span className="muted" style={{ fontSize: '0.8rem' }}>Workflow:</span>
              {TASK_STATUS_ORDER.map((s, i) => (
                <span key={s} className="row" style={{ gap: 3, alignItems: 'center' }}>
                  <span className={`pill ${s === 'Blocked' ? 'danger' : s === 'Done' ? 'ok' : s === 'Approved' ? 'ok' : 'info'}`} style={{ fontSize: '0.65rem' }}>{s}</span>
                  {i < TASK_STATUS_ORDER.length - 1 && <span className="muted" style={{ fontSize: '0.7rem' }}>→</span>}
                </span>
              ))}
            </div>
            <div className="board wide">
              {TASK_STATUS_ORDER.map((s) => (
                <section key={s} className={`column ${s === 'Blocked' ? 'blocked-col' : ''}`}>
                  <h4>{s} <span className="count">({taskBuckets[s]?.length ?? 0})</span></h4>
                  {(taskBuckets[s] ?? []).map((t) => {
                    const sla = slaState(t)
                    const validNext = TASK_TRANSITIONS[t.status] ?? []
                    return (
                      <article key={t.id} className={`card ${s === 'Blocked' ? 'blocked-card' : ''}`}>
                        <strong>{t.title}</strong>
                        <small className="muted">{projectName(t.projectId)}</small>
                        <small>👤 {t.assignee} · <span className="pill info">{t.priority}</span></small>
                        <small className={`sla ${sla.tone}`}>⏱ SLA: {sla.label}</small>
                        {t.transitionCount !== undefined && t.transitionCount > 0 && (
                          <small className="muted">↔ {t.transitionCount} transitions</small>
                        )}
                        {t.evidenceUrl && <small><a href={t.evidenceUrl} target="_blank" rel="noopener">🔗 evidence</a></small>}
                        {/* P4: Proof gate input for In Progress → Peer Review */}
                        {t.status === 'In Progress' && !t.proofArtifact && (
                          <div className="proof-gate">
                            <label className="proof-label">🔗 Proof artifact (required for Peer Review)</label>
                            <input
                              className="proof-input"
                              placeholder="commit hash, URL, or description"
                              value={proofInput[t.id] ?? ''}
                              onChange={(e) => setProofInput((prev) => ({ ...prev, [t.id]: e.target.value }))}
                            />
                          </div>
                        )}
                        {t.proofArtifact && (
                          <small className="proof-badge">✅ Proof: {t.proofArtifact.url.slice(0, 40)}</small>
                        )}
                        {/* P4: Review actions for Peer Review / Review states */}
                        {(t.status === 'Peer Review' || t.status === 'Review') && !t.reviewRecord && (
                          <div className="review-gate">
                            <input
                              className="proof-input"
                              placeholder="Review comment (optional)"
                              value={reviewInput[t.id] ?? ''}
                              onChange={(e) => setReviewInput((prev) => ({ ...prev, [t.id]: e.target.value }))}
                            />
                            <div className="row">
                              <button className="review-pass" onClick={() => submitReview(t.id, 'PASS')}>✅ PASS</button>
                              <button className="review-fail" onClick={() => submitReview(t.id, 'CHANGES_REQUIRED')}>↩ CHANGES</button>
                            </div>
                          </div>
                        )}
                        {isReviewPending(t) && (
                          <small className="review-badge warn">⏳ REVIEW_PENDING — awaiting leng PASS</small>
                        )}
                        {t.reviewRecord && (
                          <small className={`review-badge ${t.reviewRecord.action === 'PASS' ? 'ok' : 'warn'}`}>
                            {t.reviewRecord.action === 'PASS' ? '✅' : '↩'} {t.reviewRecord.action} by {t.reviewRecord.reviewer}
                          </small>
                        )}
                        {validNext.length > 0 ? (
                          <div className="row wrap">
                            {validNext.map((nx) => (
                              <button key={nx} className="transition-btn" onClick={() => moveTask(t.id, nx)}>→ {nx}</button>
                            ))}
                          </div>
                        ) : (
                          <small className="muted">Terminal state</small>
                        )}
                      </article>
                    )
                  })}
                  {(taskBuckets[s]?.length ?? 0) === 0 && <div className="empty-col">Empty</div>}
                </section>
              ))}
            </div>
          </div>
        )

      case 'KPIs':
        return (
          <Panel title="📊 KPI Dashboard — Live">
            <div className="kpi-list big">
              {kpis.map((k) => {
                const target = (k.target ?? k.value) || 1
                const ratio = target === 0 ? 0 : Math.min(100, Math.round((k.value / target) * 100))
                const trendIcon = k.trend === 'up' ? '↑' : k.trend === 'down' ? '↓' : '→'
                return (
                  <div key={k.id} className="kpi-row big">
                    <div>
                      <strong>{k.label}</strong>
                      <span className="kpi-val">{k.value}{k.unit ?? ''}</span>
                      <span className="kpi-target">/ {target}</span>
                      <span className={`trend ${k.trend}`}>{trendIcon} {k.trend}</span>
                    </div>
                    <div className="bar large"><i style={{ width: `${ratio}%` }} /></div>
                    <div className="kpi-pct">{ratio}%</div>
                  </div>
                )
              })}
            </div>
          </Panel>
        )

      case 'Blockers':
        return (
          <Panel title="🚧 Blockers Center" right={
            <div className="row">
              <span className={`pill ${openBlockerCount > 0 ? 'danger' : 'ok'}`}>{openBlockerCount} open</span>
              <span className="pill warning">{blockers.filter((b) => !b.resolved && b.ageState === 'warning').length} &gt;2h</span>
              <span className="pill danger">{blockers.filter((b) => !b.resolved && b.ageState === 'critical').length} &gt;8h</span>
            </div>
          }>
            <ul className="tight">
              {filteredBlockers.length === 0 && <li className="muted">No blockers — clear ✅</li>}
              {filteredBlockers.map((b) => {
                const ageHours = Math.round((Date.now() - new Date(b.openedAt).getTime()) / 3600000)
                return (
                  <li key={b.id} className={`blocker-row ${b.resolved ? 'resolved' : ''}`}>
                    <span className={`pill ${b.resolved ? 'ok' : b.ageState === 'critical' ? 'danger' : b.ageState === 'warning' ? 'warning' : 'info'}`}>
                      {b.resolved ? 'resolved' : `${ageHours}h`}
                    </span>
                    <span className={`pill ${b.severity === 'Critical' ? 'danger' : b.severity === 'High' ? 'warning' : 'info'}`}>{b.severity}</span>
                    <span className="blocker-title">{b.title}</span>
                    <span className="muted"> · {b.owner}</span>
                    {b.dependencyOwner && <span className="muted"> → dep: {b.dependencyOwner}</span>}
                    {b.requiredDecision && <em className="muted decision"> needs: {b.requiredDecision}</em>}
                    {!b.resolved && <button className="resolve-btn" onClick={() => resolveBlocker(b.id)}>Resolve ✓</button>}
                  </li>
                )
              })}
            </ul>
          </Panel>
        )

      case 'Activity Log':
        return (
          <Panel title="📋 Activity Log — Live" right={<span className="pill info">{filteredActivities.length} events</span>}>
            {auditLog.length > 0 && (
              <details style={{ marginBottom: 12 }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--accent)' }}>
                  🔍 Event-Sourced Audit Trail — {auditLog.length} transitions
                </summary>
                <div className="event-log" style={{ marginTop: 8 }}>
                  {auditLog.slice(0, 50).map((ae) => (
                    <div key={ae.id} className="event-row">
                      <span className={`pill ${ae.toStatus === 'Done' ? 'ok' : ae.toStatus === 'Blocked' ? 'critical' : 'info'}`} style={{ fontSize: '0.65rem' }}>{ae.toStatus}</span>
                      <span className="event-key">{ae.taskId}</span>
                      {ae.fromStatus && <span className="muted" style={{ fontSize: '0.72rem' }}>{ae.fromStatus} →</span>}
                      <span style={{ fontSize: '0.72rem' }}>{ae.actorName}</span>
                      {ae.sourceChannelName && <span className="event-detail">via {ae.sourceChannelName}</span>}
                      {ae.sourceMessageId && <span className="event-detail">msg:{ae.sourceMessageId.slice(-6)}</span>}
                      {ae.sourceEventKind && <span className={`pill ${ae.sourceEventKind === 'gate_pass' ? 'ok' : ae.sourceEventKind === 'discord_message' ? 'info' : 'warning'}`} style={{ fontSize: '0.6rem' }}>{ae.sourceEventKind}</span>}
                      <em className="ts" style={{ marginLeft: 'auto' }}>{fmtAgo(ae.ts)}</em>
                    </div>
                  ))}
                </div>
              </details>
            )}
            <div className="activity-filters row">
              {['all', 'info', 'warn', 'error'].map((f) => (
                <button key={f} className={activityFilter === f ? 'active-filter' : ''} onClick={() => setActivityFilter(f)}>{f}</button>
              ))}
              {projects.map((p) => (
                <button key={p.id} className={activityFilter === p.id ? 'active-filter' : ''} onClick={() => setActivityFilter(p.id)}>{p.name}</button>
              ))}
            </div>
            <ul className="tight activity-log" style={{ marginTop: 10 }}>
              {filteredActivities.map((a) => (
                <li key={a.id} className="activity-row">
                  <span className={`pill ${a.level === 'error' ? 'critical' : a.level === 'warn' ? 'warning' : 'ok'}`}>{a.level.toUpperCase()}</span>
                  <span className="activity-actor">{a.actor}</span>
                  <span className="activity-action">{a.action}</span>
                  <span className="activity-ctx">{a.context}</span>
                  {a.evidenceUrl && <a className="evidence-link" href={a.evidenceUrl} target="_blank" rel="noopener">🔗</a>}
                  <em className="ts">{fmtAgo(a.at)}</em>
                </li>
              ))}
              {filteredActivities.length === 0 && <li className="muted">No matching activity</li>}
            </ul>
          </Panel>
        )

      case 'Timeline': {
        const kindOptions = ['all', 'event', 'decision', 'lesson', 'milestone', 'blocker', 'proof'] as const
        return (
          <Panel title="🗂 Memory Timeline — Project Journal" right={<span className="pill info">{filteredTimeline.length} entries</span>}>
            <div className="timeline-filters row">
              <input
                className="tl-search"
                value={timelineQuery}
                onChange={(e) => setTimelineQuery(e.target.value)}
                placeholder="Search timeline…"
              />
              <select value={timelineKind} onChange={(e) => setTimelineKind(e.target.value)}>
                {kindOptions.map((k) => <option key={k} value={k}>{k === 'all' ? 'All kinds' : k}</option>)}
              </select>
              <select value={timelineProject} onChange={(e) => setTimelineProject(e.target.value)}>
                <option value="all">All projects</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div className="timeline-body">
              {Object.entries(timelineGroups).map(([date, entries]) => (
                <div key={date} className="timeline-day">
                  <div className="timeline-date-label">{date}</div>
                  {entries.map((e) => (
                    <div key={e.id} className={`timeline-entry tl-${e.kind}`}>
                      <span className="tl-icon">{KIND_ICONS[e.kind]}</span>
                      <div className="tl-content">
                        <div className="tl-title">
                          <span className={`pill ${KIND_COLORS[e.kind]}`}>{e.kind}</span>
                          <strong>{e.title}</strong>
                        </div>
                        <div className="tl-body">{e.body}</div>
                        <div className="tl-meta">
                          <em>{e.actor}</em>
                          {e.tags.map((tag) => <span key={tag} className="tl-tag">{tag}</span>)}
                          {e.sourceMessageId && (
                            <span className="tl-tag" title={`Discord msg: ${e.sourceMessageId}`}>
                              📨 {e.sourceChannelName ?? '#?'} :{e.sourceMessageId.slice(-6)}
                            </span>
                          )}
                          {e.sourceEventKind && !e.sourceMessageId && (
                            <span className="tl-tag muted">{e.sourceEventKind}</span>
                          )}
                          <span className="muted">{fmtAgo(e.timestamp)}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
              {Object.keys(timelineGroups).length === 0 && <p className="muted">No timeline entries match your filters.</p>}
            </div>
          </Panel>
        )
      }

      case 'Notifications': {
        const escalations = notifications.filter((n) => n.requiresEscalation)
        const postSummary = async () => {
          try {
            await dataSource.appendActivity({ actor: 'Mission Control', action: 'Summary', context: managerSummary.slice(0, 120), level: 'info' })
            setSummaryPosted(true)
            setTimeout(() => setSummaryPosted(false), 4000)
          } catch (e: any) { setError(e?.message) }
        }
        return (
          <div className="notif-layout">
            <Panel title="📣 Manager Summary Feed — #mission-control" right={
              <button onClick={postSummary} className={summaryPosted ? 'rule-on' : ''}>
                {summaryPosted ? '✅ Posted' : '📤 Post to #mission-control'}
              </button>
            }>
              <pre className="summary-pre">{managerSummary}</pre>
            </Panel>

            <Panel title={`🚨 Escalations (${escalations.length})`} right={
              <span className={`pill ${escalations.length > 0 ? 'danger' : 'ok'}`}>{escalations.length} require action</span>
            }>
              {escalations.length === 0
                ? <p className="muted">No escalations pending ✅</p>
                : <ul className="tight">
                    {escalations.map((n) => (
                      <li key={n.id} className="notif-row">
                        <span className="pill danger">{n.kind}</span>
                        <span>{n.message}</span>
                        <em className="ts">{fmtAgo(n.timestamp)}</em>
                      </li>
                    ))}
                  </ul>
              }
            </Panel>

            <Panel title={`🔔 All Notifications (${notifications.length})`} right={
              <span className="pill info">{notifications.filter((n) => n.severity === 'critical').length} critical</span>
            }>
              <ul className="tight notif-list">
                {notifications.map((n) => (
                  <li key={n.id} className="notif-row">
                    <span className={`pill ${n.severity === 'critical' ? 'danger' : n.severity === 'warning' ? 'warning' : 'ok'}`}>{n.kind}</span>
                    <span>{n.message}</span>
                    <em className="ts">{fmtAgo(n.timestamp)}</em>
                  </li>
                ))}
                {notifications.length === 0 && <li className="muted">No notifications</li>}
              </ul>
            </Panel>
          </div>
        )
      }

      case 'Dependencies': {
        const SEV_COLOR: Record<string, string> = { Critical: 'danger', High: 'warning', Medium: 'info', Low: 'info' }
        const AGE_COLOR: Record<string, string> = { critical: 'danger', warning: 'warning', fresh: 'ok' }
        return (
          <div className="dep-layout">
            <Panel title={`🕸 Dependency Graph — ${dependencyGraph.length} active blocker edges`} right={
              <span className={`pill ${dependencyGraph.filter((e) => e.ageState === 'critical').length > 0 ? 'danger' : 'ok'}`}>
                {dependencyGraph.filter((e) => e.ageState === 'critical').length} critical
              </span>
            }>
              {dependencyGraph.length === 0 ? (
                <p className="muted">✅ No active cross-agent dependencies</p>
              ) : (
                <div className="dep-graph">
                  {dependencyGraph.map((edge) => (
                    <div key={edge.blockerId} className={`dep-edge age-${edge.ageState}`}>
                      <div className="dep-edge-header">
                        <span className="dep-from">{edge.from}</span>
                        <span className="dep-arrow">→ blocked by →</span>
                        <span className="dep-to">{edge.to}</span>
                        <span className={`pill ${SEV_COLOR[edge.severity] ?? 'info'}`}>{edge.severity}</span>
                        <span className={`pill ${AGE_COLOR[edge.ageState]}`}>{edge.ageH}h old</span>
                      </div>
                      <div className="dep-blocker-title">{edge.blockerTitle}</div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="📊 Dependency Matrix">
              <div className="dep-matrix">
                <table className="dep-table">
                  <thead>
                    <tr>
                      <th>From</th>
                      <th>Needs</th>
                      <th>Blocker</th>
                      <th>Age</th>
                      <th>Severity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dependencyGraph.length === 0
                      ? <tr><td colSpan={5} className="muted">No dependencies</td></tr>
                      : dependencyGraph.map((e) => (
                          <tr key={e.blockerId} className={`dep-row-${e.ageState}`}>
                            <td><strong>{e.from}</strong></td>
                            <td>{e.to}</td>
                            <td>{e.blockerTitle.slice(0, 50)}</td>
                            <td className={e.ageState === 'critical' ? 'danger' : e.ageState === 'warning' ? 'warn' : ''}>{e.ageH}h</td>
                            <td><span className={`pill ${SEV_COLOR[e.severity] ?? 'info'}`}>{e.severity}</span></td>
                          </tr>
                        ))
                    }
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        )
      }

      case 'Policy': {
        const STATUS_ICON: Record<string, string> = { pass: '✅', warn: '⚠️', fail: '❌', unknown: '❓' }
        const STATUS_COL: Record<string, string> = { pass: 'ok', warn: 'warning', fail: 'danger', unknown: 'info' }
        const categories = ['docs', 'heartbeat', 'boundaries', 'tooling', 'workspace'] as const
        const passCount = policyChecks.filter((c) => c.status === 'pass').length
        const warnCount = policyChecks.filter((c) => c.status === 'warn').length
        return (
          <div className="policy-layout">
            <Panel title="📋 Policy Conformance" right={
              <div className="row">
                <span className="pill ok">{passCount} pass</span>
                <span className="pill warning">{warnCount} warn</span>
                <span className="pill danger">{policyFailCount} fail</span>
              </div>
            }>
              <div className="policy-summary-bar">
                <div className="bar" style={{ height: 8, marginBottom: 12 }}>
                  <i style={{ width: `${Math.round(passCount / policyChecks.length * 100)}%`, background: 'var(--ok)' }} />
                </div>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
                  <span className="muted">Score: {Math.round(passCount / policyChecks.length * 100)}% conformant</span>
                  {policyFailCount === 0 && <span className="pill ok">✅ Fully compliant</span>}
                </div>
              </div>
              {categories.map((cat) => {
                const catChecks = policyChecks.filter((c) => c.category === cat)
                if (catChecks.length === 0) return null
                return (
                  <div key={cat} className="policy-category">
                    <div className="policy-cat-label">{cat.toUpperCase()}</div>
                    <ul className="tight policy-list">
                      {catChecks.map((c) => (
                        <li key={c.id} className={`policy-row status-${c.status}`}>
                          <span className="policy-icon">{STATUS_ICON[c.status]}</span>
                          <div className="policy-content">
                            <div className="row">
                              <span className={`pill ${STATUS_COL[c.status]}`}>{c.agentKey}</span>
                              <strong>{c.label}</strong>
                            </div>
                            <div className="policy-desc">{c.description}</div>
                            {c.detail && <div className={`policy-detail ${c.status === 'fail' ? 'danger' : ''}`}>{c.detail}</div>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              })}
            </Panel>
          </div>
        )
      }

      case 'Team Registry': {
        return (
          <div className="team-registry">
            <div className="registry-header">
              <h3>🧑‍💻 Team Registry — Agent Source of Truth</h3>
              <span className="pill info">{teamRegistry.length} agents</span>
            </div>

            {/* P3: Heartbeat Monitor panel */}
            <Panel title="💓 Heartbeat / Activity Monitor" right={
              <span className={`pill ${heartbeatEntries.some((h) => h.slaState === 'blocked') ? 'danger' : heartbeatEntries.some((h) => h.slaState === 'at-risk') ? 'warning' : 'ok'}`}>
                {heartbeatEntries.filter((h) => h.slaState === 'ok').length} ok / {heartbeatEntries.filter((h) => h.slaState === 'at-risk').length} at-risk / {heartbeatEntries.filter((h) => h.slaState === 'blocked').length} blocked
              </span>
            }>
              <div className="heartbeat-grid">
                {heartbeatEntries.map((h) => (
                  <div key={h.agentId} className={`heartbeat-card hb-${h.slaState}`}>
                    <div className="hb-row">
                      <strong>{h.agentName}</strong>
                      <span className={`pill ${h.state === 'Running' ? 'ok' : h.state === 'Blocked' ? 'danger' : 'warning'}`}>{h.state}</span>
                      <span className={`pill ${h.slaState === 'ok' ? 'ok' : h.slaState === 'at-risk' ? 'warning' : 'danger'}`}>
                        {h.slaState === 'ok' ? '✅ ON-TIME' : h.slaState === 'at-risk' ? '⚠️ AT-RISK' : '🔴 BLOCKED'}
                      </span>
                    </div>
                    {h.currentTask && <div className="hb-task">↳ {h.currentTask.slice(0, 60)}</div>}
                    <div className="hb-meta">
                      <span>Last update: <strong>{fmtElapsed(h.lastUpdateAgo)}</strong></span>
                      <span>Missed checkpoints: <strong className={h.missedCheckpoints >= 2 ? 'danger' : ''}>{h.missedCheckpoints}</strong></span>
                      <span>SLA: {h.checkpointSlaMinutes}m</span>
                    </div>
                    {h.slaState === 'at-risk' && (
                      <div className="hb-alert">⏱ No update in {fmtElapsed(h.lastUpdateAgo)} — checkpoint overdue</div>
                    )}
                    {h.slaState === 'blocked' && (
                      <div className="hb-alert critical">🚨 {h.missedCheckpoints} missed checkpoints — escalate now</div>
                    )}
                  </div>
                ))}
              </div>
            </Panel>

            {/* P1: Team Registry cards */}
            <div className="registry-grid">
              {teamRegistry.map((m) => (
                <div key={m.id} className={`registry-card state-${m.status.toLowerCase()}`}>
                  <div className="registry-head">
                    <div>
                      <div className="registry-name">{m.name}</div>
                      <div className="registry-role">{m.roleLabel}</div>
                    </div>
                    <span className={`pill ${m.status === 'Running' ? 'ok' : m.status === 'Blocked' ? 'danger' : m.status === 'Offline' ? 'warning' : 'info'}`}>{m.status}</span>
                  </div>

                  <div className="registry-section">
                    <label>Workspace</label>
                    <code className="registry-path">{m.workspacePath}</code>
                  </div>

                  <div className="registry-section">
                    <label>Owned Channels</label>
                    <div className="tag-row">
                      {m.ownedChannels.map((ch) => <span key={ch} className="pill info">{ch}</span>)}
                    </div>
                  </div>

                  <div className="registry-section">
                    <label>Tool Profile</label>
                    <div className="tag-row">
                      {m.toolProfile.map((t) => <span key={t} className="tool-tag">{t}</span>)}
                    </div>
                  </div>

                  <div className="registry-section">
                    <label>Escalation Path</label>
                    <span className="registry-escalation">→ {m.escalationPath}</span>
                  </div>

                  {m.currentTask && (
                    <div className="registry-section">
                      <label>Current Task</label>
                      <span className="registry-task">{m.currentTask.slice(0, 70)}</span>
                    </div>
                  )}

                  <div className="registry-section">
                    <label>Last Checkpoint</label>
                    <span className={m.lastCheckpoint ? '' : 'muted'}>
                      {m.lastCheckpoint ? fmtElapsed(Date.now() - new Date(m.lastCheckpoint).getTime()) : 'unknown'}
                    </span>
                    {(m.missedCheckpoints ?? 0) > 0 && (
                      <span className="pill danger" style={{ marginLeft: 6 }}>{m.missedCheckpoints} missed</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      }

      case 'Settings':
        return (
          <div className="grid two">
            <Panel title="🔄 Real-time Sync Intervals">
              <table className="gw-table" style={{ fontSize: '0.8rem', width: '100%' }}>
                <thead><tr><th>Class</th><th>Base</th><th>Max</th><th>Use</th></tr></thead>
                <tbody>
                  <tr>
                    <td><span className="pill danger">critical</span></td>
                    <td>{SYNC_INTERVALS_MS.critical.base / 1000}s</td>
                    <td>{SYNC_INTERVALS_MS.critical.max / 1000}s</td>
                    <td>Agent heartbeat, sessions_list</td>
                  </tr>
                  <tr>
                    <td><span className="pill info">normal</span></td>
                    <td>{SYNC_INTERVALS_MS.normal.base / 1000}s</td>
                    <td>{SYNC_INTERVALS_MS.normal.max / 1000}s</td>
                    <td>Task panels, channel reads, reviewer poller</td>
                  </tr>
                  <tr>
                    <td><span className="pill warning">heavy</span></td>
                    <td>{SYNC_INTERVALS_MS.heavy.base / 1000}s</td>
                    <td>{SYNC_INTERVALS_MS.heavy.max / 1000}s</td>
                    <td>Audit log, policy, docs</td>
                  </tr>
                </tbody>
              </table>
              <div className="row" style={{ marginTop: 10 }}>
                <button onClick={() => forceReviewerPoll()}>🔍 Force reviewer poll</button>
                <button onClick={() => setAuditLog(auditRecent())}>📋 Refresh audit log</button>
              </div>
              <p style={{ fontSize: '0.72rem', color: 'var(--muted)', marginTop: 8 }}>
                Stale-cache served on 429/5xx — countdown shown in topbar. Intervals adapt via RequestGateway backoff.
              </p>
            </Panel>
            <Panel title="⚙️ OpenClaw Runtime">
              <ul className="settings-list">
                <li><label>Provider</label><span className="pill ok">{stats.provider}</span></li>
                <li><label>Mode</label><span className="pill info">{stats.proxyMode ? 'proxy (secure)' : 'direct'}</span></li>
                <li><label>Last refreshed</label><span>{lastRefreshed ? fmtTime(lastRefreshed) : '—'}</span></li>
                <li><label>Next refresh</label><span className={`pill ${countdown < 5 ? 'warn' : 'info'}`}>{countdown}s</span></li>
                <li><label>Total sessions</label><span>{stats.totalSessions}</span></li>
                <li><label>Agent sessions</label><span>{stats.agentSessions}</span></li>
                <li><label>Discord sync</label><span className={`pill ${syncEnabled ? 'ok' : 'warning'}`}>{syncEnabled ? 'enabled' : 'disabled'}</span></li>
                <li><label>Supabase Realtime</label><span className={`pill ${realtimeEnabled ? 'ok' : 'warning'}`}>{realtimeEnabled ? 'enabled' : 'disabled'}</span></li>
              </ul>
              <div className="row" style={{ marginTop: '1rem' }}>
                <button onClick={() => setSyncEnabled((v) => !v)}>{syncEnabled ? 'Disable sync' : 'Enable sync'}</button>
                <button onClick={() => setRealtimeEnabled((v) => !v)}>{realtimeEnabled ? 'Disable realtime' : 'Enable realtime'}</button>
              </div>
            </Panel>

            <Panel title="📡 Channel Mapping">
              <ul className="settings-list">
                {Object.entries(DISCORD_CHANNELS).map(([label, target]) => (
                  <li key={target}>
                    <label>{label}</label>
                    <span>
                      <span className="pill ok">live</span>
                      <em className="muted"> {stats.channelMessageCounts?.[label] ?? 0} msgs</em>
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>

            <Panel title="🤖 Agent Role Boundaries">
              <ul className="settings-list">
                <li><label>build-forge</label><span>coding, commits, tests</span></li>
                <li><label>main (manager)</label><span>orchestration, dispatch, routing</span></li>
                <li><label>ops-monitor</label><span>uptime checks, alerts</span></li>
                <li><label>growth-lab</label><span>analytics, experiments</span></li>
              </ul>
            </Panel>

            <Panel title="🔔 Alert Rules Engine">
              <ul className="settings-list">
                {DEFAULT_RULES.map((r) => (
                  <li key={r.id}>
                    <label>{r.label}</label>
                    <button
                      className={enabledRules.has(r.id) ? 'rule-on' : 'rule-off'}
                      onClick={() => setEnabledRules((prev) => {
                        const next = new Set(prev)
                        next.has(r.id) ? next.delete(r.id) : next.add(r.id)
                        return next
                      })}
                    >
                      {enabledRules.has(r.id) ? '✅ ON' : '⬜ OFF'}
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>

            <Panel title="📊 Live Stats">
              <ul className="settings-list">
                <li><label>Portfolio health</label><span className={`pill ${health.score >= 75 ? 'ok' : health.score >= 50 ? 'warning' : 'danger'}`}>{health.score}/100</span></li>
                <li><label>Open blockers</label><span className={`pill ${stats.openBlockers > 0 ? 'danger' : 'ok'}`}>{stats.openBlockers}</span></li>
                <li><label>Tasks done</label><span>{stats.doneCount}</span></li>
                <li><label>Stale cache active</label><span className={`pill ${staleData ? 'warning' : 'ok'}`}>{staleData ? 'yes' : 'no'}</span></li>
                <li><label>Circuits open</label><span className={`pill ${circuitOpenCount > 0 ? 'warning' : 'ok'}`}>{circuitOpenCount}</span></li>
                <li><label>Last success</label><span>{lastSuccess ? fmtTime(lastSuccess) : '—'}</span></li>
                <li><label>Poll interval</label><span className="pill info">{countdown}s</span></li>
                <li><label>Reporting cadence</label><span>≤15 min</span></li>
                <li><label>Alert engine</label><span className="pill ok">active ({alerts.length} alerts)</span></li>
              </ul>
              <div className="row" style={{ marginTop: '1rem' }}>
                <button onClick={() => setDenseMode((v) => !v)}>{denseMode ? 'Switch to comfort' : 'Switch to dense'}</button>
              </div>
            </Panel>

            {gatewayMetrics && (
              <Panel title="📈 Gateway Observability — Live Metrics">
                <div className="metrics-grid">
                  <div className="metric-card">
                    <div className="metric-value">{gatewayMetrics.reqPerMin}</div>
                    <div className="metric-label">req / min</div>
                  </div>
                  <div className={`metric-card ${gatewayMetrics.count429 > 0 ? 'metric-warn' : ''}`}>
                    <div className="metric-value">{gatewayMetrics.count429}</div>
                    <div className="metric-label">429 total</div>
                  </div>
                  <div className={`metric-card ${gatewayMetrics.breakerOpens > 0 ? 'metric-danger' : ''}`}>
                    <div className="metric-value">{gatewayMetrics.breakerOpens}</div>
                    <div className="metric-label">breaker opens</div>
                  </div>
                  <div className={`metric-card ${gatewayMetrics.cacheHitRatio >= 70 ? 'metric-ok' : gatewayMetrics.cacheHitRatio >= 40 ? 'metric-warn' : 'metric-danger'}`}>
                    <div className="metric-value">{gatewayMetrics.cacheHitRatio}%</div>
                    <div className="metric-label">cache hit ratio</div>
                  </div>
                  <div className="metric-card">
                    <div className="metric-value">{gatewayMetrics.dedupSaved}</div>
                    <div className="metric-label">dedup saves</div>
                  </div>
                  <div className={`metric-card ${gatewayMetrics.budgetRejects > 0 ? 'metric-warn' : ''}`}>
                    <div className="metric-value">{gatewayMetrics.budgetRejects}</div>
                    <div className="metric-label">budget rejects</div>
                  </div>
                  <div className="metric-card metric-ok">
                    <div className="metric-value">{gatewayMetrics.successCount}</div>
                    <div className="metric-label">successes</div>
                  </div>
                  <div className={`metric-card ${gatewayMetrics.errorCount > 0 ? 'metric-danger' : ''}`}>
                    <div className="metric-value">{gatewayMetrics.errorCount}</div>
                    <div className="metric-label">errors</div>
                  </div>
                </div>
                {gatewayMetrics.recentEvents.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <div className="policy-cat-label">Recent structured log (last 20)</div>
                    <ul className="tight event-log">
                      {gatewayMetrics.recentEvents.map((e, i) => (
                        <li key={i} className={`event-row event-${e.kind.replace(':', '-')}`}>
                          <span className={`pill ${e.kind === '429' || e.kind.startsWith('breaker') ? 'danger' : e.kind === 'cache:stale' ? 'warning' : e.kind === 'success' || e.kind === 'cache:hit' ? 'ok' : 'info'}`}>{e.kind}</span>
                          <span className="event-key">{e.key.replace('oc:', '').split(':')[0]}</span>
                          {e.detail && <span className="event-detail">{e.detail}</span>}
                          <em className="ts">{fmtAgo(new Date(e.ts).toISOString())}</em>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Panel>
            )}

            {gatewaySnap && (
              <Panel title={`🌐 Unified Request Gateway — ${gatewaySnap.status.toUpperCase()}`} right={
                <span className={`pill ${gatewaySnap.status === 'healthy' ? 'ok' : gatewaySnap.status === 'recovering' ? 'warning' : 'danger'}`}>{gatewaySnap.status}</span>
              }>
                <ul className="settings-list">
                  <li><label>Open circuits</label><span className={`pill ${gatewaySnap.openCircuits > 0 ? 'danger' : 'ok'}`}>{gatewaySnap.openCircuits}</span></li>
                  <li><label>Stale keys</label><span className={`pill ${gatewaySnap.staleKeys > 0 ? 'warning' : 'ok'}`}>{gatewaySnap.staleKeys}</span></li>
                  <li><label>Cache hits</label><span className="pill ok">{gatewaySnap.totalHits}</span></li>
                  <li><label>Cache misses</label><span className="pill info">{gatewaySnap.totalMisses}</span></li>
                </ul>
                <div style={{ marginTop: 12 }}>
                  <table className="dep-table" style={{ fontSize: '0.72rem' }}>
                    <thead><tr><th>Endpoint</th><th>Class</th><th>Circuit</th><th>Fail↑</th><th>Pass✓</th><th>Stale</th><th>In-flight</th><th>Backoff</th><th>Last OK</th></tr></thead>
                    <tbody>
                      {gatewaySnap.keys.map((k) => (
                        <tr key={k.key}>
                          <td style={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={k.key}>{k.key.replace('oc:', '').split(':')[0]}</td>
                          <td><span className={`pill ${k.pollClass === 'critical' ? 'danger' : k.pollClass === 'heavy' ? 'warning' : 'info'}`}>{k.pollClass}</span></td>
                          <td><span className={`pill ${k.circuitState === 'CLOSED' ? 'ok' : k.circuitState === 'OPEN' ? 'danger' : 'warning'}`}>{k.circuitState}</span></td>
                          <td className={k.failStreak > 0 ? 'danger' : ''}>{k.failStreak}</td>
                          <td className={k.successStreak > 0 ? 'ok' : ''}>{k.successStreak}/3</td>
                          <td>{k.stale ? '⚠️' : '✅'}</td>
                          <td>{k.inFlight ? '⏳' : '—'}</td>
                          <td>{k.nextBackoffMs > 0 ? `${Math.round(k.nextBackoffMs / 1000)}s` : '—'}</td>
                          <td className="muted" style={{ whiteSpace: 'nowrap' }}>{k.lastSuccessAt ? fmtAgo(k.lastSuccessAt) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: 'wrap', fontSize: '0.75rem', color: 'var(--muted)' }}>
                    <span>In-flight: <strong>{gatewaySnap.inFlightCount}/8</strong></span>
                    <span>Hits: <strong className="ok">{gatewaySnap.totalHits}</strong></span>
                    <span>Misses: <strong>{gatewaySnap.totalMisses}</strong></span>
                    <span>Hit rate: <strong>{gatewaySnap.totalHits + gatewaySnap.totalMisses > 0 ? Math.round(gatewaySnap.totalHits / (gatewaySnap.totalHits + gatewaySnap.totalMisses) * 100) : 0}%</strong></span>
                  </div>
                </div>
              </Panel>
            )}

            <Panel title="🧪 Acceptance Tests — Rate-Limit Hardening" right={
              <button
                onClick={async () => { setTestRunning(true); const r = await runAllTests(); setTestResults(r); setTestRunning(false) }}
                disabled={testRunning}
              >{testRunning ? '⏳ Running…' : '▶ Run Tests'}</button>
            }>
              {!testResults && !testRunning && <p className="muted">Click Run Tests to validate rate-limit hardening (T1–T7).</p>}
              {testRunning && <p className="muted">Running acceptance tests…</p>}
              {testResults && (
                <ul className="tight test-list">
                  {testResults.map((r) => (
                    <li key={r.name} className={`test-row ${r.pass ? 'pass' : 'fail'}`}>
                      <span className={`pill ${r.pass ? 'ok' : 'danger'}`}>{r.pass ? 'PASS' : 'FAIL'}</span>
                      <span className="test-name">{r.name}</span>
                      <span className="test-ms">{r.durationMs}ms</span>
                      {!r.pass && <span className="test-detail">{r.detail}</span>}
                    </li>
                  ))}
                  <li className="test-summary">
                    {testResults.filter((r) => r.pass).length}/{testResults.length} passed
                  </li>
                </ul>
              )}
            </Panel>
          </div>
        )
    }
  }, [active, agents, alerts, blockers, activities, kpis, milestones, health, projects, syncEnabled, syncEvents,
      taskBuckets, tasks, lastRefreshed, countdown, stats, openBlockerCount, runningAgents, blockedAgents,
      detailProject, selectedTab, detailTasks, detailBlockers, detailActivities, detailMilestones, detailKpis,
      activityFilter, filteredActivities, filteredBlockers, filteredProjects,
      teamRegistry, heartbeatEntries, enabledRules,
      timelineGroups, filteredTimeline, timelineQuery, timelineKind, timelineProject,
      notifications, managerSummary,
      proofInput, reviewInput,
      rateLimited, rateLimitCooldown, lastSuccess,
      selectedAgent, agentDetail, agentDetailTab,
      dependencyGraph, policyChecks, policyFailCount,
      gatewaySnap, gatewayMetrics])

  return (
    <main className={`shell ${denseMode ? 'dense' : ''}`}>
      <aside className="nav">
        <h1>Mission Control</h1>
        <p className="caption">OpenClaw — Live</p>
        <div className="health-mini">
          <span className={`pill ${health.score >= 75 ? 'ok' : health.score >= 50 ? 'warning' : 'danger'}`}>
            Health {health.score}/100
          </span>
        </div>
        <nav>
          {sections.map((item) => (
            <button key={item} className={item === active ? 'active' : ''} onClick={() => { setActive(item); if (item !== 'Projects') setSelectedProject(null) }}>
              {item}
              {item === 'Blockers' && openBlockerCount > 0 && <span className="nav-badge">{openBlockerCount}</span>}
              {item === 'Overview' && alerts.filter((a) => a.severity === 'critical').length > 0 && <span className="nav-badge danger">{alerts.filter((a) => a.severity === 'critical').length}</span>}
              {item === 'Team Registry' && heartbeatEntries.filter((h) => h.slaState !== 'ok').length > 0 && <span className="nav-badge danger">{heartbeatEntries.filter((h) => h.slaState !== 'ok').length}</span>}
              {item === 'Notifications' && notifications.filter((n) => n.requiresEscalation).length > 0 && <span className="nav-badge danger">{notifications.filter((n) => n.requiresEscalation).length}</span>}
              {item === 'Policy' && policyFailCount > 0 && <span className="nav-badge danger">{policyFailCount}</span>}
              {item === 'Dependencies' && dependencyGraph.filter((e) => e.ageState === 'critical').length > 0 && <span className="nav-badge danger">{dependencyGraph.filter((e) => e.ageState === 'critical').length}</span>}
            </button>
          ))}
        </nav>
        <div className="nav-footer">
          <div className="refresh-indicator">
            <span className={`refresh-dot ${loading ? 'pulse' : rateLimited ? 'warn' : ''}`} />
            {rateLimited
              ? <span className="rl-sidebar">Rate limited {rateLimitCooldown > 0 && <span className="cooldown-badge sm">{rateLimitCooldown}s</span>}</span>
              : <span>{loading ? 'Refreshing…' : `Next in ${countdown}s`}</span>
            }
          </div>
          {lastSuccess && <div className="last-refreshed">Last OK: {fmtAgo(lastSuccess)}</div>}
          {!lastSuccess && lastRefreshed && <div className="last-refreshed">Updated {fmtAgo(lastRefreshed)}</div>}
          {gatewaySnap && <div className="gw-status-badge" title={`Circuit: ${gatewaySnap.openCircuits} open · In-flight: ${gatewaySnap.inFlightCount}/8`}>GW: <span className={gatewaySnap.status === 'healthy' ? 'ok' : gatewaySnap.status === 'recovering' ? 'warn' : 'danger'}>{gatewaySnap.status}</span></div>}
        </div>
      </aside>

      <section className="content">
        <header className="topbar">
          <h2>{detailProject && active === 'Projects' ? detailProject.name : active}</h2>
          <div className="toolbar">
            <input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search… (/)" />
            <button onClick={() => setDenseMode((v) => !v)}>{denseMode ? 'Comfort' : 'Dense'}</button>
            <span className="chip"><span className={`dot ${loading ? 'pulse' : 'ok'}`} />{dataSource.name}</span>
            <span className="chip">{tasks.length} tasks</span>
            <span className={`chip ${openBlockerCount > 0 ? 'warn' : ''}`}>{openBlockerCount} blockers</span>
            <span className={`chip ${alerts.filter((a) => a.severity === 'critical').length > 0 ? 'warn' : ''}`}>{alerts.length} alerts</span>
          </div>
        </header>
        {loading && (
          <div className="skeleton-wrap" aria-live="polite" aria-busy="true">
            <div className="skeleton-grid">
              <div className="skeleton" /><div className="skeleton" /><div className="skeleton" />
            </div>
          </div>
        )}
        {isLiveOnlyMode() && (
          <div className="banner live-only">
            🔴 Live-only mode — seed/static data disabled. All data from OpenClaw runtime.
          </div>
        )}
        {verdictNotice && (
          <div className={`banner ${verdictNotice.startsWith('✅') ? 'ok-banner' : 'warn-banner'}`}>
            {verdictNotice}
          </div>
        )}
        {rateLimited && (
          <div className="banner rate-limit">
            <span>⏳ Rate limited (429) — backing off{rateLimitCooldown > 0 ? `, retry in` : ', retrying…'}</span>
            {rateLimitCooldown > 0 && <span className="cooldown-badge">{rateLimitCooldown}s</span>}
            <span className="rl-sub">
              {staleData ? 'Serving cached data — ' : 'Previous data shown — '}
              auto-recovers · adaptive backoff active
            </span>
          </div>
        )}
        {!rateLimited && staleData && (
          <div className="banner stale">
            <span>📦 Stale cache — live data temporarily unavailable. Auto-refreshing.</span>
            {gatewaySnap && gatewaySnap.affectedEndpoints.length > 0 && (
              <span className="circuit-badge">
                🔌 {gatewaySnap.affectedEndpoints.length} endpoint{gatewaySnap.affectedEndpoints.length > 1 ? 's' : ''} affected: {gatewaySnap.affectedEndpoints.map((e) => e.replace('oc:', '').split(':')[0]).join(', ')}
              </span>
            )}
          </div>
        )}
        {!rateLimited && !staleData && circuitOpenCount > 0 && gatewaySnap && (
          <div className="banner degraded">
            <span>⚡ Degraded — {circuitOpenCount} endpoint{circuitOpenCount > 1 ? 's' : ''} circuit-OPEN: <em>{gatewaySnap.affectedEndpoints.map((e) => e.replace('oc:', '').split(':')[0]).join(', ')}</em></span>
            <span className="rl-sub">Core status lane alive. Non-core serving stale cache. Gradual recovery: {3} successes needed to reopen.</span>
          </div>
        )}
        {!rateLimited && error && <p className="banner error">⚠️ {error}</p>}
        {!loading && body}
      </section>
    </main>
  )
}
