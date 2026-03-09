'use client'

import { useState, useEffect, useCallback } from 'react'

interface GatewayConfig {
  gatewayUrl: string
  gatewayToken: string
  updatedAt?: string
  source?: string
}

export function GatewaySettingsPanel() {
  const [config, setConfig] = useState<GatewayConfig>({
    gatewayUrl: 'http://127.0.0.1:18789',
    gatewayToken: '',
  })
  const [editUrl, setEditUrl] = useState('')
  const [editToken, setEditToken] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [saveMsg, setSaveMsg] = useState('')
  const [editing, setEditing] = useState(false)

  // Load config
  useEffect(() => {
    fetch('/api/gateway/config')
      .then(r => r.json())
      .then(data => {
        setConfig(data)
        setEditUrl(data.gatewayUrl || '')
        setEditToken('') // Don't pre-fill masked token
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const handleSave = useCallback(async () => {
    setSaving(true)
    setSaveMsg('')
    setTestResult(null)
    try {
      const body: any = { gatewayUrl: editUrl }
      if (editToken) body.gatewayToken = editToken
      else if (config.gatewayToken) {
        // Keep existing token if not changed
        // Send empty to signal "no change" — server should preserve
      }
      
      const res = await fetch('/api/gateway/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setSaveMsg('✅ Saved')
      setConfig(prev => ({ ...prev, gatewayUrl: editUrl, updatedAt: data.updatedAt }))
      setEditing(false)
      setTimeout(() => setSaveMsg(''), 3000)
    } catch (e: any) {
      setSaveMsg(`❌ ${e.message}`)
    } finally {
      setSaving(false)
    }
  }, [editUrl, editToken, config.gatewayToken])

  const handleTest = useCallback(async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await fetch('/api/gateway/config?test=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gatewayUrl: editUrl,
          gatewayToken: editToken || config.gatewayToken,
        }),
      })
      const data = await res.json()
      setTestResult({ ok: data.connected, message: data.message })
    } catch {
      setTestResult({ ok: false, message: 'Request failed' })
    } finally {
      setTesting(false)
    }
  }, [editUrl, editToken, config.gatewayToken])

  if (loading) {
    return (
      <div className="panel">
        <h3>🔌 Gateway Connection</h3>
        <p className="muted">Loading...</p>
      </div>
    )
  }

  return (
    <div className="panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h3 style={{ margin: 0 }}>🔌 Gateway Connection</h3>
        <span className={`pill ${config.source === 'supabase' ? 'ok' : 'info'}`}>
          {config.source === 'supabase' ? 'configured' : 'env default'}
        </span>
      </div>

      <ul className="settings-list">
        <li>
          <label>Gateway URL</label>
          {editing ? (
            <input
              type="text"
              value={editUrl}
              onChange={e => setEditUrl(e.target.value)}
              placeholder="http://127.0.0.1:18789"
              style={{
                background: 'var(--bg, #0a0a0a)',
                border: '1px solid var(--border, #333)',
                borderRadius: 4,
                padding: '4px 8px',
                color: 'var(--text, #e0e0e0)',
                fontFamily: 'monospace',
                fontSize: '0.8rem',
                width: '100%',
                maxWidth: 320,
              }}
            />
          ) : (
            <span style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{config.gatewayUrl}</span>
          )}
        </li>
        <li>
          <label>Token</label>
          {editing ? (
            <input
              type="password"
              value={editToken}
              onChange={e => setEditToken(e.target.value)}
              placeholder="Enter new token (leave blank to keep current)"
              style={{
                background: 'var(--bg, #0a0a0a)',
                border: '1px solid var(--border, #333)',
                borderRadius: 4,
                padding: '4px 8px',
                color: 'var(--text, #e0e0e0)',
                fontFamily: 'monospace',
                fontSize: '0.8rem',
                width: '100%',
                maxWidth: 320,
              }}
            />
          ) : (
            <span style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
              {config.gatewayToken || <span className="muted">not set</span>}
            </span>
          )}
        </li>
        {config.updatedAt && (
          <li>
            <label>Last updated</label>
            <span className="muted" style={{ fontSize: '0.75rem' }}>
              {new Date(config.updatedAt).toLocaleString()}
            </span>
          </li>
        )}
      </ul>

      <div className="row" style={{ marginTop: 12, gap: 8, flexWrap: 'wrap' }}>
        {editing ? (
          <>
            <button onClick={handleSave} disabled={saving}>
              {saving ? '⏳ Saving...' : '💾 Save'}
            </button>
            <button onClick={handleTest} disabled={testing}>
              {testing ? '⏳ Testing...' : '🔍 Test Connection'}
            </button>
            <button onClick={() => { setEditing(false); setEditUrl(config.gatewayUrl); setEditToken(''); setTestResult(null); setSaveMsg(''); }}>
              Cancel
            </button>
          </>
        ) : (
          <button onClick={() => setEditing(true)}>✏️ Edit</button>
        )}
      </div>

      {testResult && (
        <div style={{
          marginTop: 8,
          padding: '6px 10px',
          borderRadius: 4,
          background: testResult.ok ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.1)',
          border: `1px solid ${testResult.ok ? '#22c55e' : '#ef4444'}`,
          fontSize: '0.8rem',
        }}>
          {testResult.ok ? '✅' : '❌'} {testResult.message}
        </div>
      )}

      {saveMsg && (
        <div style={{ marginTop: 8, fontSize: '0.8rem' }}>{saveMsg}</div>
      )}
    </div>
  )
}
