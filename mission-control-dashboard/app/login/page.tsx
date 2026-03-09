'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

export default function LoginPage() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const router = useRouter()

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })

      if (res.ok) {
        router.push('/')
        router.refresh()
      } else {
        const data = await res.json()
        setError(data.error || 'Invalid credentials')
      }
    } catch {
      setError('Connection error. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'var(--bg, #0a0a0a)',
      color: 'var(--text, #e0e0e0)',
    }}>
      <form onSubmit={submit} style={{
        padding: 32,
        border: '1px solid var(--border, #333)',
        borderRadius: 12,
        minWidth: 360,
        background: 'var(--panel, #111)',
      }}>
        <h1 style={{ marginTop: 0, fontSize: '1.5rem' }}>🎯 Mission Control</h1>
        <p style={{ color: 'var(--muted, #888)', fontSize: '0.85rem', marginBottom: 24 }}>
          Sign in to access the dashboard
        </p>

        <label style={{ fontSize: '0.8rem', color: 'var(--muted, #888)', display: 'block', marginBottom: 4 }}>
          Username
        </label>
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Username"
          autoComplete="username"
          autoFocus
          required
          style={{
            width: '100%',
            padding: 12,
            marginBottom: 16,
            background: 'var(--bg, #0a0a0a)',
            border: '1px solid var(--border, #333)',
            color: 'var(--text, #e0e0e0)',
            borderRadius: 6,
            fontSize: '0.95rem',
            boxSizing: 'border-box',
          }}
        />

        <label style={{ fontSize: '0.8rem', color: 'var(--muted, #888)', display: 'block', marginBottom: 4 }}>
          Password
        </label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          autoComplete="current-password"
          required
          style={{
            width: '100%',
            padding: 12,
            marginBottom: 8,
            background: 'var(--bg, #0a0a0a)',
            border: '1px solid var(--border, #333)',
            color: 'var(--text, #e0e0e0)',
            borderRadius: 6,
            fontSize: '0.95rem',
            boxSizing: 'border-box',
          }}
        />

        {error && (
          <p style={{ color: 'var(--danger, #f44)', fontSize: '0.8rem', margin: '8px 0' }}>
            ⚠️ {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          style={{
            width: '100%',
            padding: 12,
            marginTop: 16,
            background: loading ? 'var(--muted, #555)' : 'var(--accent, #3b82f6)',
            color: 'white',
            border: 'none',
            borderRadius: 6,
            cursor: loading ? 'wait' : 'pointer',
            fontSize: '0.95rem',
            fontWeight: 600,
          }}
        >
          {loading ? 'Signing in...' : 'Sign In'}
        </button>
      </form>
    </div>
  )
}
