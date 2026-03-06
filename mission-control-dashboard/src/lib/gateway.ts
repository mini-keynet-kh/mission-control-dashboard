/**
 * gateway.ts — Unified Request Gateway (P0 Platform Hardening)
 *
 * ALL outbound API calls in MCD must go through this singleton.
 * Provides:
 *   1. Poll-class stratification (critical 15s / normal 60s / heavy 300s)
 *   2. Per-key single-flight dedupe (one in-flight promise per endpoint+params)
 *   3. Shared in-memory cache with TTL + stale markers
 *   4. Circuit breaker per key (CLOSED → OPEN → HALF_OPEN → CLOSED)
 *   5. Adaptive backoff with jitter per key on 429/5xx
 *   6. Stale fallback — never returns null if cache hit exists
 *   7. Metrics/diagnostics snapshot for UI
 */

// ─── Poll classes ─────────────────────────────────────────────────────────────

export type PollClass = 'critical' | 'normal' | 'heavy'

export const POLL_CLASS_TTL_MS: Record<PollClass, number> = {
  critical: 15_000,   // agent heartbeat, active task status
  normal:   60_000,   // general dashboard data, message reads
  heavy:    300_000,  // audit, docs, policy checks, skills
}

export const POLL_CLASS_CACHE_TTL_MS: Record<PollClass, number> = {
  critical: 30_000,    // keep stale data for 2 cycles
  normal:   120_000,   // 2 minutes stale is fine for normal data
  heavy:    600_000,   // audit data stale for 10 min is acceptable
}

// ─── Circuit Breaker ──────────────────────────────────────────────────────────

type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN'

const CIRCUIT_FAIL_THRESHOLD = 3
const CIRCUIT_RESET_MS       = 60_000
const CORE_BYPASS_TOOLS      = new Set(['sessions_list'])

interface CircuitEntry {
  state: CircuitState
  failStreak: number
  openedAt: number
  halfOpenAt: number
}

// ─── Backoff ──────────────────────────────────────────────────────────────────

const BACKOFF_BASE_MS   = 15_000
const BACKOFF_MAX_MS    = 300_000
const JITTER_RATIO      = 0.25

function withJitter(ms: number): number {
  return Math.round(ms + (Math.random() * 2 - 1) * ms * JITTER_RATIO)
}

function nextBackoffMs(failStreak: number): number {
  const base = BACKOFF_BASE_MS * Math.pow(2, Math.min(failStreak, 6))
  return withJitter(Math.min(base, BACKOFF_MAX_MS))
}

// ─── Cache entry ──────────────────────────────────────────────────────────────

interface CacheEntry<T = any> {
  data: T
  cachedAt: number
  ttlMs: number
}

// ─── Diagnostics ──────────────────────────────────────────────────────────────

export interface KeyDiagnostics {
  key: string
  pollClass: PollClass
  circuitState: CircuitState
  failStreak: number
  cacheAge: number   // ms since cached (0 = no cache)
  stale: boolean
  inFlight: boolean
  nextBackoffMs: number
  hitCount: number
  missCount: number
}

export type GatewayStatus = 'healthy' | 'degraded' | 'recovering'

export interface GatewaySnapshot {
  status: GatewayStatus
  keys: KeyDiagnostics[]
  openCircuits: number
  staleKeys: number
  totalHits: number
  totalMisses: number
  lastSuccessAt: Record<string, string>  // key → ISO
}

// ─── RequestGateway ──────────────────────────────────────────────────────────

class RequestGateway {
  private cache   = new Map<string, CacheEntry>()
  private circuit = new Map<string, CircuitEntry>()
  private inflight = new Map<string, Promise<any>>()
  private backoff  = new Map<string, { failStreak: number; nextAllowedAt: number }>()
  private meta     = new Map<string, { pollClass: PollClass; hits: number; misses: number; lastSuccessAt?: string }>()

  // ─── Circuit helpers ────────────────────────────────────────────────────────

