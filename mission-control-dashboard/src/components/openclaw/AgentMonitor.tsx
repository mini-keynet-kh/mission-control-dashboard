'use client'

import { useState, useEffect } from 'react'

interface Metrics {
  totalMessages: number
  activeAgents: number
  models: Record<string, number>
  error?: string
}

export function AgentMonitor() {
  const [metrics, setMetrics] = useState<Metrics | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const fetchMetrics = async () => {
      try {
        const res = await fetch('/api/gateway/metrics')
        setMetrics(await res.json())
      } catch {
        setMetrics({ totalMessages: 0, activeAgents: 0, models: {}, error: 'Fetch failed' })
      } finally {
        setLoading(false)
      }
    }
    fetchMetrics()
    // Auto-refresh disabled — manual refresh only
  }, [])

  if (loading) return <div className="card skeleton" style={{ minHeight: 150 }} />

  const modelEntries = Object.entries(metrics?.models || {}).sort((a, b) => b[1] - a[1])

  return (
    <div className="card" style={{ padding: 20, border: '1px solid var(--border, #333)', borderRadius: 8, background: 'var(--panel, #111)' }}>
      <h3 style={{ margin: '0 0 12px 0', fontSize: '0.9rem', color: 'var(--muted, #888)' }}>Agent Monitor</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12, marginBottom: 16 }}>
        <div style={{ padding: 12, background: 'var(--bg, #0a0a0a)', borderRadius: 6, textAlign: 'center' }}>
          <div style={{ fontSize: '1.8rem', fontWeight: 700, color: '#3b82f6' }}>{metrics?.activeAgents || 0}</div>
          <div style={{ fontSize: '0.7rem', color: 'var(--muted, #888)' }}>Active Agents</div>
        </div>
        <div style={{ padding: 12, background: 'var(--bg, #0a0a0a)', borderRadius: 6, textAlign: 'center' }}>
          <div style={{ fontSize: '1.8rem', fontWeight: 700, color: '#8b5cf6' }}>{(metrics?.totalMessages || 0).toLocaleString()}</div>
          <div style={{ fontSize: '0.7rem', color: 'var(--muted, #888)' }}>Total Tokens</div>
        </div>
      </div>
      <h4 style={{ margin: '0 0 8px 0', fontSize: '0.8rem', color: 'var(--muted, #888)' }}>Models in Use</h4>
      {modelEntries.map(([model, count]) => (
        <div key={model} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: '0.8rem' }}>
          <span style={{ fontFamily: 'monospace' }}>{model}</span>
          <span style={{ color: 'var(--muted, #888)' }}>{count} session{count > 1 ? 's' : ''}</span>
        </div>
      ))}
      {metrics?.error && <div style={{ marginTop: 8, fontSize: '0.75rem', color: '#ef4444' }}>⚠️ {metrics.error}</div>}
    </div>
  )
}
