/**
 * audit-store.ts — Item 5: Event-sourced audit log
 *
 * Every task state transition stores:
 *   - source channel + channel name
 *   - Discord message id / thread id
 *   - event kind (discord_message | api_call | ui_action | heartbeat | gate_pass)
 *   - actor id + name
 *   - ISO timestamp
 *   - optional commit hash / note
 *
 * Ring-buffer in memory (max 1000 events); persists to sessionStorage for
 * page-reload survival (key: mcd:audit).
 */

import type { AuditEvent, TaskStatus } from '../models'

const RING_SIZE = 1000
const STORAGE_KEY = 'mcd:audit'

let _ring: AuditEvent[] = []

// Load from sessionStorage on module init
try {
  const saved = sessionStorage.getItem(STORAGE_KEY)
  if (saved) _ring = JSON.parse(saved).slice(-RING_SIZE)
} catch { /* ignore */ }

let _seq = Date.now()
function nextId() { return `ae-${++_seq}` }

/** Append an audit event. Trims ring if over capacity. */
export function auditAppend(event: Omit<AuditEvent, 'id'>): AuditEvent {
  const full: AuditEvent = { id: nextId(), ...event }
  _ring.push(full)
  if (_ring.length > RING_SIZE) _ring.splice(0, _ring.length - RING_SIZE)
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(_ring)) } catch { /* ignore */ }
  return full
}

/** Emit a task transition audit event. */
export function auditTransition(opts: {
  taskId: string
  projectId: string
  fromStatus: TaskStatus | undefined
  toStatus: TaskStatus
  actor: string
  actorName: string
  sourceChannel?: string
  sourceChannelName?: string
  sourceMessageId?: string
  sourceThreadId?: string
  sourceEventKind?: AuditEvent['sourceEventKind']
  note?: string
  commitHash?: string
}): AuditEvent {
  return auditAppend({
    ...opts,
    ts: new Date().toISOString(),
    sourceEventKind: opts.sourceEventKind ?? 'ui_action',
  })
}

/** Get all events for a task (newest first). */
export function auditForTask(taskId: string): AuditEvent[] {
  return _ring.filter((e) => e.taskId === taskId).reverse()
}

/** Get all events, newest first. */
export function auditAll(): AuditEvent[] {
  return [..._ring].reverse()
}

/** Get events in a time window. */
export function auditRecent(windowMs = 3_600_000): AuditEvent[] {
  const cutoff = Date.now() - windowMs
  return _ring.filter((e) => new Date(e.ts).getTime() > cutoff).reverse()
}

/** Clear audit log (test use). */
export function auditReset(): void {
  _ring = []
  try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
}

// ─── Discord source metadata ──────────────────────────────────────────────────

/** Channel id → human name map */
export const CHANNEL_NAMES: Record<string, string> = {
  'channel:1476954160376315975': '#coder',
  'channel:1477564416747634729': '#resort-tracker',
  'channel:1476954222598815814': '#growth-lab',
  'channel:1476954447413248000': '#ops-monitor',
}

export function channelName(channelId: string): string {
  return CHANNEL_NAMES[channelId] ?? channelId
}

/**
 * Build source metadata from a Discord message context.
 */
export function sourceFromDiscord(opts: {
  channelId: string
  messageId: string
  threadId?: string
}): Pick<AuditEvent, 'sourceChannel' | 'sourceChannelName' | 'sourceMessageId' | 'sourceThreadId' | 'sourceEventKind'> {
  return {
    sourceChannel: opts.channelId,
    sourceChannelName: channelName(opts.channelId),
    sourceMessageId: opts.messageId,
    sourceThreadId: opts.threadId,
    sourceEventKind: 'discord_message',
  }
}
