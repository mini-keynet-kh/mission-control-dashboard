import type { Activity, AgentStatus, Blocker, KPI, Project, Task } from '../models'

export interface DashboardData {
  projects: Project[]
  tasks: Task[]
  agents: AgentStatus[]
  blockers: Blocker[]
  activities: Activity[]
  kpis: KPI[]
}

export interface DashboardDataSource {
  listDashboardData(): Promise<DashboardData>
}
