'use client'

import { useState, useEffect, useCallback } from 'react'

export interface GatewaySettings {
  gatewayUrl: string
  gatewayToken: string
  updatedAt?: string
}

const DEFAULTS: GatewaySettings = {
  gatewayUrl: 'http://127.0.0.1:18789',
  gatewayToken: '',
}

/** React hook for gateway settings with server persistence */
export function useGatewaySettings() {
  const [settings, setSettings] = useState<GatewaySettings>(DEFAULTS)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [error, setError] = useState('')

  // Load settings from server
  useEffect(() => {
    fetch('/api/gateway/config')
      .then(res => res.json())
      .then(data => {
        if (data.gatewayUrl) setSettings(data)
      })
      .catch(() => setError('Failed to load settings'))
      .finally(() => setLoading(false))
  }, [])

  // Save settings
  const save = useCallback(async (newSettings: GatewaySettings) => {
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/gateway/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newSettings),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Save failed')
      setSettings({ ...newSettings, updatedAt: data.updatedAt })
      return true
    } catch (e: any) {
      setError(e.message)
      return false
    } finally {
      setSaving(false)
    }
  }, [])

  // Test connection
  const testConnection = useCallback(async (url: string, token: string) => {
    setTestResult(null)
    try {
      const res = await fetch('/api/gateway/config?test=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gatewayUrl: url, gatewayToken: token }),
      })
      const data = await res.json()
      setTestResult({ ok: data.connected, message: data.message })
    } catch {
      setTestResult({ ok: false, message: 'Failed to reach test endpoint' })
    }
  }, [])

  return { settings, loading, saving, error, testResult, save, testConnection }
}
