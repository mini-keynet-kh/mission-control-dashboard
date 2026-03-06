/**
 * Server-side data helpers shared across API routes.
 * Calls OpenClaw gateway directly (token injected server-side).
 * Never exposed to browser bundle.
 */

const BASE = process.env.OPENCLAW_GATEWAY_BASE ?? 'http://127.0.0.1:18789'
const TOOLS_PATH = process.env.OPENCLAW_TOOLS_PATH ?? '/tools/invoke'
const TOKEN = process.env.OPENCLAW_GATEWAY_TOKEN ?? ''

const DISCORD_CHANNELS: Record<string, string> = {
  '#coder':          'channel:1476954160376315975',
  '#resort-tracker': 'channel:1477564416747634729',
  '#growth-lab':     'channel:1476954222598815814',
  '#ops-monitor':    'channel:1476954447413248000',
}

export type InvokeResult<T = any> = { data: T; stale: false } | { data: T; stale: true; ageMs: number } | { data: null; error: string }

// In-process cache (per-serverless-instance; acceptable for single-node deployment)
const cache = new Map<string, { data: any; cachedAt: number; ttlMs: number }>()

function cacheGet<T>(key: string): { hit: true; data: T; stale: boolean; ageMs: number } | { hit: false } {
  const entry = cache.get(key)
  if (!entry) return { hit: false }
  const ageMs = Date.now() - entry.cachedAt
  return { hit: true, data: entry.data as T, stale: ageMs > entry.ttlMs, ageMs }
}

function cacheSet(key: string, data: any, ttlMs: number) {
  cache.set(key, { data, cachedAt: Date.now(), ttlMs })
}

async function ocInvoke<T>(tool: string, args: Record<string, any> = {}, cacheTtlMs = 30_000): Promise<InvokeResult<T>> {
  const cacheKey = `${tool}:${JSON.stringify(args)}`
  const status = await fetch(`${BASE}${TOOLS_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) },
    body: JSON.stringify({ tool, args }),
    next: { revalidate: 0 },
  }).catch((e) => ({ ok: false, status: 0, json: async () => null, _err: e.message })) as any

  if (status?.ok === false || status?.status === 0) {
    const is429 = status?.status === 429
    const cached = cacheGet<T>(cacheKey)
    if (cached.hit) return { data: cached.data, stale: true, ageMs: cached.ageMs }
    return { data: null, error: is429 ? 'Rate limited (429)' : `Gateway error ${status?.status ?? 'network'}` }
  }

  try {
    const json = await (status as Response).json()
    const data: T = json?.result ?? json?.data ?? json
    cacheSet(cacheKey, data, cacheTtlMs)
    return { data, stale: false }
  } catch {
    const cached = cacheGet<T>(cacheKey)
    if (cached.hit) return { data: cached.data, stale: true, ageMs: cached.ageMs }
    return { data: null, error: 'JSON parse error' }
  }
}

function asArray<T>(v: any): T[] {
  if (Array.isArray(v)) return v
  if (Array.isArray(v?.messages)) return v.messages
  if (Array.isArray(v?.sessions)) return v.sessions
  return []
}

function msgText(m: any) { return String(m?.content ?? m?.text ?? m?.message ?? '').trim() }
function msgActor(m: any) { return String(m?.author ?? m?.sender ?? m?.username ?? 'openclaw') }

// ─── Exports ──────────────────────────────────────────────────────────────────

export { ocInvoke, asArray, msgText, msgActor, cacheGet, cacheSet, DISCORD_CHANNELS }

/** Fetch raw sessions list from OpenClaw */
export async function fetchSessions(cacheTtlMs = 15_000): Promise<any[]> {
  const result = await ocInvoke<any>('sessions_list', { kinds: ['group', 'direct', 'other'], limit: 100, messageLimit: 1 }, cacheTtlMs)
  return result.data ? asArray(result.data) : []
}

/** Transform sessions into AgentStatus-shaped objects */
export function sessionsToAgents(sessions: any[]): any[] {
  const agentMap = new Map<string, any>()
  for (const s of sessions) {
    const key = String(s.key ?? '')
    if (!key.startsWith('agent:')) continue
    const name = parseAgentName(key)
    const existing = agentMap.get(name)
    if (!existing || (s.updatedAt ?? 0) > (existing.updatedAt ?? 0)) agentMap.set(name, s)
  }
  return Array.from(agentMap.entries()).map(([name, s], i) => ({
    id: `a${i + 1}`,
    name,
    state: s.active ? 'Running' : 'Idle',
    queueDepth: 0,
    successRatePct: 0,
    heartbeatAt: s.updatedAt ?? new Date().toISOString(),
    slaState: 'unknown',
    channelOwnership: [],
  }))
}

/** Fetch messages from a named channel (e.g. '#coder') */
export async function fetchChannelMessages(channelName: string, limit = 30): Promise<any[]> {
  const target = DISCORD_CHANNELS[channelName]
  if (!target) return []
  const result = await fetchChannel(target, limit)
  return result.data ? asArray(result.data) : []
}

/** Parse agent name from session key */
export function parseAgentName(key: string): string {
  return key.replace(/^agent:/, '').split(':')[0] ?? key
}

/** Fetch and normalize live agent sessions */
export async function fetchAgents(cacheTtlMs = 15_000) {
  const result = await ocInvoke<any>('sessions_list', { kinds: ['group', 'direct', 'other'], limit: 100, messageLimit: 1 }, cacheTtlMs)
  if (!result.data) return result
  const sessions = asArray<any>(result.data)
  const agentMap = new Map<string, any>()
  for (const s of sessions) {
    const key = String(s.key ?? '')
    if (!key.startsWith('agent:')) continue
    const name = parseAgentName(key)
    const existing = agentMap.get(name)
    if (!existing || (s.updatedAt ?? 0) > (existing.updatedAt ?? 0)) agentMap.set(name, s)
  }
  return { ...result, data: Array.from(agentMap.entries()).map(([name, s]) => ({ name, session: s })) }
}

/** Fetch messages from one Discord channel */
export async function fetchChannel(target: string, limit = 50, cacheTtlMs = 15_000) {
  return ocInvoke<any[]>('message', { channel: 'discord', action: 'read', target, limit }, cacheTtlMs)
}

/** Fetch all channels in parallel */
export async function fetchAllChannels(cacheTtlMs = 15_000) {
  const entries = Object.entries(DISCORD_CHANNELS)
  const results = await Promise.all(entries.map(([, target]) => fetchChannel(target, 50, cacheTtlMs)))
  return Object.fromEntries(entries.map(([label], i) => [label, asArray<any>(results[i].data ?? [])]))
}
