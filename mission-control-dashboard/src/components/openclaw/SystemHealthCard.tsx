'use client'

import { useState, useEffect } from 'react'

interface GatewayStatus {
  status: string
  activeSessions: number
  totalAgents: number
  error?: string
}

export function SystemHealthCard() {
  const [data, setData] = useState<GatewayStatus | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const fetchStatus = async () => {
      try {
        const res = await fetch('/api/gateway/status')
        setData(await res.json())
      } catch {
        setData({ status: 'down', activeSessions: 0, totalAgents: 0, error: 'Fetch failed' })
      } finally {
        setLoading(false)
      }
    }
    fetchStatus()
    // Auto-refresh disabled — manual refresh only
  }, [])

  if (loading) return <div className="card skeleton" style={{ minHeight: 120 }} />

  const statusColor = data?.status === 'healthy' ? '#22c55e' : data?.status === 'degraded' ? '#f59e0b' : '#ef4444'

  return (
    <div className="card" style={{ padding: 20, border: '1px solid var(--border, #333)', borderRadius: 8, background: 'var(--panel, #111)' }}>
      <h3 style={{ margin: '0 0 12px 0', fontSize: '0.9rem', color: 'var(--muted, #888)' }}>System Health</h3>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <span style={{ width: 12, height: 12, borderRadius: '50%', background: statusColor, display: 'inline-block' }} />
        <span style={{ fontSize: '1.2rem', fontWeight: 600, textTransform: 'capitalize' }}>{data?.status || 'Unknown'}</span>
      </div>
      <div style={{ display: 'flex', gap: 24 }}>
        <div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{data?.activeSessions || 0}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--muted, #888)' }}>Active Sessions</div>
        </div>
        <div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{data?.totalAgents || 0}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--muted, #888)' }}>Agents</div>
        </div>
      </div>
      {data?.error && <div style={{ marginTop: 8, fontSize: '0.75rem', color: '#ef4444' }}>⚠️ {data.error}</div>}
    </div>
  )
}