  private getCircuit(key: string): CircuitEntry {
    if (!this.circuit.has(key)) this.circuit.set(key, { state: 'CLOSED', failStreak: 0, openedAt: 0, halfOpenAt: 0 })
    return this.circuit.get(key)!
  }

  private isCircuitOpen(key: string, tool?: string): boolean {
    if (tool && CORE_BYPASS_TOOLS.has(tool)) return false
    const cb = this.getCircuit(key)
    const now = Date.now()
    if (cb.state === 'CLOSED') return false
    if (cb.state === 'OPEN') {
      if (now - cb.openedAt >= CIRCUIT_RESET_MS) {
        cb.state = 'HALF_OPEN'; cb.halfOpenAt = now
        return false  // probe allowed
      }
      return true
    }
    return false  // HALF_OPEN: let probe through
  }

  private onSuccess(key: string): void {
    const cb = this.getCircuit(key)
    cb.state = 'CLOSED'; cb.failStreak = 0
    const bk = this.backoff.get(key)
    if (bk) { bk.failStreak = 0; bk.nextAllowedAt = 0 }
    const m = this.meta.get(key)
    if (m) { m.hits++; m.lastSuccessAt = new Date().toISOString() }
    else this.meta.set(key, { pollClass: 'normal', hits: 1, misses: 0, lastSuccessAt: new Date().toISOString() })
  }

  private onFailure(key: string, is429: boolean): void {
    const cb = this.getCircuit(key)
    cb.failStreak++
    if (cb.state === 'HALF_OPEN' || cb.failStreak >= CIRCUIT_FAIL_THRESHOLD) {
      cb.state = 'OPEN'; cb.openedAt = Date.now()
    }
    const bk = this.backoff.get(key) ?? { failStreak: 0, nextAllowedAt: 0 }
    bk.failStreak++
    bk.nextAllowedAt = Date.now() + nextBackoffMs(bk.failStreak)
    this.backoff.set(key, bk)
    const m = this.meta.get(key)
    if (m) m.misses++
    else this.meta.set(key, { pollClass: 'normal', hits: 0, misses: 1 })
  }

  // ─── Cache helpers ──────────────────────────────────────────────────────────

  private cacheGet<T>(key: string): { hit: true; data: T; stale: boolean; ageMs: number } | { hit: false } {
    const e = this.cache.get(key) as CacheEntry<T> | undefined
    if (!e) return { hit: false }
    const ageMs = Date.now() - e.cachedAt
    return { hit: true, data: e.data, stale: ageMs > e.ttlMs, ageMs }
  }

  private cacheSet<T>(key: string, data: T, ttlMs: number): void {
    this.cache.set(key, { data, cachedAt: Date.now(), ttlMs })
  }

  // ─── Public API ─────────────────────────────────────────────────────────────

