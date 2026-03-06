/**
 * fetch-hardening.ts
 * Rate-limit hardening for OpenClaw API calls:
 *   1) Adaptive polling scheduler (30s normal → exp backoff w/ jitter on 429 → gradual recovery)
 *   2) In-memory response cache with stale fallback on 429/5xx
 *   3) Single-flight dedupe — one in-flight request per key, shared across callers
 */

// ─── 1. Adaptive Polling ─────────────────────────────────────────────────────

export const POLL_NORMAL_MS   = 30_000   // 30s baseline
export const POLL_MAX_MS      = 300_000  // 5 min hard ceiling
const JITTER_RATIO            = 0.25     // ±25% jitter
const RECOVERY_STEPS          = 3        // consecutive successes before restoring normal interval

export interface PollingState {
  failStreak: number        // consecutive 429/5xx failures
  successStreak: number     // consecutive successes after failure
  currentIntervalMs: number
  isBackingOff: boolean
}

export function createPollingState(): PollingState {
  return { failStreak: 0, successStreak: 0, currentIntervalMs: POLL_NORMAL_MS, isBackingOff: false }
}

/** Apply jitter: interval * (1 ± JITTER_RATIO) */
function withJitter(ms: number): number {
  const spread = ms * JITTER_RATIO
  return Math.round(ms + (Math.random() * 2 - 1) * spread)
}

/**
 * Compute next poll interval given current state and whether last fetch succeeded.
 * Mutates `state` in-place. Returns next delay in ms.
 */
export function nextPollInterval(state: PollingState, success: boolean, is429: boolean): number {
  if (success) {
    state.failStreak = 0
    if (state.isBackingOff) {
      state.successStreak++
      if (state.successStreak >= RECOVERY_STEPS) {
        // Fully recovered
        state.isBackingOff = false
        state.successStreak = 0
        state.currentIntervalMs = POLL_NORMAL_MS
      } else {
        // Step down gradually (halve remaining excess)
        const excess = state.currentIntervalMs - POLL_NORMAL_MS
        state.currentIntervalMs = Math.max(POLL_NORMAL_MS, Math.round(state.currentIntervalMs - excess / 2))
      }
    } else {
      state.currentIntervalMs = POLL_NORMAL_MS
    }
  } else {
    state.successStreak = 0
    state.isBackingOff = true
    if (is429) {
      // Exponential backoff: 90s → 180s → 300s (capped)
      const base = state.failStreak === 0 ? 90_000 : state.currentIntervalMs * 2
      state.currentIntervalMs = Math.min(base, POLL_MAX_MS)
    } else {
      // 5xx / network error: gentler backoff
      const base = state.failStreak === 0 ? 60_000 : Math.min(state.currentIntervalMs * 1.5, POLL_MAX_MS)
      state.currentIntervalMs = Math.round(base)
    }
    state.failStreak++
  }
  return withJitter(state.currentIntervalMs)
}

// ─── 2. Response Cache (stale fallback) ──────────────────────────────────────

interface CacheEntry<T> {
  data: T
  cachedAt: number  // epoch ms
  ttlMs: number
}

const cache = new Map<string, CacheEntry<any>>()

const CACHE_TTL_MS = 60_000  // treat cached payload as fresh for 60s

export function cacheSet<T>(key: string, data: T, ttlMs = CACHE_TTL_MS): void {
  cache.set(key, { data, cachedAt: Date.now(), ttlMs })
}

export type CacheLookup<T> =
  | { hit: true;  stale: false; data: T }
  | { hit: true;  stale: true;  data: T; ageMs: number }
  | { hit: false }

export function cacheGet<T>(key: string): CacheLookup<T> {
  const entry = cache.get(key) as CacheEntry<T> | undefined
  if (!entry) return { hit: false }
  const ageMs = Date.now() - entry.cachedAt
  if (ageMs <= entry.ttlMs) return { hit: true, stale: false, data: entry.data }
  return { hit: true, stale: true, data: entry.data, ageMs }
}

export function cacheClear(key: string): void {
  cache.delete(key)
}

// ─── 3. Single-flight dedupe ─────────────────────────────────────────────────

const inFlight = new Map<string, Promise<any>>()

/**
 * Wrap an async factory with single-flight semantics.
 * If a request with the same `key` is already in-flight, returns the same Promise.
 */
export function singleFlight<T>(key: string, factory: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key)
  if (existing) return existing as Promise<T>

  const promise = factory().finally(() => {
    inFlight.delete(key)
  })
  inFlight.set(key, promise)
  return promise
}

// ─── 4. Circuit Breaker ───────────────────────────────────────────────────────

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN'

export interface CircuitBreaker {
  state: CircuitState
  failStreak: number
  openedAt: number        // epoch ms when opened
  halfOpenAt: number      // epoch ms when transitioned to HALF_OPEN
  successInHalfOpen: number
}

