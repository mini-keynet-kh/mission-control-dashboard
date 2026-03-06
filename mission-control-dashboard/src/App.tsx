'use client'

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { dataSource, liveStats, DISCORD_CHANNELS } from './data-access/client'
import { runRules, DEFAULT_RULES } from './lib/rules-engine'
import { buildTeamRegistry } from './lib/team-registry'
import { buildHeartbeatMonitor, fmtElapsed } from './lib/heartbeat-monitor'
import { MISSION } from './lib/mission'
import { activitiesToTimeline, groupByDate, filterTimeline, KIND_ICONS, KIND_COLORS } from './lib/timeline'
import { deriveNotifications, buildManagerSummary } from './lib/notifications'
import { createPollingState, nextPollInterval, POLL_NORMAL_MS, circuitSnapshot } from './lib/fetch-hardening'
import { runAllTests } from './lib/acceptance-tests'
import type { TestResult } from './lib/acceptance-tests'
import type { Activity, AlertItem, AgentStatus, Blocker, DiscordSyncEvent, KPI, Milestone, PortfolioHealth, Project, ProofArtifact, ReviewRecord, Task, TaskStatus, TeamMember, TimelineEntry } from './models'
import { TASK_TRANSITIONS, TASK_STATUS_ORDER } from './models'

const sections = ['Overview', 'Projects', 'Agents', 'Tasks', 'KPIs', 'Blockers', 'Activity Log', 'Timeline', 'Team Registry', 'Notifications', 'Settings'] as const
type Section = (typeof sections)[number]

const REFRESH_INTERVAL = 30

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
      // Use adaptive interval from pollingState; fallback to normal on first run
      const delay = pollingState.current.currentIntervalMs ?? POLL_NORMAL_MS
      timerId = setTimeout(async () => {
        if (!mounted) return
        await load()
        schedule()
      }, delay)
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

  const allTimelineEntries = useMemo(() => activitiesToTimeline(activities), [activities])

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
    // P4: Review gate — require reviewer PASS before Approved
    if (next === 'Approved' && !changed.reviewRecord) {
      setError(`Reviewer PASS required before Approved. Use the review action on the task card.`)
      return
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
    try { await dataSource.updateTaskStatus(taskId, next) } catch (e: any) { setError(e?.message ?? 'Failed to update task') }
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

      case 'Agents':
        return (
          <Panel title="🤖 Agents — Live OpenClaw" right={
            <div className="row">
              <span className="pill ok">{runningAgents} running</span>
              <span className="pill danger">{blockedAgents} blocked</span>
              <span className="pill info">{agents.length} total</span>
            </div>
          }>
            <div className="agent-grid">
              {agents.map((a) => (
                <div key={a.id} className={`agent-card ${a.state.toLowerCase()}`}>
                  <div className="row">
                    <div className="agent-name">{a.name}</div>
                    <span className={`pill ${a.state === 'Running' ? 'ok' : a.state === 'Blocked' ? 'danger' : 'warning'}`}>{a.state}</span>
                  </div>
                  {a.currentTask && <div className="agent-current-task">↳ {a.currentTask.slice(0, 55)}</div>}
                  <div className="agent-meta">
                    <span>Queue: {a.queueDepth}</span>
                    <span>SLA: <span className={a.slaState === 'on-time' ? 'ok' : 'danger'}>{a.slaState ?? 'unknown'}</span></span>
                  </div>
                  <div className="bar"><i style={{ width: `${a.successRatePct}%` }} /></div>
                  <div className="agent-meta">
                    <span>Success: {a.successRatePct}%</span>
                    <span className="muted">♥ {fmtAgo(a.heartbeatAt)}</span>
                  </div>
                  {a.channelOwnership && a.channelOwnership.length > 0 && (
                    <div className="channel-tags">
                      {a.channelOwnership.map((ch) => <span key={ch} className="pill info">{ch}</span>)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Panel>
        )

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
            <Panel title="⚙️ OpenClaw Runtime">
              <ul className="settings-list">
                <li><label>Provider</label><span className="pill ok">{stats.provider}</span></li>
                <li><label>Mode</label><span className="pill info">{stats.proxyMode ? 'proxy (secure)' : 'direct'}</span></li>
                <li><label>Last refreshed</label><span>{lastRefreshed ? fmtTime(lastRefreshed) : '—'}</span></li>
                <li><label>Next refresh</label><span className={`pill ${countdown < 5 ? 'warn' : 'info'}`}>{countdown}s</span></li>
                <li><label>Total sessions</label><span>{stats.totalSessions}</span></li>
                <li><label>Agent sessions</label><span>{stats.agentSessions}</span></li>
                <li><label>Discord sync</label><span className={`pill ${syncEnabled ? 'ok' : 'warning'}`}>{syncEnabled ? 'enabled' : 'disabled'}</span></li>
              </ul>
              <div className="row" style={{ marginTop: '1rem' }}>
                <button onClick={() => setSyncEnabled((v) => !v)}>{syncEnabled ? 'Disable sync' : 'Enable sync'}</button>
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
      rateLimited, rateLimitCooldown, lastSuccess])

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
            📦 Stale cache served — live data temporarily unavailable. Auto-refreshing.
            {circuitOpenCount > 0 && <span className="circuit-badge">🔌 {circuitOpenCount} endpoint{circuitOpenCount > 1 ? 's' : ''} paused (circuit open)</span>}
          </div>
        )}
        {!rateLimited && !staleData && circuitOpenCount > 0 && (
          <div className="banner degraded">
            ⚡ Degraded mode — {circuitOpenCount} non-critical endpoint{circuitOpenCount > 1 ? 's' : ''} circuit-paused. Core data live. Auto-reopens on recovery.
          </div>
        )}
        {!rateLimited && error && <p className="banner error">⚠️ {error}</p>}
        {!loading && body}
      </section>
    </main>
  )
}
