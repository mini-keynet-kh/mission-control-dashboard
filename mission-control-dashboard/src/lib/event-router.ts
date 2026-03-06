/**
 * event-router.ts — Live Event Router + Gate Engine
 *
 * 1. Event Router: task DONE transitions emit [REVIEW_REQUEST] to #peer-review
 * 2. Gate Engine:  final DONE blocked unless reviewRecord.action === 'PASS'
 * 3. All events written to Discord via proxy — zero seed/static writes
 */

import type { Task, ReviewRecord } from '../models'

// Channel targets
export const CODER_CHANNEL = 'channel:1476954160376315975'

// Dedicated peer-review thread (moved to 1479359157407580194)
// All [REVIEW_REQUEST] packets route here; gate engine waits for verdicts from here only.
export const PEER_REVIEW_THREAD_ID = '1479359157407580194'
export const PEER_REVIEW_CHANNEL =
  (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_PEER_REVIEW_CHANNEL_ID)
    ? `channel:${process.env.NEXT_PUBLIC_PEER_REVIEW_CHANNEL_ID}`
    : `channel:${PEER_REVIEW_THREAD_ID}`

// BFF proxy path
const PROXY = '/api/openclaw/invoke'

async function postMessage(target: string, message: string, threadId?: string): Promise<ProxyResult> {
  try {
    const args: Record<string, unknown> = { channel: 'discord', action: 'send', target, message }
    if (threadId) args.threadId = threadId
    const res = await fetch(PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'message', args }),
    })
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const json = await res.json()
    return { ok: true, messageId: json?.result?.messageId }
  } catch (e: any) {
    return { ok: false, error: e?.message }
  }
}

type ProxyResult = { ok: boolean; messageId?: string; error?: string }

// ─── Gate Engine ─────────────────────────────────────────────────────────────

export type GateResult =
  | { allowed: true }
  | { allowed: false; reason: string; requiredAction?: string }

/**
 * Hard gate: enforce review PASS before final Done transition.
 * Called by moveTask() before applying any Approved → Done transition.
 */
export function checkGate(task: Task, targetStatus: 'Done'): GateResult {
  // Must have a review record
  if (!task.reviewRecord) {
    return {
      allowed: false,
      reason: `Task "${task.title.slice(0, 40)}" requires a reviewer PASS verdict before Done.`,
      requiredAction: 'Await leng PASS verdict in #peer-review',
    }
  }
  // Verdict must be PASS (not CHANGES_REQUIRED)
  if (task.reviewRecord.action !== 'PASS') {
    return {
      allowed: false,
      reason: `Review verdict is ${task.reviewRecord.action} — must be PASS before Done.`,
      requiredAction: 'Address reviewer feedback, then re-submit for review',
    }
  }
  return { allowed: true }
}

/**
 * Determine if a task is stuck in REVIEW_PENDING (Approved without PASS).
 */
export function isReviewPending(task: Task): boolean {
  return task.status === 'Approved' && (!task.reviewRecord || task.reviewRecord.action !== 'PASS')
}

// ─── Event Router ─────────────────────────────────────────────────────────────

export interface ReviewRequestPayload {
  taskId: string
  taskTitle: string
  assignee: string
  projectId: string
  commitHash?: string
  proofUrl?: string
  evidenceSummary?: string
  transitionCount?: number
}

/**
 * Build a structured [REVIEW_REQUEST] message.
 */
export function buildReviewRequest(payload: ReviewRequestPayload): string {
  const lines = [
    `\`[REVIEW_REQUEST]\``,
    `**task:** ${payload.taskTitle.slice(0, 80)}`,
    `**id:** \`${payload.taskId}\``,
    `**assignee:** ${payload.assignee}`,
    `**project:** ${payload.projectId}`,
  ]
  if (payload.commitHash) lines.push(`**commit:** \`${payload.commitHash}\``)
  if (payload.proofUrl) lines.push(`**proof:** ${payload.proofUrl}`)
  if (payload.evidenceSummary) lines.push(`**evidence:** ${payload.evidenceSummary.slice(0, 200)}`)
  if (payload.transitionCount != null) lines.push(`**transitions:** ${payload.transitionCount}`)
  lines.push(`\n_Awaiting **leng** verdict: PASS or CHANGES_REQUIRED_`)
  return lines.join('\n')
}

/**
 * Auto-route: when task transitions to Approved, emit review request.
 * Returns the message ID if posted successfully.
 */
export async function routeToReview(
  task: Task,
  opts: { commitHash?: string; proofUrl?: string; evidenceSummary?: string } = {}
): Promise<{ posted: boolean; messageId?: string; threadId?: string; error?: string }> {
  const msg = buildReviewRequest({
    taskId: task.id,
    taskTitle: task.title,
    assignee: task.assignee,
    projectId: task.projectId,
    commitHash: opts.commitHash ?? task.proofArtifact?.url,
    proofUrl: opts.proofUrl ?? (task.proofArtifact?.kind === 'link' ? task.proofArtifact.url : undefined),
    evidenceSummary: opts.evidenceSummary ?? task.evidenceUrl,
    transitionCount: task.transitionCount,
  })

  // Route to dedicated peer-review thread (1479359157407580194)
  const result = await postMessage(CODER_CHANNEL, msg, PEER_REVIEW_THREAD_ID)
  return {
    posted: result.ok,
    messageId: result.messageId,
    threadId: PEER_REVIEW_THREAD_ID,
    error: result.error,
  }
}

/**
 * Emit DONE announcement to #coder when task is fully closed.
 */
export async function announceDone(
  task: Task,
  reviewer: string,
  opts: { commitHash?: string } = {}
): Promise<void> {
  const msg = [
    `✅ **DONE** — \`${task.id}\``,
    `**${task.title.slice(0, 80)}**`,
    `Completed by **${task.assignee}** · Reviewed by **${reviewer}**`,
    opts.commitHash ? `Commit: \`${opts.commitHash}\`` : '',
  ].filter(Boolean).join('\n')

  await postMessage(CODER_CHANNEL, msg)
}

// ─── Live-only guard ──────────────────────────────────────────────────────────

/**
 * Returns true if the app is in live-only (production) mode.
 * Seed/static data must not be used when this is true.
 */
export function isLiveOnlyMode(): boolean {
  if (typeof process === 'undefined') return false
  if (process.env.NODE_ENV === 'production') return true
  if (process.env.NEXT_PUBLIC_DATA_PROVIDER === 'mock') return false
  if (process.env.NEXT_PUBLIC_DATA_PROVIDER === 'live') return true
  return false  // dev default: allow seed fallback
}
