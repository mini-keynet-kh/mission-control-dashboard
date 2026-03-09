'use client'

import { useState, useEffect } from 'react'

interface Session {
  key: string
  kind: string
  channel: string
  displayName: string
  updatedAt: number
  model: string
  totalTokens: number
}

export function SessionsTable() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const fetchSessions = async () => {
      try {
        const res = await fetch('/api/gateway/sessions')
        const data = await res.json()
        setSessions(data.sessions || [])
        setError(data.error || '')
      } catch {
        setError('Failed to fetch sessions')
      } finally {
        setLoading(false)
      }
    }
    fetchSessions()
    // Auto-refresh disabled — manual refresh only
  }, [])

  if (loading) return <div className="card skeleton" style={{ minHeight: 200 }} />

  const parseAgent = (key: string) => key.split(':')[1] || key
  const timeAgo = (ts: number) => {
    const diff = Date.now() - ts
    if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`
    return `${Math.floor(diff / 3600000)}h ago`
  }

  return (
    <div className="card" style={{ padding: 20, border: '1px solid var(--border, #333)', borderRadius: 8, background: 'var(--panel, #111)' }}>
      <h3 style={{ margin: '0 0 12px 0', fontSize: '0.9rem', color: 'var(--muted, #888)' }}>Active Sessions ({sessions.length})</h3>
      {error && <div style={{ fontSize: '0.75rem', color: '#ef4444', marginBottom: 8 }}>⚠️ {error}</div>}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border, #333)', color: 'var(--muted, #888)' }}>
              <th style={{ textAlign: 'left', padding: '8px 4px' }}>Agent</th>
              <th style={{ textAlign: 'left', padding: '8px 4px' }}>Channel</th>
              <th style={{ textAlign: 'left', padding: '8px 4px' }}>Model</th>
              <th style={{ textAlign: 'right', padding: '8px 4px' }}>Tokens</th>
              <th style={{ textAlign: 'right', padding: '8px 4px' }}>Last Active</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s, i) => (
              <tr key={i} style={{ borderBottom: '1px solid var(--border, #222)' }}>
                <td style={{ padding: '6px 4px', fontWeight: 600 }}>{parseAgent(s.key)}</td>
                <td style={{ padding: '6px 4px' }}>
                  <span style={{ padding: '2px 6px', borderRadius: 4, background: 'var(--bg, #0a0a0a)', fontSize: '0.7rem' }}>
                    {s.channel || s.kind}
                  </span>
                </td>
                <td style={{ padding: '6px 4px', fontFamily: 'monospace', fontSize: '0.7rem' }}>{s.model}</td>
                <td style={{ padding: '6px 4px', textAlign: 'right', fontFamily: 'monospace' }}>{(s.totalTokens || 0).toLocaleString()}</td>
                <td style={{ padding: '6px 4px', textAlign: 'right', color: 'var(--muted, #888)' }}>{timeAgo(s.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
