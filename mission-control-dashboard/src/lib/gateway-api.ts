/**
 * Gateway API client for MCD
 * Proxies requests to OpenClaw Gateway via /tools/invoke
 * Runs server-side only (token never exposed to browser)
 * 
 * Config priority: Supabase gateway_config → env vars → defaults
 */

import { createClient } from '@supabase/supabase-js'

const DEFAULTS = {
  gatewayBase: 'http://127.0.0.1:18789',
  gatewayToken: '',
}

let cachedConfig: { base: string; token: string; fetchedAt: number } | null = null
const CONFIG_TTL = 60_000 // 1 minute cache

/** Load gateway config with Supabase → env → defaults fallback */
async function getConfig(): Promise<{ base: string; token: string }> {
  // Return cached if fresh
  if (cachedConfig && Date.now() - cachedConfig.fetchedAt < CONFIG_TTL) {
    return cachedConfig
  }

  // Try Supabase first
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (supabaseUrl && serviceKey) {
    try {
      const sb = createClient(supabaseUrl, serviceKey)
      const { data } = await sb
        .from('gateway_config')
        .select('gateway_url, gateway_token')
        .eq('id', 'default')
        .single()

      if (data?.gateway_url && data?.gateway_token) {
        cachedConfig = { base: data.gateway_url, token: data.gateway_token, fetchedAt: Date.now() }
        return cachedConfig
      }
    } catch {
      // Fall through to env vars
    }
  }

  // Env var fallback
  const base = process.env.OPENCLAW_GATEWAY_BASE || DEFAULTS.gatewayBase
  const token = process.env.OPENCLAW_GATEWAY_TOKEN || DEFAULTS.gatewayToken
  cachedConfig = { base, token, fetchedAt: Date.now() }
  return cachedConfig
}

/** Invalidate config cache (call after settings update) */
export function invalidateConfigCache() {
  cachedConfig = null
}

interface GatewayResponse<T = any> {
  ok: boolean
  result?: { details?: T; content?: any[] }
  error?: { message: string }
}

async function invokeGateway(tool: string, args: Record<string, any> = {}): Promise<any> {
  const config = await getConfig()

  const res = await fetch(`${config.base}/tools/invoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.token}`,
    },
    body: JSON.stringify({ tool, args }),
  })

  if (!res.ok) {
    throw new Error(`Gateway error: HTTP ${res.status}`)
  }

  const data: GatewayResponse = await res.json()
  if (!data.ok) {
    throw new Error(data.error?.message || 'Gateway request failed')
  }

  return data.result?.details || data.result
}

export interface GatewaySession {
  key: string
  kind: string
  channel: string
  displayName: string
  updatedAt: number
  sessionId: string
  model: string
  contextTokens: number
  totalTokens: number
  abortedLastRun: boolean
}

export interface GatewayStatus {
  status: 'healthy' | 'degraded' | 'down'
  version: string
  uptime: number
  activeSessions: number
  totalAgents: number
}

export interface GatewayMetrics {
  totalMessages: number
  activeAgents: number
  sessions: GatewaySession[]
  models: Record<string, number>
}

/** Get live sessions from Gateway */
export async function getGatewaySessions(limit = 50): Promise<GatewaySession[]> {
  const data = await invokeGateway('sessions_list', {
    limit,
    messageLimit: 0,
  })
  return data?.sessions || []
}

/** Get gateway status (derived from sessions) */
export async function getGatewayStatus(): Promise<GatewayStatus> {
  const sessions = await getGatewaySessions(100)
  const agents = new Set(
    sessions.map(s => s.key.split(':')[1]).filter(Boolean)
  )

  return {
    status: sessions.length > 0 ? 'healthy' : 'degraded',
    version: 'local',
    uptime: Date.now(),
    activeSessions: sessions.length,
    totalAgents: agents.size,
  }
}

/** Get metrics (derived from sessions) */
export async function getGatewayMetrics(): Promise<GatewayMetrics> {
  const sessions = await getGatewaySessions(100)

  const models: Record<string, number> = {}
  let totalTokens = 0
  const agents = new Set<string>()

  for (const s of sessions) {
    const agent = s.key.split(':')[1]
    if (agent) agents.add(agent)
    models[s.model] = (models[s.model] || 0) + 1
    totalTokens += s.totalTokens || 0
  }

  return {
    totalMessages: totalTokens,
    activeAgents: agents.size,
    sessions,
    models,
  }
}
