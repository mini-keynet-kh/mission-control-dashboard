import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { seedSyncEvents } from './data'
import { dataSource } from './data-access/client'
import type { Activity, AlertItem, AgentStatus, Blocker, DiscordSyncEvent, KPI, Project, Task, TaskStatus } from './models'

const sections = ['Overview', 'Projects', 'Agents', 'Tasks', 'KPIs', 'Blockers', 'Activity Log', 'Settings'] as const
type Section = (typeof sections)[number]

const STATUS_ORDER: TaskStatus[] = ['Todo', 'In Progress', 'Review', 'Done']

const fmtAgo = (iso: string) => {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
  if (diffMin < 1) return 'now'
  if (diffMin < 60) return `${diffMin}m ago`
  const h = Math.floor(diffMin / 60)
  const m = diffMin % 60
  return `${h}h ${m}m ago`
}

const slaState = (task: Task) => {
  const ageMin = (Date.now() - new Date(task.createdAt).getTime()) / 60000
  if (task.status === 'Done') return { label: 'closed', tone: 'ok' as const }
  if (ageMin > task.slaMinutes) return { label: `breached by ${Math.round(ageMin - task.slaMinutes)}m`, tone: 'danger' as const }
  const rem = Math.max(0, Math.round(task.slaMinutes - ageMin))
  return { label: `${rem}m left`, tone: rem <= 20 ? ('warn' as const) : ('ok' as const) }
}

function Panel({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>{title}</h3>
        {right}
      </div>
      {children}
    </section>
  )
}

