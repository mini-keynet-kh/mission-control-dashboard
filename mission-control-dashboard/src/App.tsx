import { useMemo, useState } from 'react'
import { activities, agents, blockers, kpis, projects, tasks } from './data'

const sections = [
  'Overview',
  'Projects',
  'Agents',
  'Tasks',
  'KPIs',
  'Blockers',
  'Activity Log',
  'Settings'
] as const

type Section = (typeof sections)[number]

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

export default function App() {
  const [active, setActive] = useState<Section>('Overview')

  const body = useMemo(() => {
    switch (active) {
      case 'Overview':
        return (
          <div className="grid two">
            <Panel title="Live KPIs">
              <ul>{kpis.map((k) => <li key={k.id}>{k.label}: <strong>{k.value}</strong> ({k.trend})</li>)}</ul>
            </Panel>
            <Panel title="Hot Projects">
              <ul>{projects.map((p) => <li key={p.id}>{p.name} — {p.status} ({p.progressPct}%)</li>)}</ul>
            </Panel>
          </div>
        )
      case 'Projects':
        return <Panel title="Projects"><ul>{projects.map((p) => <li key={p.id}>{p.name} · owner: {p.owner} · {p.status}</li>)}</ul></Panel>
      case 'Agents':
        return <Panel title="Agent Fleet"><ul>{agents.map((a) => <li key={a.id}>{a.name} · {a.state} · queue {a.queueDepth} · success {a.successRatePct}%</li>)}</ul></Panel>
      case 'Tasks':
        return <Panel title="Tasks"><ul>{tasks.map((t) => <li key={t.id}>{t.title} · {t.status} · due {t.dueAt}</li>)}</ul></Panel>
      case 'KPIs':
        return <Panel title="KPIs"><ul>{kpis.map((k) => <li key={k.id}>{k.label}: {k.value} ({k.trend})</li>)}</ul></Panel>
      case 'Blockers':
        return <Panel title="Blockers"><ul>{blockers.map((b) => <li key={b.id}>{b.title} · {b.severity} · owner {b.owner}</li>)}</ul></Panel>
      case 'Activity Log':
        return <Panel title="Activity Log"><ul>{activities.map((a) => <li key={a.id}>{a.at} · {a.actor} {a.action} — {a.context}</li>)}</ul></Panel>
      case 'Settings':
        return (
          <Panel title="Settings">
            <p>Stub settings for Phase A MVP:</p>
            <ul>
              <li>Theme: Nebula Dark</li>
              <li>Auto-refresh: every 30s</li>
              <li>Notification sink: local only</li>
            </ul>
          </Panel>
        )
    }
  }, [active])

  return (
    <main className="shell">
      <aside className="nav">
        <h1>Mission Control</h1>
        <p className="caption">Phase A MVP</p>
        <nav>
          {sections.map((item) => (
            <button key={item} className={item === active ? 'active' : ''} onClick={() => setActive(item)}>
              {item}
            </button>
          ))}
        </nav>
      </aside>
      <section className="content">
        <header>
          <h2>{active}</h2>
        </header>
        {body}
      </section>
    </main>
  )
}
