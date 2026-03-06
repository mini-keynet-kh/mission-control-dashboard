/**
 * supabase.ts — Supabase client + persistence helpers for MCD Phase 2
 *
 * Client-side: uses NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY
 * Server-side: uses SUPABASE_SERVICE_ROLE_KEY for writes (via BFF API routes)
 *
 * All reads go through anon key (RLS allows SELECT for all).
 * All writes go through service_role via server-side API routes.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''

let _client: SupabaseClient | null = null

/** Get or create the Supabase client (singleton, browser-safe) */
export function getSupabaseClient(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null
  if (_client) return _client
  _client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  })
  return _client
}

/** Check if Supabase is configured and available */
export function isSupabaseReady(): boolean {
  return !!(SUPABASE_URL && SUPABASE_ANON_KEY)
}

// ─── Type-safe table helpers ──────────────────────────────────────────────────

export type DbProject = {
  id: string; name: string; owner: string; status: string; stage: string;
  progress_pct: number; target_date: string | null; channel_id: string | null;
  open_blockers: number; created_at: string; updated_at: string;
}

export type DbTask = {
  id: string; title: string; project_id: string; assignee: string; status: string;
  priority: string; due_at: string | null; sla_minutes: number;
  evidence_url: string | null; dependency_owner: string | null;
  transition_count: number; checkpoint_count: number;
  review_action: string | null; review_reviewer: string | null;
  review_comment: string | null; review_at: string | null;
  review_source_channel: string | null; review_source_message_id: string | null;
  proof_url: string | null; proof_kind: string | null;
  proof_submitted_at: string | null; proof_submitted_by: string | null;
  created_at: string; updated_at: string;
}

export type DbAgent = {
  id: string; name: string; agent_key: string; role: string; role_label: string | null;
  workspace_path: string | null; state: string; queue_depth: number;
  success_rate_pct: number; heartbeat_at: string | null; current_task: string | null;
  sla_state: string; created_at: string; updated_at: string;
}

export type DbActivity = {
  id: string; actor: string; action: string; context: string | null;
  level: string; evidence_url: string | null;
  source_channel: string | null; source_channel_name: string | null;
  source_message_id: string | null; source_event_kind: string | null;
  created_at: string;
}

export type DbAuditEvent = {
  id: string; task_id: string; project_id: string | null;
  from_status: string | null; to_status: string;
  actor: string; actor_name: string;
  source_channel: string | null; source_channel_name: string | null;
  source_message_id: string | null; source_thread_id: string | null;
  source_event_kind: string | null; note: string | null; commit_hash: string | null;
  created_at: string;
}

// ─── Read helpers (client-side, anon key) ─────────────────────────────────────

export async function fetchProjects(): Promise<DbProject[]> {
  const sb = getSupabaseClient()
  if (!sb) return []
  const { data } = await sb.from('projects').select('*').order('updated_at', { ascending: false })
  return data ?? []
}

export async function fetchTasks(projectId?: string): Promise<DbTask[]> {
  const sb = getSupabaseClient()
  if (!sb) return []
  let q = sb.from('tasks').select('*').order('updated_at', { ascending: false }).limit(100)
  if (projectId) q = q.eq('project_id', projectId)
  const { data } = await q
  return data ?? []
}

export async function fetchAgentsDb(): Promise<DbAgent[]> {
  const sb = getSupabaseClient()
  if (!sb) return []
  const { data } = await sb.from('agents').select('*').order('updated_at', { ascending: false })
  return data ?? []
}

export async function fetchActivities(limit = 80): Promise<DbActivity[]> {
  const sb = getSupabaseClient()
  if (!sb) return []
  const { data } = await sb.from('activities').select('*').order('created_at', { ascending: false }).limit(limit)
  return data ?? []
}

export async function fetchAuditEvents(taskId?: string, limit = 100): Promise<DbAuditEvent[]> {
  const sb = getSupabaseClient()
  if (!sb) return []
  let q = sb.from('audit_events').select('*').order('created_at', { ascending: false }).limit(limit)
  if (taskId) q = q.eq('task_id', taskId)
  const { data } = await q
  return data ?? []
}

// ─── Realtime subscription ────────────────────────────────────────────────────

export type RealtimeCallback = (table: string, event: 'INSERT' | 'UPDATE' | 'DELETE', payload: any) => void

export function subscribeToChanges(tables: string[], callback: RealtimeCallback): () => void {
  const sb = getSupabaseClient()
  if (!sb) return () => {}

  const channel = sb.channel('mcd-realtime')
  for (const table of tables) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
      callback(table, payload.eventType as any, payload.new ?? payload.old)
    })
  }
  channel.subscribe()
  return () => { sb.removeChannel(channel) }
}
