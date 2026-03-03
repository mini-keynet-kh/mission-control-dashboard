import { seedActivities, seedAgents, seedBlockers, seedKpis, seedProjects, seedTasks } from '../data'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import type { DashboardData, DashboardDataSource } from './types'

class LocalDataSource implements DashboardDataSource {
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
}

class SupabaseDataSource implements DashboardDataSource {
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
}

export const dataSource: DashboardDataSource =
  isSupabaseConfigured && (import.meta.env.VITE_ENABLE_SUPABASE === 'true')
    ? new SupabaseDataSource()
    : new LocalDataSource()
