/**
 * gateway-metrics.ts — Observability layer for Unified Request Gateway
 *
 * Provides:
 *   1. Ring-buffer based metrics (req/min, 429 count, breaker opens, cache hit ratio)
 *   2. Structured event log for 429 / retry / breaker transitions
 *   3. Cross-panel request coalesce verification (single-flight audit)
 */

// ─── Event types ─────────────────────────────────────────────────────────────

export type MetricEventKind =
  | '429'              // rate limited
  | 'retry'            // retry attempt
  | 'breaker:open'     // circuit opened
  | 'breaker:probe'    // half-open probe sent
  | 'breaker:close'    // circuit closed after gradual recovery
  | 'cache:hit'        // served from cache (fresh)
  | 'cache:stale'      // served from stale cache
  | 'cache:miss'       // no cache, fetch required
  | 'dedup'            // request coalesced (single-flight join)
  | 'budget:reject'    // request rejected by budget cap
  | 'success'          // fetch succeeded
  | 'error'            // non-429 error

export interface MetricEvent {
  ts: number           // epoch ms
  kind: MetricEventKind
  key: string          // gateway key
  detail?: string
}

// ─── Ring buffer ──────────────────────────────────────────────────────────────

const RING_SIZE = 500        // keep last 500 events (in-memory, ~50KB max)
const RATE_WINDOW_MS = 60_000  // 1-minute window for req/min

class MetricsCollector {
  private ring: MetricEvent[] = []
  private ptr = 0
  private total = 0

  emit(kind: MetricEventKind, key: string, detail?: string): void {
    const event: MetricEvent = { ts: Date.now(), kind, key, detail }
    if (this.ring.length < RING_SIZE) {
      this.ring.push(event)
    } else {
      this.ring[this.ptr] = event
      this.ptr = (this.ptr + 1) % RING_SIZE
    }
    this.total++

    // Structured console log for 429 / breaker / retry events
    if (kind === '429' || kind.startsWith('breaker') || kind === 'retry' || kind === 'error') {
      const label = `[GW:${kind.toUpperCase()}]`
      const ts = new Date(event.ts).toISOString().slice(11, 23)
      const parts = [`${ts} ${label} ${key}`]
      if (detail) parts.push(`| ${detail}`)
      console.warn(parts.join(' '))
    }
  }

  /** All events sorted newest-first */
  events(): MetricEvent[] {
    return [...this.ring].sort((a, b) => b.ts - a.ts)
  }

  /** Events within the last N ms */
  recent(windowMs = RATE_WINDOW_MS): MetricEvent[] {
    const cutoff = Date.now() - windowMs
    return this.ring.filter((e) => e.ts >= cutoff)
  }

  /** Compute derived metrics */
  compute(): GatewayMetrics {
    const window = this.recent(RATE_WINDOW_MS)
    const all = this.ring

    const reqPerMin = window.filter((e) => ['success', '429', 'error'].includes(e.kind)).length
    const count429  = all.filter((e) => e.kind === '429').length
    const breakerOpens = all.filter((e) => e.kind === 'breaker:open').length
    const cacheHits = all.filter((e) => e.kind === 'cache:hit' || e.kind === 'cache:stale').length
    const cacheMisses = all.filter((e) => e.kind === 'cache:miss').length
    const hitRatio = cacheHits + cacheMisses > 0 ? Math.round(cacheHits / (cacheHits + cacheMisses) * 100) : 0
    const dedupSaved = all.filter((e) => e.kind === 'dedup').length
    const budgetRejects = all.filter((e) => e.kind === 'budget:reject').length
    const successCount = all.filter((e) => e.kind === 'success').length
    const errorCount = all.filter((e) => e.kind === 'error').length

    return {
      reqPerMin,
      count429,
      breakerOpens,
      cacheHitRatio: hitRatio,
      cacheHits,
      cacheMisses,
      dedupSaved,
      budgetRejects,
      successCount,
      errorCount,
      totalEvents: this.total,
      recentEvents: window.slice(0, 20),
    }
  }

  reset(): void {
    this.ring = []; this.ptr = 0; this.total = 0
  }
}

export interface GatewayMetrics {
  reqPerMin: number
  count429: number
  breakerOpens: number
  cacheHitRatio: number    // 0-100
  cacheHits: number
  cacheMisses: number
  dedupSaved: number
  budgetRejects: number
  successCount: number
  errorCount: number
  totalEvents: number
  recentEvents: MetricEvent[]
}

export const metrics = new MetricsCollector()
