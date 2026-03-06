/**
 * sync-loop.ts — Item 4: Real-time sync loop with stratified poll intervals
 *
 * Classes:
 *   critical  → 10–15s  (agent heartbeat, sessions_list)
 *   normal    → 60s     (task panels, channel reads)
 *   heavy     → 180–300s (audit log, policy, docs)
 *
 * Stale-cache + countdown preserved on 429/5xx.
 * All intervals route through RequestGateway.
 */

import { gateway } from './gateway'

export type SyncClass = 'critical' | 'normal' | 'heavy'

// Canonical poll intervals — source of truth for all callers
export const SYNC_INTERVALS_MS: Record<SyncClass, { base: number; max: number }> = {
  critical: { base: 12_000,  max: 15_000  },
  normal:   { base: 60_000,  max: 90_000  },
  heavy:    { base: 180_000, max: 300_000 },
}

export interface SyncLoopHandle {
  stop: () => void
  forceRefresh: () => void
}

export interface SyncLoopOptions {
  onSuccess?: (data: unknown, elapsed: number) => void
  onError?: (err: unknown, is429: boolean) => void
  onCountdown?: (remaining: number) => void
}

/**
 * Create a sync loop for a given key + class.
 * Uses gateway.nextPollMs() for adaptive backoff, constrained by class bounds.
 */
export function createSyncLoop(
  key: string,
  cls: SyncClass,
  fetcher: () => Promise<unknown>,
  opts: SyncLoopOptions = {}
): SyncLoopHandle {
  const { base, max } = SYNC_INTERVALS_MS[cls]
  let stopped = false
  let timerId: ReturnType<typeof setTimeout> | undefined
  let countdownId: ReturnType<typeof setInterval> | undefined
  let nextFireAt = 0

  function clearTimers() {
    if (timerId != null) clearTimeout(timerId)
    if (countdownId != null) clearInterval(countdownId)
  }

  function startCountdown(targetMs: number) {
    clearInterval(countdownId!)
    nextFireAt = Date.now() + targetMs
    countdownId = setInterval(() => {
      const rem = Math.max(0, Math.round((nextFireAt - Date.now()) / 1000))
      opts.onCountdown?.(rem)
    }, 1000)
  }

  async function tick() {
    if (stopped) return
    const t0 = Date.now()
    try {
      const data = await fetcher()
      opts.onSuccess?.(data, Date.now() - t0)
      // Adaptive: use gateway next, clamped to class bounds
      const adaptive = gateway.nextPollMs(key, cls as 'critical' | 'normal' | 'heavy')
      const delay = Math.max(base, Math.min(adaptive, max))
      startCountdown(delay)
      timerId = setTimeout(tick, delay)
    } catch (e: any) {
      const is429 =
        e?.status === 429 ||
        (typeof e?.message === 'string' && /429|rate.?limit/i.test(e.message))
      opts.onError?.(e, is429)
      // On 429/5xx: use gateway's backoff (heavier), still bounded by max
      const backoff = gateway.nextPollMs(key, cls as 'critical' | 'normal' | 'heavy')
      const delay = Math.max(base * 2, Math.min(backoff, max * 2))
      startCountdown(delay)
      timerId = setTimeout(tick, delay)
    }
  }

  // First tick immediately
  tick()

  return {
    stop() {
      stopped = true
      clearTimers()
    },
    forceRefresh() {
      clearTimers()
      tick()
    },
  }
}

/**
 * Stale-cache countdown state — used by UI to display "stale data from Xs ago"
 */
export interface StaleState {
  isStale: boolean
  lastSuccessTs: number   // ms epoch
  staleSec: () => number  // live compute
}

export function makeStaleState(lastSuccessTs: number): StaleState {
  return {
    isStale: true,
    lastSuccessTs,
    staleSec: () => Math.round((Date.now() - lastSuccessTs) / 1000),
  }
}