const CIRCUIT_OPEN_THRESHOLD   = 3        // consecutive failures before OPEN
const CIRCUIT_RESET_MS         = 60_000   // time in OPEN before trying HALF_OPEN
const CIRCUIT_HALF_OPEN_PASS   = 1        // successes in HALF_OPEN before CLOSED

/** Core endpoints that always bypass the circuit breaker */
const CORE_TOOLS = new Set(['sessions_list'])

const breakers = new Map<string, CircuitBreaker>()

function getBreaker(key: string): CircuitBreaker {
  if (!breakers.has(key)) {
    breakers.set(key, { state: 'CLOSED', failStreak: 0, openedAt: 0, halfOpenAt: 0, successInHalfOpen: 0 })
  }
  return breakers.get(key)!
}

/** Returns true if request should be blocked by circuit breaker */
export function circuitIsOpen(key: string, tool?: string): boolean {
  // Core tools always pass
  if (tool && CORE_TOOLS.has(tool)) return false

  const cb = getBreaker(key)
  const now = Date.now()

  if (cb.state === 'CLOSED') return false

  if (cb.state === 'OPEN') {
    if (now - cb.openedAt >= CIRCUIT_RESET_MS) {
      cb.state = 'HALF_OPEN'
      cb.halfOpenAt = now
      cb.successInHalfOpen = 0
      return false   // allow one probe through
    }
    return true      // still blocked
  }

  // HALF_OPEN — allow through (probe)
  return false
}

/** Call after a successful fetch to update circuit state */
export function circuitOnSuccess(key: string): void {
  const cb = getBreaker(key)
  if (cb.state === 'HALF_OPEN') {
    cb.successInHalfOpen++
    if (cb.successInHalfOpen >= CIRCUIT_HALF_OPEN_PASS) {
      cb.state = 'CLOSED'
      cb.failStreak = 0
    }
  } else {
    cb.state = 'CLOSED'
    cb.failStreak = 0
  }
}

/** Call after a failed fetch to update circuit state */
export function circuitOnFailure(key: string): void {
  const cb = getBreaker(key)
  cb.failStreak++
  if (cb.state === 'HALF_OPEN' || cb.failStreak >= CIRCUIT_OPEN_THRESHOLD) {
    cb.state = 'OPEN'
    cb.openedAt = Date.now()
  }
}

/** Get snapshot of all breaker states for UI display */
export function circuitSnapshot(): Array<{ key: string; state: CircuitState; failStreak: number; reopensInMs: number }> {
  return Array.from(breakers.entries()).map(([key, cb]) => ({
    key,
    state: cb.state,
    failStreak: cb.failStreak,
    reopensInMs: cb.state === 'OPEN' ? Math.max(0, CIRCUIT_RESET_MS - (Date.now() - cb.openedAt)) : 0,
  }))
}

// ─── 5. Hardened fetch wrapper ────────────────────────────────────────────────

export type FetchStatus = 'ok' | 'stale' | 'error'

export interface HardenedResult<T> {
  data: T | null
  status: FetchStatus
  staleAgeMs?: number
  error?: Error
  is429?: boolean
  circuitOpen?: boolean
}

/**
 * Hardened fetch: circuit breaker + single-flight + cache fallback.
 * @param key      Cache/dedupe key (e.g. tool name)
 * @param factory  Async function that performs the actual fetch
 * @param tool     Tool name for core-bypass check
 */
export async function hardenedFetch<T>(
  key: string,
  factory: () => Promise<T>,
  tool?: string
): Promise<HardenedResult<T>> {
  // Circuit breaker check — skip non-critical endpoints when open
  if (circuitIsOpen(key, tool)) {
    const cached = cacheGet<T>(key)
    if (cached.hit) {
      return {
        data: cached.data,
        status: 'stale',
        staleAgeMs: cached.stale ? cached.ageMs : 0,
        circuitOpen: true,
      }
    }
    return { data: null, status: 'error', error: new Error('Circuit open — endpoint paused'), circuitOpen: true }
  }

  try {
    const data = await singleFlight(key, factory)
    cacheSet(key, data)
    circuitOnSuccess(key)
    return { data, status: 'ok' }
  } catch (err: any) {
    const msg: string = err?.message ?? ''
    const status: number = err?.status ?? 0
    const is429 = status === 429 || msg.includes('429') || /rate.?limit/i.test(msg)
    const is5xx = status >= 500

    if (is429 || is5xx) {
      circuitOnFailure(key)
      // Return stale cache if available
      const cached = cacheGet<T>(key)
      if (cached.hit) {
        return {
          data: cached.data,
          status: 'stale',
          staleAgeMs: cached.stale ? cached.ageMs : 0,
          error: err,
          is429,
        }
      }
    }

    return { data: null, status: 'error', error: err, is429 }
  }
}
