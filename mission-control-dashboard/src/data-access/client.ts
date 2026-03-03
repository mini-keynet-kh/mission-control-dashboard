import { seedActivities, seedAgents, seedBlockers, seedKpis, seedProjects, seedTasks } from '../data'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import type { Activity, Blocker, Project, Task, TaskStatus } from '../models'
import type { DashboardData, DashboardDataSource } from './types'

const provider = (import.meta.env.VITE_DATA_PROVIDER as string | undefined)?.toLowerCase() || 'openclaw'

const ocBaseUrl = (import.meta.env.VITE_OPENCLAW_BASE_URL as string | undefined) || 'http://127.0.0.1:18789'
const ocToolsPath = (import.meta.env.VITE_OPENCLAW_TOOLS_PATH as string | undefined) || '/tools/invoke'

// Intentionally NOT VITE_ prefixed. Should be injected by BFF/proxy in production.
const gatewayToken = (globalThis as any).__OPENCLAW_GATEWAY_TOKEN__ as string | undefined

type InvokeBody = { tool: string; args?: Record<string, any> }

function unwrapToolResult<T>(raw: any): T {
  if (raw == null) return raw as T
  if (raw.result != null) return raw.result as T
  if (raw.data != null) return raw.data as T
  return raw as T
}

async function ocInvoke<T>(tool: string, args: Record<string, any> = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (gatewayToken) headers.Authorization = `Bearer ${gatewayToken}`

  const res = await fetch(`${ocBaseUrl}${ocToolsPath}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ tool, args } satisfies InvokeBody)
  })

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error('OpenClaw auth error (401/403). Provide gateway token via secure proxy/session.')
    }
    if (res.status === 404) {
      throw new Error(`OpenClaw invoke path not found: ${ocToolsPath}`)
    }
    if (res.status === 429) {
      throw new Error('OpenClaw rate limited (429). Retry with backoff.')
    }
    throw new Error(`OpenClaw API error ${res.status}`)
  }

  const json = await res.json()
  return unwrapToolResult<T>(json)
}

function asArray<T>(v: any): T[] {
  if (Array.isArray(v)) return v as T[]
  if (Array.isArray(v?.messages)) return v.messages as T[]
  if (Array.isArray(v?.sessions)) return v.sessions as T[]
  if (Array.isArray(v?.items)) return v.items as T[]
  return []
}

function deriveTasksAndBlockersFromMessages(messages: any[]): { tasks: Task[]; blockers: Blocker[]; activities: Activity[] } {
  const tasks: Task[] = []
  const blockers: Blocker[] = []
  const activities: Activity[] = []

  const nowIso = new Date().toISOString()

  messages.forEach((m, idx) => {
    const text = String(m?.content ?? m?.text ?? m?.message ?? '').trim()
    if (!text) return
    const ts = m?.timestamp ?? m?.createdAt ?? nowIso

    activities.push({
      id: `act-${idx}-${ts}`,
      actor: String(m?.author ?? m?.sender ?? m?.username ?? 'openclaw'),
      action: 'Message',
      context: text.slice(0, 140),
      at: ts,
      level: /blocked|error|fail/i.test(text) ? 'warn' : 'info'
    })

    if (/\bSTART\b/i.test(text) || /in progress/i.test(text)) {
      tasks.push({
        id: `task-${idx}`,
        title: text.slice(0, 72),
        projectId: 'p2',
        assignee: String(m?.author ?? 'agent'),
        status: 'In Progress',
        priority: 'P1',
        dueAt: nowIso,
        slaMinutes: 180,
        createdAt: ts,
        updatedAt: ts
      })
    }

    if (/\bDONE\b/i.test(text)) {
      tasks.push({
        id: `task-done-${idx}`,
        title: text.slice(0, 72),
        projectId: 'p2',
        assignee: String(m?.author ?? 'agent'),
        status: 'Done',
        priority: 'P2',
        dueAt: nowIso,
        slaMinutes: 180,
        createdAt: ts,
        updatedAt: ts
      })
    }

    if (/\bBLOCKED\b/i.test(text)) {
      blockers.push({
        id: `blk-${idx}`,
        title: text.slice(0, 96),
        severity: 'High',
        owner: String(m?.author ?? 'unknown'),
        openedAt: ts,
        projectId: 'p2',
        resolved: false
      })
    }
  })

  return { tasks, blockers, activities }
}

class OpenClawDataSource implements DashboardDataSource {
  readonly name = 'openclaw' as const

  async listDashboardData(): Promise<DashboardData> {
    const [sessionsRaw, coderMessagesRaw, pinsRaw] = await Promise.all([
      ocInvoke<any>('sessions_list', { kinds: ['group', 'direct'], limit: 100, messageLimit: 1 }),
      ocInvoke<any>('message', {
        channel: 'discord',
        action: 'read',
        target: 'channel:1476954160376315975',
        limit: 80
      }),
      ocInvoke<any>('message', {
        channel: 'discord',
        action: 'list-pins',
        target: 'channel:1476954160376315975'
      })
    ])

    const sessions = asArray<any>(sessionsRaw)
    const messages = asArray<any>(coderMessagesRaw)
    const pins = asArray<any>(pinsRaw)

    const derived = deriveTasksAndBlockersFromMessages(messages)

    const projects: Project[] = seedProjects.map((p) => {
      if (p.id !== 'p2') return p
      return {
        ...p,
        progressPct: Math.min(98, 35 + derived.tasks.filter((t) => t.status === 'Done').length * 8)
      }
    })

    const agents = sessions.length
      ? sessions.slice(0, 30).map((s: any, i: number) => ({
          id: String(s.key ?? s.sessionId ?? `s-${i}`),
          name: String(s.displayName ?? s.key ?? `agent-${i}`),
          state: s.abortedLastRun ? 'Blocked' : 'Running',
          queueDepth: Number(s.contextTokens ? Math.round(Number(s.contextTokens) / 50000) : 1),
          successRatePct: s.abortedLastRun ? 70 : 92,
          heartbeatAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : new Date().toISOString()
        }))
      : seedAgents

    const blockers = [
      ...derived.blockers,
      ...pins.slice(0, 5).map((p: any, i: number) => ({
        id: `pin-${i}`,
        title: `Pinned: ${String(p?.content ?? p?.text ?? 'in-progress checkpoint').slice(0, 80)}`,
        severity: 'Medium' as const,
        owner: String(p?.author ?? 'manager'),
        openedAt: p?.timestamp ?? new Date().toISOString(),
        projectId: 'p2',
        resolved: false
      }))
    ]

    const doneCount = derived.tasks.filter((t) => t.status === 'Done').length
    const blockedCount = blockers.filter((b) => !b.resolved).length

    const kpis = [
      { id: 'k1', label: 'Live Sessions', value: agents.length, trend: 'up' as const, target: 8 },
      { id: 'k2', label: 'Open Blockers', value: blockedCount, trend: blockedCount > 2 ? 'up' : 'flat' as const, target: 0 },
      { id: 'k3', label: 'Done Updates', value: doneCount, trend: 'up' as const, target: 10 },
      { id: 'k4', label: 'Recent Activity', value: derived.activities.length, trend: 'flat' as const, target: 50 }
    ]

    return {
      projects,
      tasks: derived.tasks.length ? derived.tasks : seedTasks,
      agents,
      blockers: blockers.length ? blockers : seedBlockers,
      activities: derived.activities.length ? derived.activities : seedActivities,
      kpis
    }
  }

  async updateTaskStatus(taskId: string, status: TaskStatus): Promise<void> {
    await ocInvoke('message', {
      channel: 'discord',
      action: 'send',
      target: 'channel:1476954160376315975',
      message: `TASK_UPDATE id=${taskId} status=${status}`
    })
  }

  async resolveBlocker(blockerId: string): Promise<void> {
    await ocInvoke('message', {
      channel: 'discord',
      action: 'send',
      target: 'channel:1476954160376315975',
      message: `BLOCKER_RESOLVED id=${blockerId}`
    })
  }

  async appendActivity(input: Omit<Activity, 'id' | 'at'> & { at?: string }): Promise<void> {
    await ocInvoke('message', {
      channel: 'discord',
      action: 'send',
      target: 'channel:1476954160376315975',
      message: `ACTIVITY actor=${input.actor} action=${input.action} context=${input.context}`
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
