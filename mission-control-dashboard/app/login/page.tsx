'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

export default function LoginPage() {
  const [key, setKey] = useState('')
  const [error, setError] = useState('')
  const router = useRouter()

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    
    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    })
    
    if (res.ok) {
      router.push('/')
    } else {
      setError('Invalid key')
    }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', color: 'var(--text)' }}>
      <form onSubmit={submit} style={{ padding: 32, border: '1px solid var(--border)', borderRadius: 8, minWidth: 320 }}>
        <h1 style={{ marginTop: 0 }}>Mission Control</h1>
        <p style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>Enter dashboard key to continue</p>
        
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="Dashboard key"
          style={{ width: '100%', padding: 12, marginTop: 16, marginBottom: 8, background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 4 }}
        />
        
        {error && <p style={{ color: 'var(--danger)', fontSize: '0.8rem' }}>{error}</p>}
        
        
        <button type="submit" style={{ width: '100%', padding: 12, marginTop: 16, background: 'var(--accent)', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer' }}>
          Enter
        </button>
      </form>
    </div>
  )
}
