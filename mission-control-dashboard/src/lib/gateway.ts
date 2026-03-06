/**
 * gateway.ts — Unified Request Gateway v2 (P0 Platform Hardening)
 *
 * ALL outbound API calls in MCD route through this singleton.
 * Guarantees:
 *   1. Poll-class stratification (critical 15s / normal 60s / heavy 300s)
 *   2. Per-key single-flight dedupe (one in-flight per key max)
 *   3. Shared in-memory TTL cache with stale markers per panel
 *   4. Circuit Breaker v2: CLOSED→OPEN→HALF_OPEN→CLOSED
 *        - Gradual recovery: N consecutive successes in HALF_OPEN before CLOSED
 *        - Core status lane always alive (sessions_list bypasses circuit)
 *        - Non-core calls serve stale cache while OPEN
 *   5. Adaptive backoff with jitter (15s→…→300s exponential per key)
 *   6. Request budget: max concurrent in-flight cap (default 8)
 *   7. Debounce: rapid UI-triggered refreshes coalesced per key (300ms)
 *   8. Never returns null when cache exists (stale-over-error guarantee)
 *   9. Per-key last-success timestamp surfaced in diagnostics
 */

// ─── Poll classes ─────────────────────────────────────────────────────────────

export type PollClass = 'critical' | 'normal' | 'heavy'

export const POLL_CLASS_TTL_MS: Record<PollClass, number> = {
  critical: 15_000,
  normal:   60_000,
  heavy:    300_000,
}

export const POLL_CLASS_CACHE_TTL_MS: Record<PollClass, number> = {
  critical: 30_000,
  normal:   120_000,
  heavy:    600_000,
}

// ─── Circuit Breaker v2 ───────────────────────────────────────────────────────

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN'

/** Endpoints that ALWAYS bypass the circuit breaker (core status lane) */
export const CORE_BYPASS_TOOLS = new Set(['sessions_list'])

const CIRCUIT_FAIL_THRESHOLD      = 3   // consecutive failures → OPEN
const CIRCUIT_RESET_MS             = 60_000  // time OPEN before probe (HALF_OPEN)
const CIRCUIT_HALF_OPEN_PASS       = 3   // consecutive successes needed to CLOSE (gradual recovery)
const CIRCUIT_HALF_OPEN_PROBE_WAIT = 10_000  // ms between probes in HALF_OPEN

interface CircuitEntry {
  state: CircuitState
  failStreak: number
  successStreak: number        // consecutive successes in HALF_OPEN
  openedAt: number
  lastProbeAt: number          // last time a probe was allowed through
  lastFailureAt: number
}

// ─── Backoff ──────────────────────────────────────────────────────────────────

const BACKOFF_BASE_MS  = 15_000
const BACKOFF_MAX_MS   = 300_000
const JITTER_RATIO     = 0.25

function withJitter(ms: number): number {
  return Math.round(ms + (Math.random() * 2 - 1) * ms * JITTER_RATIO)
}

function computeBackoffMs(failStreak: number): number {
  return withJitter(Math.min(BACKOFF_BASE_MS * Math.pow(2, Math.min(failStreak, 6)), BACKOFF_MAX_MS))
}

interface BackoffEntry {
  failStreak: number
  nextAllowedAt: number
}

// ─── Cache ────────────────────────────────────────────────────────────────────

interface CacheEntry<T = any> {
  data: T
  cachedAt: number
  ttlMs: number
}

// ─── Budget / debounce ────────────────────────────────────────────────────────

const MAX_CONCURRENT = 8         // max in-flight requests across all keys
const DEBOUNCE_MS    = 300       // coalesce rapid refreshes per key

// ─── Diagnostics ──────────────────────────────────────────────────────────────

export interface KeyDiagnostics {
  key: string
  pollClass: PollClass
  circuitState: CircuitState
  failStreak: number
  successStreak: number
  cacheAgeMs: number
  stale: boolean
  inFlight: boolean
  nextBackoffMs: number
  hitCount: number
  missCount: number
  lastSuccessAt?: string    // ISO
  lastFailureAt?: string    // ISO
}

