import { seedActivities, seedAgents, seedBlockers, seedKpis, seedProjects, seedTasks } from '../data'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import type { Activity, TaskStatus } from '../models'
import type { DashboardData, DashboardDataSource } from './types'

const provider = (import.meta.env.VITE_DATA_PROVIDER as string | undefined)?.toLowerCase() || 'openclaw'

const ocBaseUrl = import.meta.env.VITE_OPENCLAW_BASE_URL as string | undefined
const ocToken = import.meta.env.VITE_OPENCLAW_TOKEN as string | undefined

async function ocFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!ocBaseUrl) throw new Error('OpenClaw provider selected but VITE_OPENCLAW_BASE_URL is missing')
  const res = await fetch(`${ocBaseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(ocToken ? { Authorization: `Bearer ${ocToken}` } : {}),
      ...(init?.headers ?? {})
    }
  })
  if (!res.ok) throw new Error(`OpenClaw API ${res.status} at ${path}`)
  return res.json() as Promise<T>
}

class OpenClawDataSource implements DashboardDataSource {
  readonly name = 'openclaw' as const

  async listDashboardData(): Promise<DashboardData> {
    const [projects, tasks, agents, blockers, activities, kpis] = await Promise.all([
      ocFetch<any[]>('/api/mission-control/projects'),
      ocFetch<any[]>('/api/mission-control/tasks'),
      ocFetch<any[]>('/api/mission-control/agents'),
      ocFetch<any[]>('/api/mission-control/blockers'),
      ocFetch<any[]>('/api/mission-control/activities'),
      ocFetch<any[]>('/api/mission-control/kpis')
    ])

    return {
      projects: projects.map((p) => ({
        id: String(p.id),
        name: p.name,
        owner: p.owner,
        status: p.status,
        progressPct: Number(p.progressPct ?? p.progress_pct ?? 0),
        targetDate: p.targetDate ?? p.target_date ?? ''
      })),
      tasks: tasks.map((t) => ({
        id: String(t.id),
        title: t.title,
        projectId: String(t.projectId ?? t.project_id),
        assignee: t.assignee,
        status: t.status,
        priority: t.priority,
        dueAt: t.dueAt ?? t.due_at,
        slaMinutes: Number(t.slaMinutes ?? t.sla_minutes ?? 120),
        createdAt: t.createdAt ?? t.created_at,
        updatedAt: t.updatedAt ?? t.updated_at
      })),
      agents: agents.map((a) => ({
        id: String(a.id),
        name: a.name,
        state: a.state,
        queueDepth: Number(a.queueDepth ?? a.queue_depth ?? 0),
        successRatePct: Number(a.successRatePct ?? a.success_rate_pct ?? 0),
        heartbeatAt: a.heartbeatAt ?? a.heartbeat_at
      })),
      blockers: blockers.map((b) => ({
        id: String(b.id),
        title: b.title,
        severity: b.severity,
        owner: b.owner,
        openedAt: b.openedAt ?? b.opened_at,
        projectId: b.projectId ?? b.project_id,
        resolved: Boolean(b.resolved)
      })),
      activities: activities.map((a) => ({
        id: String(a.id),
        actor: a.actor,
        action: a.action,
        context: a.context,
        at: a.at,
        level: a.level
      })),
      kpis: kpis.map((k) => ({
        id: String(k.id),
        label: k.label,
        value: Number(k.value ?? 0),
        unit: k.unit,
        trend: k.trend,
        target: k.target == null ? undefined : Number(k.target)
      }))
    }
  }

  async updateTaskStatus(taskId: string, status: TaskStatus): Promise<void> {
    await ocFetch(`/api/mission-control/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    })
  }

  async resolveBlocker(blockerId: string): Promise<void> {
    await ocFetch(`/api/mission-control/blockers/${blockerId}/resolve`, { method: 'POST' })
  }

  async appendActivity(input: Omit<Activity, 'id' | 'at'> & { at?: string }): Promise<void> {
    await ocFetch('/api/mission-control/activities', {
      method: 'POST',
      body: JSON.stringify({ ...input, at: input.at ?? new Date().toISOString() })
    })
  }
}

class SupabaseDataSource implements DashboardDataSource {
  readonly name = 'supabase' as const

  async listDashboardData(): Promise<DashboardData> {
    if (!supabase) throw new Error('Supabase client not initialized')

    const [projects, tasks, agents, blockers, activities, kpis] = await Promise.all([
      supabase.from('projects').select('*').order('name'),
      supabase.from('tasks').select('*').order('updated_at', { ascending: false }),
      supabase.from('agents').select('*').order('name'),
      supabase.from('blockers').select('*').order('opened_at', { ascending: false }),
      supabase.from('activities').select('*').order('at', { ascending: false }).limit(100),
      supabase.from('kpis').select('*').order('label')
    ])

    for (const result of [projects, tasks, agents, blockers, activities, kpis]) {
      if (result.error) throw result.error
    }

    return {
      projects: (projects.data ?? []) as any,
      tasks: (tasks.data ?? []) as any,
      agents: (agents.data ?? []) as any,
      blockers: (blockers.data ?? []) as any,
      activities: (activities.data ?? []) as any,
      kpis: (kpis.data ?? []) as any
    }
  }

  async updateTaskStatus(taskId: string, status: TaskStatus): Promise<void> {
    if (!supabase) return
    const { error } = await supabase.from('tasks').update({ status }).eq('id', taskId)
    if (error) throw error
  }

  async resolveBlocker(blockerId: string): Promise<void> {
    if (!supabase) return
    const { error } = await supabase.from('blockers').update({ resolved: true }).eq('id', blockerId)
    if (error) throw error
  }

  async appendActivity(input: Omit<Activity, 'id' | 'at'> & { at?: string }): Promise<void> {
    if (!supabase) return
    const { error } = await supabase.from('activities').insert({ ...input, at: input.at ?? new Date().toISOString() })
    if (error) throw error
  }
}

class MockDataSource implements DashboardDataSource {
  readonly name = 'mock' as const

  async listDashboardData(): Promise<DashboardData> {
    return {
      projects: seedProjects,
      tasks: seedTasks,
      agents: seedAgents,
      blockers: seedBlockers,
      activities: seedActivities,
      kpis: seedKpis
    }
  }

  async updateTaskStatus(): Promise<void> {}
  async resolveBlocker(): Promise<void> {}
  async appendActivity(): Promise<void> {}
}

export const dataSource: DashboardDataSource =
  provider === 'mock'
    ? new MockDataSource()
    : provider === 'supabase' && isSupabaseConfigured
      ? new SupabaseDataSource()
      : new OpenClawDataSource()
