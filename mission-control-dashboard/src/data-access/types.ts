import type { Activity, AgentStatus, Blocker, KPI, Milestone, PortfolioHealth, Project, Task, TaskStatus } from '../models'

export interface DashboardData {
  /** True when data was served from stale cache due to 429/5xx */
  stale?: boolean
  staleAgeMs?: number
  /** Circuit breaker snapshot for non-critical endpoints */
  circuitOpenCount?: number
  gatewayStatus?: 'healthy' | 'degraded' | 'recovering'
  projects: Project[]
  tasks: Task[]
  agents: AgentStatus[]
  blockers: Blocker[]
  activities: Activity[]
  kpis: KPI[]
  milestones: Milestone[]
  portfolioHealth: PortfolioHealth
}

export interface DashboardDataSource {
  readonly name: 'openclaw' | 'supabase' | 'mock'
  listDashboardData(): Promise<DashboardData>
  updateTaskStatus(taskId: string, status: TaskStatus): Promise<void>
  resolveBlocker(blockerId: string): Promise<void>
  appendActivity(input: Omit<Activity, 'id' | 'at'> & { at?: string }): Promise<void>
}