export type GatewayStatus = 'healthy' | 'degraded' | 'recovering'

export interface GatewaySnapshot {
  status: GatewayStatus
  keys: KeyDiagnostics[]
  openCircuits: number
  staleKeys: number
  totalHits: number
  totalMisses: number
  inFlightCount: number
  affectedEndpoints: string[]   // keys currently OPEN or in backoff
}

// ─── Fetch result ─────────────────────────────────────────────────────────────

export interface FetchResult<T> {
  data: T | null
  stale: boolean
  staleAgeMs?: number
  error?: string
  circuitOpen?: boolean
  lastSuccessAt?: string
}

// ─── RequestGateway ───────────────────────────────────────────────────────────

class RequestGateway {
  private cache    = new Map<string, CacheEntry>()
  private circuit  = new Map<string, CircuitEntry>()
  private inflight = new Map<string, Promise<any>>()
  private backoff  = new Map<string, BackoffEntry>()
  private debounce = new Map<string, ReturnType<typeof setTimeout>>()
  private meta     = new Map<string, { pollClass: PollClass; hits: number; misses: number; lastSuccessAt?: string; lastFailureAt?: string }>()

  // ─── Circuit helpers ────────────────────────────────────────────────────────

  private getCircuit(key: string): CircuitEntry {
    if (!this.circuit.has(key)) {
      this.circuit.set(key, { state: 'CLOSED', failStreak: 0, successStreak: 0, openedAt: 0, lastProbeAt: 0, lastFailureAt: 0 })
    }
    return this.circuit.get(key)!
  }

  private isCircuitOpen(key: string, tool?: string): boolean {
    if (tool && CORE_BYPASS_TOOLS.has(tool)) return false  // core bypass
    const cb = this.getCircuit(key)
    const now = Date.now()

    if (cb.state === 'CLOSED') return false

    if (cb.state === 'OPEN') {
      if (now - cb.openedAt >= CIRCUIT_RESET_MS) {
        // Transition to HALF_OPEN — allow one probe
        if (now - cb.lastProbeAt >= CIRCUIT_HALF_OPEN_PROBE_WAIT) {
          cb.state = 'HALF_OPEN'
          cb.lastProbeAt = now
          cb.successStreak = 0
          return false
        }
      }
      return true  // still OPEN
    }

    // HALF_OPEN: throttle probes to one per PROBE_WAIT
    if (cb.state === 'HALF_OPEN') {
      if (now - cb.lastProbeAt >= CIRCUIT_HALF_OPEN_PROBE_WAIT) {
        cb.lastProbeAt = now
        return false  // allow probe
      }
      return true  // too soon for another probe
    }

    return false
  }

  private onSuccess(key: string): void {
    const cb = this.getCircuit(key)
    const now = Date.now()

    if (cb.state === 'HALF_OPEN') {
      cb.successStreak++
      // Gradual recovery: need CIRCUIT_HALF_OPEN_PASS consecutive successes
      if (cb.successStreak >= CIRCUIT_HALF_OPEN_PASS) {
        cb.state = 'CLOSED'
        cb.failStreak = 0
        cb.successStreak = 0
      }
      // else remain in HALF_OPEN with successStreak accumulating
    } else if (cb.state === 'CLOSED') {
      cb.failStreak = 0
    }

    // Reset backoff gradually (halve on each success, floor at 0)
    const bk = this.backoff.get(key)
    if (bk) {
      bk.failStreak = Math.max(0, Math.floor(bk.failStreak / 2))
      bk.nextAllowedAt = 0
    }

    const m = this.meta.get(key)
    const iso = new Date(now).toISOString()
    if (m) { m.hits++; m.lastSuccessAt = iso }
    else this.meta.set(key, { pollClass: 'normal', hits: 1, misses: 0, lastSuccessAt: iso })
  }

