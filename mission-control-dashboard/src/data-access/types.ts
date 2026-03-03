import type { Activity, AgentStatus, Blocker, KPI, Project, Task, TaskStatus } from '../models'

export interface DashboardData {
  projects: Project[]
  tasks: Task[]
  agents: AgentStatus[]
  blockers: Blocker[]
  activities: Activity[]
  kpis: KPI[]
}

export interface DashboardDataSource {
  readonly name: 'openclaw' | 'supabase' | 'mock'
  listDashboardData(): Promise<DashboardData>
  updateTaskStatus(taskId: string, status: TaskStatus): Promise<void>
  resolveBlocker(blockerId: string): Promise<void>
  appendActivity(input: Omit<Activity, 'id' | 'at'> & { at?: string }): Promise<void>
}