  /**
   * Core fetch method. All MCD API calls must route through here.
   *
   * @param key       Unique cache+dedupe key (e.g. "sessions_list" or "message:#coder")
   * @param factory   Async factory that performs the actual fetch
   * @param opts      Poll class, tool name for core bypass
   */
  async fetch<T>(
    key: string,
    factory: () => Promise<T>,
    opts: { pollClass?: PollClass; tool?: string } = {}
  ): Promise<{ data: T | null; stale: boolean; staleAgeMs?: number; error?: string; circuitOpen?: boolean }> {
    const pollClass = opts.pollClass ?? 'normal'
    const cacheTtl = POLL_CLASS_CACHE_TTL_MS[pollClass]

    // Register meta for diagnostics
    if (!this.meta.has(key)) this.meta.set(key, { pollClass, hits: 0, misses: 0 })
    else this.meta.get(key)!.pollClass = pollClass

    // Backoff gate: is it too soon to retry?
    const bk = this.backoff.get(key)
    if (bk && bk.nextAllowedAt > Date.now()) {
      const cached = this.cacheGet<T>(key)
      if (cached.hit) return { data: cached.data, stale: true, staleAgeMs: cached.ageMs }
      return { data: null, stale: false, error: `Rate-limited — retry in ${Math.round((bk.nextAllowedAt - Date.now()) / 1000)}s` }
    }

    // Circuit breaker gate
    if (this.isCircuitOpen(key, opts.tool)) {
      const cached = this.cacheGet<T>(key)
      if (cached.hit) return { data: cached.data, stale: true, staleAgeMs: cached.ageMs, circuitOpen: true }
      return { data: null, stale: false, error: 'Circuit open — endpoint paused', circuitOpen: true }
    }

    // Single-flight dedupe
    if (!this.inflight.has(key)) {
      const promise = factory()
        .then((data) => {
          this.cacheSet(key, data, cacheTtl)
          this.onSuccess(key)
          return { data, ok: true }
        })
        .catch((err: any) => {
          const msg: string = err?.message ?? ''
          const status: number = err?.status ?? 0
          const is429 = status === 429 || /429|rate.?limit/i.test(msg)
          this.onFailure(key, is429)
          return { data: null, ok: false, err, is429 }
        })
        .finally(() => this.inflight.delete(key))
      this.inflight.set(key, promise)
    }

    const result = await this.inflight.get(key)!

    if (result.ok) {
      return { data: result.data as T, stale: false }
    }

    // Failure: return stale cache if available
    const cached = this.cacheGet<T>(key)
    if (cached.hit) {
      return { data: cached.data, stale: true, staleAgeMs: cached.ageMs, error: result.err?.message }
    }

    return { data: null, stale: false, error: result.err?.message ?? 'Fetch failed' }
  }

  // ─── Diagnostics ────────────────────────────────────────────────────────────

  snapshot(): GatewaySnapshot {
    const keys: KeyDiagnostics[] = []
    let totalHits = 0; let totalMisses = 0; let openCircuits = 0; let staleKeys = 0
    const lastSuccessAt: Record<string, string> = {}

    for (const [key, meta] of this.meta.entries()) {
      const cb = this.getCircuit(key)
      const cached = this.cacheGet(key)
      const bk = this.backoff.get(key)
      const stale = cached.hit && cached.stale
      if (cb.state === 'OPEN') openCircuits++
      if (stale) staleKeys++
      totalHits += meta.hits; totalMisses += meta.misses
      if (meta.lastSuccessAt) lastSuccessAt[key] = meta.lastSuccessAt
      keys.push({
        key, pollClass: meta.pollClass,
        circuitState: cb.state,
        failStreak: cb.failStreak,
        cacheAge: cached.hit ? cached.ageMs : 0,
        stale,
        inFlight: this.inflight.has(key),
        nextBackoffMs: bk ? Math.max(0, bk.nextAllowedAt - Date.now()) : 0,
        hitCount: meta.hits, missCount: meta.misses,
      })
    }

    const status: GatewayStatus = openCircuits === 0 ? 'healthy' : staleKeys > 0 ? 'degraded' : 'recovering'
    return { status, keys, openCircuits, staleKeys, totalHits, totalMisses, lastSuccessAt }
  }

  /** Returns next poll delay for a given key based on its backoff state */
  nextPollMs(key: string, pollClass: PollClass = 'normal'): number {
    const base = POLL_CLASS_TTL_MS[pollClass]
    const bk = this.backoff.get(key)
    if (bk && bk.nextAllowedAt > Date.now()) return bk.nextAllowedAt - Date.now()
    const cb = this.getCircuit(key)
    if (cb.state === 'OPEN') return CIRCUIT_RESET_MS
    return withJitter(base)
  }

  /** Force-clear cache for a key (e.g. after a write/mutation) */
  invalidate(key: string): void {
    this.cache.delete(key)
  }

  /** Warmup: seed cache with pre-fetched data (e.g. from SSR) */
  warmup<T>(key: string, data: T, pollClass: PollClass = 'normal'): void {
    this.cacheSet(key, data, POLL_CLASS_CACHE_TTL_MS[pollClass])
  }
}

// Singleton — shared across all modules in the browser bundle
export const gateway = new RequestGateway()

// ─── Poll-class constants (re-export for consumers) ──────────────────────────
export { CORE_BYPASS_TOOLS }