  private onFailure(key: string): void {
    const cb = this.getCircuit(key)
    const now = Date.now()
    cb.failStreak++
    cb.successStreak = 0
    cb.lastFailureAt = now

    if (cb.state === 'HALF_OPEN' || cb.failStreak >= CIRCUIT_FAIL_THRESHOLD) {
      cb.state = 'OPEN'
      cb.openedAt = now
    }

    const bk = this.backoff.get(key) ?? { failStreak: 0, nextAllowedAt: 0 }
    bk.failStreak++
    bk.nextAllowedAt = now + computeBackoffMs(bk.failStreak)
    this.backoff.set(key, bk)

    const m = this.meta.get(key)
    if (m) { m.misses++; m.lastFailureAt = new Date(now).toISOString() }
    else this.meta.set(key, { pollClass: 'normal', hits: 0, misses: 1, lastFailureAt: new Date(now).toISOString() })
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

  // ─── Budget: count in-flight ─────────────────────────────────────────────────

  private inFlightCount(): number { return this.inflight.size }

  // ─── Core fetch ─────────────────────────────────────────────────────────────

  /**
   * Fetch with full resilience guarantees.
   * All MCD API calls must call this — never fetch() directly.
   */
  async fetch<T>(
    key: string,
    factory: () => Promise<T>,
    opts: { pollClass?: PollClass; tool?: string } = {}
  ): Promise<FetchResult<T>> {
    const pollClass = opts.pollClass ?? 'normal'
    const cacheTtl = POLL_CLASS_CACHE_TTL_MS[pollClass]

    if (!this.meta.has(key)) this.meta.set(key, { pollClass, hits: 0, misses: 0 })
    else this.meta.get(key)!.pollClass = pollClass

    const lastSuccessAt = this.meta.get(key)?.lastSuccessAt

    // ── Backoff gate ────────────────────────────────────────────────────────
    const bk = this.backoff.get(key)
    if (bk && bk.nextAllowedAt > Date.now()) {
      const cached = this.cacheGet<T>(key)
      if (cached.hit) return { data: cached.data, stale: true, staleAgeMs: cached.ageMs, lastSuccessAt }
      const waitSec = Math.round((bk.nextAllowedAt - Date.now()) / 1000)
      return { data: null, stale: false, error: `Backing off — retry in ${waitSec}s`, lastSuccessAt }
    }

    // ── Circuit breaker gate ────────────────────────────────────────────────
    if (this.isCircuitOpen(key, opts.tool)) {
      const cached = this.cacheGet<T>(key)
      if (cached.hit) return { data: cached.data, stale: true, staleAgeMs: cached.ageMs, circuitOpen: true, lastSuccessAt }
      return { data: null, stale: false, error: 'Circuit OPEN — endpoint paused', circuitOpen: true, lastSuccessAt }
    }

    // ── Budget cap ──────────────────────────────────────────────────────────
    if (this.inFlightCount() >= MAX_CONCURRENT && !this.inflight.has(key)) {
      const cached = this.cacheGet<T>(key)
      if (cached.hit) return { data: cached.data, stale: true, staleAgeMs: cached.ageMs, lastSuccessAt }
      return { data: null, stale: false, error: 'Request budget exceeded — try again shortly', lastSuccessAt }
    }

    // ── Single-flight ───────────────────────────────────────────────────────
    if (!this.inflight.has(key)) {
      const promise = factory()
        .then((data) => {
          this.cacheSet(key, data, cacheTtl)
          this.onSuccess(key)
          return { data, ok: true as const }
        })
        .catch((err: any) => {
          this.onFailure(key)
          return { data: null, ok: false as const, err }
        })
        .finally(() => this.inflight.delete(key))
      this.inflight.set(key, promise)
    }

    const result = await this.inflight.get(key)!

    if (result.ok) {
      return { data: result.data as T, stale: false, lastSuccessAt: this.meta.get(key)?.lastSuccessAt }
    }

    // Failed — stale fallback
    const cached = this.cacheGet<T>(key)
    if (cached.hit) {
      return { data: cached.data, stale: true, staleAgeMs: cached.ageMs, error: result.err?.message, lastSuccessAt }
    }

    return { data: null, stale: false, error: result.err?.message ?? 'Fetch failed', lastSuccessAt }
  }

  // ─── Debounced refresh ────────────────────────────────────────────────────

  /**
   * Debounced fetch — coalesces rapid UI-triggered calls (300ms window).
   * Use for user-triggered refreshes, not scheduled polls.
   */
  debounced<T>(
    key: string,
    factory: () => Promise<T>,
    opts?: { pollClass?: PollClass; tool?: string }
  ): Promise<FetchResult<T>> {
    return new Promise((resolve) => {
      const existing = this.debounce.get(key)
      if (existing) clearTimeout(existing)
      const timer = setTimeout(() => {
        this.debounce.delete(key)
        this.fetch<T>(key, factory, opts).then(resolve)
      }, DEBOUNCE_MS)
      this.debounce.set(key, timer)
    })
  }

  // ─── Diagnostics ────────────────────────────────────────────────────────────

  snapshot(): GatewaySnapshot {
    const keys: KeyDiagnostics[] = []
    const affectedEndpoints: string[] = []
    let totalHits = 0; let totalMisses = 0; let openCircuits = 0; let staleKeys = 0

    for (const [key, meta] of this.meta.entries()) {
      const cb = this.getCircuit(key)
      const cached = this.cacheGet(key)
      const bk = this.backoff.get(key)
      const stale = cached.hit && cached.stale
      const circuitOpen = cb.state === 'OPEN'
      const inBackoff = !!(bk && bk.nextAllowedAt > Date.now())

      if (circuitOpen) { openCircuits++; affectedEndpoints.push(key) }
      else if (inBackoff) affectedEndpoints.push(key)
      if (stale) staleKeys++
      totalHits += meta.hits; totalMisses += meta.misses

      keys.push({
        key, pollClass: meta.pollClass,
        circuitState: cb.state,
        failStreak: cb.failStreak,
        successStreak: cb.successStreak,
        cacheAgeMs: cached.hit ? cached.ageMs : 0,
        stale,
        inFlight: this.inflight.has(key),
        nextBackoffMs: bk ? Math.max(0, bk.nextAllowedAt - Date.now()) : 0,
        hitCount: meta.hits, missCount: meta.misses,
        lastSuccessAt: meta.lastSuccessAt,
        lastFailureAt: meta.lastFailureAt,
      })
    }

    const status: GatewayStatus =
      openCircuits === 0 && staleKeys === 0 ? 'healthy'
      : openCircuits > 0 ? 'degraded'
      : 'recovering'

    return { status, keys, openCircuits, staleKeys, totalHits, totalMisses, inFlightCount: this.inflight.size, affectedEndpoints }
  }

  /** Next recommended poll delay for a key, driven by gateway state */
  nextPollMs(key: string, pollClass: PollClass = 'normal'): number {
    const bk = this.backoff.get(key)
    if (bk && bk.nextAllowedAt > Date.now()) return bk.nextAllowedAt - Date.now()
    const cb = this.getCircuit(key)
    if (cb.state === 'OPEN') return CIRCUIT_RESET_MS
    return withJitter(POLL_CLASS_TTL_MS[pollClass])
  }

  /** Force-expire cache for a key after a mutation */
  invalidate(key: string): void { this.cache.delete(key) }

  /** Seed cache from SSR or pre-fetched data */
  warmup<T>(key: string, data: T, pollClass: PollClass = 'normal'): void {
    this.cacheSet(key, data, POLL_CLASS_CACHE_TTL_MS[pollClass])
    this.onSuccess(key)
  }

  /** Clear all state (useful for testing / reset) */
  reset(): void {
    this.cache.clear(); this.circuit.clear(); this.inflight.clear()
    this.backoff.clear(); this.debounce.clear(); this.meta.clear()
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────────
export const gateway = new RequestGateway()
