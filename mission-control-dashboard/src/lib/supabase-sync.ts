/**
 * supabase-sync.ts — Phase 2: Sync audit events + agent state to Supabase
 *
 * Writes are non-blocking — failures logged but don't break the UI.
 * Uses the Supabase client from data-access/client.ts.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js'
import type { AuditEvent } from '../models'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''

let client: SupabaseClient | null = null

function getClient(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_KEY) return null
  if (!client) client = createClient(SUPABASE_URL, SUPABASE_KEY)
  return client
}

/**
 * Write an audit event to the audit_events table.
 * Non-blocking — returns silently on failure.
 */
export async function syncAuditEvent(event: AuditEvent): Promise<void> {
  const sb = getClient()
  if (!sb) return
  try {
    await sb.from('audit_events').insert({
      id: event.id,
      task_id: event.taskId,
      project_id: event.projectId,
      from_status: event.fromStatus,
      to_status: event.toStatus,
      actor: event.actor,
      actor_name: event.actorName,
      ts: event.ts,
      source_channel: event.sourceChannel,
      source_channel_name: event.sourceChannelName,
      source_message_id: event.sourceMessageId,
      source_thread_id: event.sourceThreadId,
      source_event_kind: event.sourceEventKind,
      note: event.note,
      commit_hash: event.commitHash,
    })
  } catch (e) {
    console.warn('[supabase-sync] audit write failed:', e)
  }
}

/**
 * Upsert agent heartbeat state.
 */
export async function syncAgentHeartbeat(agentKey: string, state: string, currentTask?: string): Promise<void> {
  const sb = getClient()
  if (!sb) return
  try {
    await sb.from('agents').upsert({
      id: agentKey,
      agent_key: agentKey,
      name: agentKey,
      state,
      heartbeat_at: new Date().toISOString(),
      current_task: currentTask ?? null,
    }, { onConflict: 'agent_key' })
  } catch (e) {
    console.warn('[supabase-sync] agent heartbeat failed:', e)
  }
}

/**
 * Write an activity to the activities table.
 */
export async function syncActivity(activity: {
  actor: string
  action: string
  context: string
  level: string
  sourceChannel?: string
  sourceMessageId?: string
}): Promise<void> {
  const sb = getClient()
  if (!sb) return
  try {
    await sb.from('activities').insert({
      actor: activity.actor,
      action: activity.action,
      context: activity.context,
      level: activity.level,
      source_channel: activity.sourceChannel,
      source_message_id: activity.sourceMessageId,
      at: new Date().toISOString(),
    })
  } catch (e) {
    console.warn('[supabase-sync] activity write failed:', e)
  }
}

/**
 * Check if Supabase is configured and reachable.
 */
export function isSupabaseSyncEnabled(): boolean {
  return !!(SUPABASE_URL && SUPABASE_KEY)
}
