/**
 * reviewer-poller.ts — Item 6: Reviewer integration
 *
 * Polls #coder and #peer-review for leng verdicts:
 *   - Scans for PASS / CHANGES_REQUIRED messages from leng
 *   - Extracts task id from message body
 *   - Fires callback with ReviewRecord + source provenance
 *
 * Uses NORMAL poll class (60s) via gateway — no tight loops.
 */

import type { ReviewRecord, TaskStatus } from '../models'
import { sourceFromDiscord } from './audit-store'

// leng's Discord user id
const LENG_USER_ID = '1479329707907612775'
const LENG_USER_NAME = 'leng'

// Channels to monitor for verdicts
const REVIEW_CHANNELS = [
  { id: 'channel:1476954160376315975', name: '#coder' },
]

const PROXY = '/api/openclaw/invoke'
const POLL_INTERVAL_MS = 60_000  // normal class

// Track last-seen message id per channel to avoid reprocessing
const lastSeenId: Record<string, string> = {}

export interface VerdictEvent {
  taskId: string
  record: ReviewRecord
  source: ReturnType<typeof sourceFromDiscord>
}

export type VerdictCallback = (verdict: VerdictEvent) => void

// ─── Discord read helper ──────────────────────────────────────────────────────

async function readChannel(target: string, limit = 20): Promise<Array<{
  id: string
  content: string
  authorId: string
  authorName: string
  timestamp: string
}>> {
  try {
    const res = await fetch(PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tool: 'message',
        args: { channel: 'discord', action: 'read', target, limit },
      }),
    })
    if (!res.ok) return []
    const json = await res.json()
    const msgs = json?.result?.messages ?? json?.result ?? []
    return Array.isArray(msgs) ? msgs : []
  } catch {
    return []
  }
}

// ─── Verdict parser ───────────────────────────────────────────────────────────

const PASS_RE            = /\b(PASS|LGTM|approved)\b/i
const CHANGES_RE         = /\b(CHANGES_REQUIRED|changes required|needs changes|reject|rework)\b/i
const TASK_ID_RE         = /(?:task[:\s#]*)([a-z0-9_-]{2,30})/i
const REVIEW_REQUEST_RE  = /\[REVIEW_REQUEST\]/i
const COMMIT_RE          = /(?:commit|hash)[:\s`]*([a-f0-9]{7,40})/i

interface ParsedVerdict {
  action: 'PASS' | 'CHANGES_REQUIRED'
  taskId: string
  comment: string
  commitHash?: string
}

function parseVerdict(content: string): ParsedVerdict | null {
  const isPass    = PASS_RE.test(content)
  const isChanges = CHANGES_RE.test(content)
  if (!isPass && !isChanges) return null

  const taskMatch   = TASK_ID_RE.exec(content)
  const commitMatch = COMMIT_RE.exec(content)
  if (!taskMatch) return null

  return {
    action: isPass ? 'PASS' : 'CHANGES_REQUIRED',
    taskId: taskMatch[1],
    comment: content.slice(0, 200),
    commitHash: commitMatch?.[1],
  }
}

// ─── Poller ───────────────────────────────────────────────────────────────────

let _running = false
let _timerId: ReturnType<typeof setTimeout> | undefined
let _callbacks: VerdictCallback[] = []

async function pollOnce(): Promise<void> {
  for (const ch of REVIEW_CHANNELS) {
    const msgs = await readChannel(ch.id, 20)
    for (const msg of msgs) {
      // Skip messages before last-seen
      if (lastSeenId[ch.id] && msg.id <= lastSeenId[ch.id]) continue

      // Update last-seen to latest message
      if (!lastSeenId[ch.id] || msg.id > lastSeenId[ch.id]) {
        lastSeenId[ch.id] = msg.id
      }

      // Only process messages from leng
      const isLeng =
        msg.authorId === LENG_USER_ID ||
        (msg.authorName ?? '').toLowerCase().includes(LENG_USER_NAME)

      if (!isLeng) continue

      // Don't process if it's leng posting a [REVIEW_REQUEST] (that's heng)
      if (REVIEW_REQUEST_RE.test(msg.content)) continue

      const parsed = parseVerdict(msg.content)
      if (!parsed) continue

      const record: ReviewRecord = {
        action: parsed.action,
        reviewer: LENG_USER_NAME,
        reviewerId: LENG_USER_ID,
        comment: parsed.comment,
        reviewedAt: msg.timestamp ?? new Date().toISOString(),
        sourceChannel: ch.id,
        sourceChannelName: ch.name,
        sourceMessageId: msg.id,
      }

      const source = sourceFromDiscord({ channelId: ch.id, messageId: msg.id })

      const event: VerdictEvent = {
        taskId: parsed.taskId,
        record,
        source,
      }

      _callbacks.forEach((cb) => {
        try { cb(event) } catch { /* non-blocking */ }
      })
    }
  }
}

function scheduleNext() {
  _timerId = setTimeout(async () => {
    if (!_running) return
    await pollOnce()
    if (_running) scheduleNext()
  }, POLL_INTERVAL_MS)
}

/** Start the reviewer poller. Returns stop function. */
export function startReviewerPoller(onVerdict: VerdictCallback): () => void {
  if (!_callbacks.includes(onVerdict)) _callbacks.push(onVerdict)
  if (!_running) {
    _running = true
    pollOnce().then(() => { if (_running) scheduleNext() })
  }
  return () => {
    _callbacks = _callbacks.filter((cb) => cb !== onVerdict)
    if (_callbacks.length === 0) {
      _running = false
      if (_timerId != null) clearTimeout(_timerId)
    }
  }
}

/** Force an immediate poll (for manual re-check). */
export async function forceReviewerPoll(): Promise<void> {
  await pollOnce()
}
