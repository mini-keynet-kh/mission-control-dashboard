'use client'

import { SystemHealthCard } from '@/components/openclaw/SystemHealthCard'
import { SessionsTable } from '@/components/openclaw/SessionsTable'
import { AgentMonitor } from '@/components/openclaw/AgentMonitor'

export default function OpenClawDashboard() {
  return (
    <div style={{
      minHeight: '100vh',
      background: 'var(--bg, #0a0a0a)',
      color: 'var(--text, #e0e0e0)',
      padding: 24,
    }}>
      <header style={{ marginBottom: 24, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.5rem' }}>🔌 OpenClaw Gateway</h1>
          <p style={{ margin: '4px 0 0', color: 'var(--muted, #888)', fontSize: '0.85rem' }}>
            Live dashboard — refresh manually or via Realtime events
          </p>
        </div>
        <a
          href="/"
          style={{
            padding: '8px 16px',
            background: 'var(--panel, #111)',
            border: '1px solid var(--border, #333)',
            borderRadius: 6,
            color: 'var(--text, #e0e0e0)',
            textDecoration: 'none',
            fontSize: '0.85rem',
          }}
        >
          ← Back to Mission Control
        </a>
      </header>

      {/* Row 1: Health + Sessions */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
        gap: 16,
        marginBottom: 16,
      }}>
        <SystemHealthCard />
        <AgentMonitor />
      </div>

      {/* Row 2: Sessions Table (full width) */}
      <SessionsTable />
    </div>
  )
}