export default function App() {
  const [active, setActive] = useState<Section>('Overview')
  const [query, setQuery] = useState('')
  const [denseMode, setDenseMode] = useState(false)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [agents, setAgents] = useState<AgentStatus[]>([])
  const [blockers, setBlockers] = useState<Blocker[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [kpis, setKpis] = useState<KPI[]>([])
  const [syncEvents, setSyncEvents] = useState<DiscordSyncEvent[]>(seedSyncEvents)
  const [syncEnabled, setSyncEnabled] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true

    const load = async () => {
      try {
        if (mounted) setLoading(true)
        const data = await dataSource.listDashboardData()
        if (!mounted) return
        setProjects(data.projects)
        setTasks(data.tasks)
        setAgents(data.agents)
        setBlockers(data.blockers)
        setActivities(data.activities)
        setKpis(data.kpis)
        setError(null)
      } catch (e: any) {
        if (mounted) setError(e?.message ?? 'Failed to load provider data')
      } finally {
        if (mounted) setLoading(false)
      }
    }

    load()
    const id = window.setInterval(load, 30000)
    return () => {
      mounted = false
      window.clearInterval(id)
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const alerts = useMemo<AlertItem[]>(() => {
    const list: AlertItem[] = []
    tasks.forEach((t) => {
      const s = slaState(t)
      if (s.tone === 'danger') {
        list.push({
          id: `sla-${t.id}`,
          source: 'SLA',
          severity: 'critical',
          message: `${t.title} ${s.label}`,
          createdAt: new Date().toISOString()
        })
      } else if (s.tone === 'warn') {
        list.push({
          id: `sla-w-${t.id}`,
          source: 'SLA',
          severity: 'warning',
          message: `${t.title} nearing SLA (${s.label})`,
          createdAt: new Date().toISOString()
        })
      }
    })

    blockers.filter((b) => !b.resolved).forEach((b) => {
      list.push({
        id: `blk-${b.id}`,
        source: 'BLOCKER',
        severity: b.severity === 'Critical' ? 'critical' : 'warning',
        message: `${b.severity} blocker: ${b.title}`,
        createdAt: b.openedAt
      })
    })

    agents.filter((a) => a.state === 'Offline' || a.state === 'Blocked').forEach((a) => {
      list.push({
        id: `agent-${a.id}`,
        source: 'AGENT',
        severity: a.state === 'Offline' ? 'critical' : 'warning',
        message: `${a.name} is ${a.state.toLowerCase()}`,
        createdAt: a.heartbeatAt
      })
    })

    if (!syncEnabled) {
      list.push({
        id: 'sync-off',
        source: 'SYNC',
        severity: 'warning',
        message: 'Discord sync disabled. Alerts are local only.',
        createdAt: new Date().toISOString()
      })
    }

    return list.slice(0, 8)
  }, [agents, blockers, syncEnabled, tasks])

  const deferredQuery = useDeferredValue(query)
  const q = deferredQuery.trim().toLowerCase()
  const filteredProjects = useMemo(
    () => (!q ? projects : projects.filter((p) => `${p.name} ${p.owner} ${p.status}`.toLowerCase().includes(q))),
    [projects, q]
  )
  const filteredTasks = useMemo(
    () =>
      !q
        ? tasks
        : tasks.filter((t) => `${t.title} ${t.assignee} ${t.status} ${t.priority}`.toLowerCase().includes(q)),
    [tasks, q]
  )
  const filteredBlockers = useMemo(
    () => (!q ? blockers : blockers.filter((b) => `${b.title} ${b.owner} ${b.severity}`.toLowerCase().includes(q))),
    [blockers, q]
  )
  const filteredActivities = useMemo(
    () => (!q ? activities : activities.filter((a) => `${a.actor} ${a.action} ${a.context}`.toLowerCase().includes(q))),
    [activities, q]
  )

  const taskBuckets = useMemo(() => {
    const map: Record<TaskStatus, Task[]> = { Todo: [], 'In Progress': [], Review: [], Done: [] }
    filteredTasks.forEach((t) => map[t.status].push(t))
    return map
  }, [filteredTasks])

  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? id

  const moveTask = async (taskId: string, next: TaskStatus) => {
    const changed = tasks.find((t) => t.id === taskId)
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, status: next, updatedAt: new Date().toISOString() } : t))
    )

    if (!changed) return

    setActivities((prev) => [
      {
        id: `ac-${Date.now()}`,
        actor: 'Task Board',
        action: 'Moved',
        context: `${changed.title} -> ${next}`,
        at: new Date().toISOString(),
        level: 'info'
      },
      ...prev
    ].slice(0, 40))

    try {
      await dataSource.updateTaskStatus(taskId, next)
      await dataSource.appendActivity({
        actor: 'Task Board',
        action: 'Moved',
        context: `${changed.title} -> ${next}`,
        level: 'info'
      })
    } catch (e: any) {
      setError(e?.message ?? 'Failed to update task status')
    }

    if (syncEnabled) {
      setSyncEvents((prev) => [
        {
          id: `sx-${Date.now()}`,
          channel: '#coder',
          kind: 'task_update',
          payload: `${changed.title} moved to ${next}`,
          syncedAt: new Date().toISOString()
        },
        ...prev
      ].slice(0, 30))
    }
  }

  const resolveBlocker = async (id: string) => {
    const target = blockers.find((b) => b.id === id)
    setBlockers((prev) => prev.map((b) => (b.id === id ? { ...b, resolved: true } : b)))
    if (target) {
      setActivities((prev) => [
        {
          id: `ac-${Date.now()}`,
          actor: 'Alert Engine',
          action: 'Resolved',
          context: `Blocker closed: ${target.title}`,
          at: new Date().toISOString(),
          level: 'info'
        },
        ...prev
      ].slice(0, 40))
      try {
        await dataSource.resolveBlocker(id)
        await dataSource.appendActivity({
          actor: 'Alert Engine',
          action: 'Resolved',
          context: `Blocker closed: ${target.title}`,
          level: 'info'
        })
      } catch (e: any) {
        setError(e?.message ?? 'Failed to resolve blocker')
      }
    }
  }

  const refreshKpis = () => {
    setKpis((prev) =>
      prev.map((k) =>
        k.id === 'k2'
          ? { ...k, value: blockers.filter((b) => !b.resolved).length }
          : k.id === 'k3'
            ? { ...k, value: Math.round(agents.reduce((a, b) => a + b.successRatePct, 0) / agents.length) }
            : k
      )
    )
  }

  const body = useMemo(() => {
    switch (active) {
      case 'Overview':
        return (
          <div className="grid two">
            <Panel title="Live KPIs" right={<button onClick={refreshKpis}>Refresh</button>}>
              <div className="kpi-list">
                {kpis.map((k) => {
                  const target = k.target ?? k.value
                  const ratio = Math.min(100, Math.round((k.value / target) * 100))
                  return (
                    <div key={k.id} className="kpi-row">
                      <div>
                        <strong>{k.label}</strong>
                        <span>
                          {k.value}
                          {k.unit ?? ''}
                        </span>
                      </div>
                      <div className="bar"><i style={{ width: `${ratio}%` }} /></div>
                    </div>
                  )
                })}
              </div>
            </Panel>

            <Panel title="Alert Engine">
              <ul className="tight">
                {alerts.map((a) => (
                  <li key={a.id}>
                    <span className={`pill ${a.severity}`}>{a.source}</span> {a.message}
                  </li>
                ))}
              </ul>
            </Panel>

            <Panel title="Project Health">
              <ul>
                {filteredProjects.map((p) => (
                  <li key={p.id}>
                    {p.name} — <strong>{p.status}</strong> ({p.progressPct}% complete)
                  </li>
                ))}
              </ul>
            </Panel>

            <Panel title="Discord Sync Layer" right={<span className={`pill ${syncEnabled ? 'ok' : 'warning'}`}>{syncEnabled ? 'ON' : 'OFF'}</span>}>
              <div className="row">
                <button onClick={() => setSyncEnabled((v) => !v)}>{syncEnabled ? 'Disable' : 'Enable'} sync</button>
              </div>
              <ul className="tight">
                {syncEvents.slice(0, 5).map((e) => (
                  <li key={e.id}>
                    {e.channel} · {e.kind} · {e.payload} <em>({fmtAgo(e.syncedAt)})</em>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>
        )

      case 'Projects':
        return (
          <Panel title="Projects Module">
            <table>
              <thead>
                <tr><th>Name</th><th>Owner</th><th>Status</th><th>Progress</th><th>Target</th></tr>
              </thead>
              <tbody>
                {filteredProjects.map((p) => (
                  <tr key={p.id}><td>{p.name}</td><td>{p.owner}</td><td>{p.status}</td><td>{p.progressPct}%</td><td>{p.targetDate}</td></tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )

      case 'Agents':
        return (
          <Panel title="Agent Module">
            <table>
              <thead><tr><th>Agent</th><th>State</th><th>Queue</th><th>Success</th><th>Heartbeat</th></tr></thead>
              <tbody>
                {agents.map((a) => (
                  <tr key={a.id}><td>{a.name}</td><td>{a.state}</td><td>{a.queueDepth}</td><td>{a.successRatePct}%</td><td>{fmtAgo(a.heartbeatAt)}</td></tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )

      case 'Tasks':
        return (
          <div className="board">
            {STATUS_ORDER.map((s) => (
              <section key={s} className="column">
                <h4>{s}</h4>
                {taskBuckets[s].map((t) => {
                  const sla = slaState(t)
                  return (
                    <article key={t.id} className="card">
                      <strong>{t.title}</strong>
                      <small>{projectName(t.projectId)}</small>
                      <small>Owner: {t.assignee} · {t.priority}</small>
                      <small className={`sla ${sla.tone}`}>SLA: {sla.label}</small>
                      <div className="row">
                        {STATUS_ORDER.filter((nx) => nx !== t.status).map((nx) => (
                          <button key={nx} onClick={() => moveTask(t.id, nx)}>{nx}</button>
                        ))}
                      </div>
                    </article>
                  )
                })}
              </section>
            ))}
          </div>
        )

      case 'KPIs':
        return (
          <Panel title="KPI Visualization">
            <div className="kpi-list">
              {kpis.map((k) => (
                <div key={k.id} className="kpi-row">
                  <div>
                    <strong>{k.label}</strong>
                    <span>
                      {k.value}
                      {k.unit ?? ''} ({k.trend})
                    </span>
                  </div>
                  <div className="bar"><i style={{ width: `${Math.min(100, Math.round((k.value / (k.target ?? k.value)) * 100))}%` }} /></div>
                </div>
              ))}
            </div>
          </Panel>
        )

      case 'Blockers':
        return (
          <Panel title="Blocker Module">
            <ul className="tight">
              {filteredBlockers.map((b) => (
                <li key={b.id}>
                  <span className={`pill ${b.severity === 'Critical' ? 'critical' : 'warning'}`}>{b.severity}</span>{' '}
                  {b.title} · owner {b.owner} · {b.resolved ? 'resolved' : 'open'}
                  {!b.resolved && <button onClick={() => resolveBlocker(b.id)}>Resolve</button>}
                </li>
              ))}
            </ul>
          </Panel>
        )

      case 'Activity Log':
        return (
          <Panel title="Activity Module">
            <ul className="tight">
              {filteredActivities.map((a) => (
                <li key={a.id}>
                  <span className={`pill ${a.level === 'error' ? 'critical' : a.level === 'warn' ? 'warning' : 'ok'}`}>{a.level.toUpperCase()}</span>{' '}
                  {a.actor} {a.action} — {a.context} <em>({fmtAgo(a.at)})</em>
                </li>
              ))}
            </ul>
          </Panel>
        )

      case 'Settings':
        return (
          <Panel title="Operational Settings">
            <ul className="tight">
              <li>Notification routing: Discord channels #coder and #resort-tracker</li>
              <li>Alert cadence: Immediate critical, 15m warning digest</li>
              <li>KPI refresh mode: manual + event-driven recompute</li>
              <li>Theme: Nebula Dark (operational polish baseline)</li>
            </ul>
          </Panel>
        )
    }
  }, [active, agents, alerts, blockers, activities, kpis, projects, syncEnabled, syncEvents, taskBuckets, tasks])

  return (
    <main className={`shell ${denseMode ? 'dense' : ''}`}>
      <aside className="nav">
        <h1>Mission Control</h1>
        <p className="caption">Phase B/C — functional + ops</p>
        <nav>
          {sections.map((item) => (
            <button key={item} className={item === active ? 'active' : ''} onClick={() => setActive(item)}>
              {item}
            </button>
          ))}
        </nav>
      </aside>
      <section className="content">
        <header className="topbar">
          <h2>{active}</h2>
          <div className="toolbar">
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Quick search projects/tasks/alerts... (press /)"
            />
            <button onClick={() => setDenseMode((v) => !v)}>{denseMode ? 'Comfort mode' : 'Dense mode'}</button>
            <span className="chip">provider: {dataSource.name}</span>
            <span className="chip">{tasks.length} tasks</span>
            <span className="chip">{alerts.length} alerts</span>
            <span className="chip">{blockers.filter((b) => !b.resolved).length} open blockers</span>
          </div>
        </header>
        {loading && (
          <div className="skeleton-wrap" aria-live="polite" aria-busy="true">
            <p className="banner info">Loading live data…</p>
            <div className="skeleton-grid">
              <div className="skeleton" />
              <div className="skeleton" />
              <div className="skeleton" />
            </div>
          </div>
        )}
        {error && <p className="banner error">{error}</p>}
        {body}
      </section>
    </main>
  )
}
