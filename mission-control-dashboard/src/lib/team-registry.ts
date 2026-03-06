/**
 * Team Registry — P1
 * Source of truth for all agents: roles, workspaces, channels, tools, escalation.
 * Enriched at runtime with live session data from OpenClaw.
 */

import type { AgentStatus, TeamMember } from '../models'

// Static registry — ground truth
export const TEAM_REGISTRY_STATIC: Omit<TeamMember, 'status' | 'lastCheckpoint' | 'currentTask' | 'heartbeatAt' | 'missedCheckpoints'>[] = [
  {
    id: 'build-forge',
    name: '🔨 build-forge',
    agentKey: 'build-forge',
    role: 'build',
    roleLabel: 'Senior Build Agent',
    workspacePath: '/Users/ipheas/.openclaw/workspace/agents/build-forge',
    ownedChannels: ['#coder', '#resort-tracker'],
    toolProfile: ['exec', 'write', 'read', 'edit', 'browser', 'sessions_spawn', 'message'],
    escalationPath: 'main (manager)',
  },
  {
    id: 'main',
    name: '🎯 main (manager)',
    agentKey: 'main',
    role: 'manager',
    roleLabel: 'Operations Manager',
    workspacePath: '/Users/ipheas/.openclaw/workspace',
    ownedChannels: ['#mission-control', '#ops-monitor', '#coder', '#resort-tracker', '#growth-lab'],
    toolProfile: ['sessions_list', 'sessions_send', 'sessions_spawn', 'message', 'subagents'],
    escalationPath: 'Ly (owner)',
  },
  {
    id: 'ops-monitor',
    name: '📡 ops-monitor',
    agentKey: 'ops-monitor',
    role: 'ops',
    roleLabel: 'Ops Monitor Agent',
    workspacePath: '/Users/ipheas/.openclaw/workspace/agents/ops-monitor',
    ownedChannels: ['#ops-monitor'],
    toolProfile: ['sessions_list', 'message', 'web_search'],
    escalationPath: 'main (manager)',
  },
  {
    id: 'growth-lab',
    name: '🌱 growth-lab',
    agentKey: 'growth-lab',
    role: 'growth',
    roleLabel: 'Growth & Analytics Agent',
    workspacePath: '/Users/ipheas/.openclaw/workspace/agents/growth-lab',
    ownedChannels: ['#growth-lab'],
    toolProfile: ['web_search', 'web_fetch', 'browser', 'message'],
    escalationPath: 'main (manager)',
  },
  {
    id: 'leng',
    name: '🔍 leng (reviewer)',
    agentKey: 'leng',
    role: 'analyst' as const,
    roleLabel: 'Peer Reviewer',
    workspacePath: '/Users/ipheas/.openclaw/workspaces/leng',
    ownedChannels: ['#coder'],
    toolProfile: ['review', 'discord', 'message'],
    escalationPath: 'main (manager)',
  },
]

/**
 * Merge static registry with live agent session data.
 * Safe merge: static entries are always present; live data enriches but never removes.
 */
export function buildTeamRegistry(liveAgents: AgentStatus[]): TeamMember[] {
  return TEAM_REGISTRY_STATIC.map((static_) => {
    const live = liveAgents.find((a) =>
      a.name.toLowerCase().includes(static_.agentKey) ||
      a.id.toLowerCase().includes(static_.agentKey)
    )
    return {
      ...static_,
      status: live?.state ?? 'Offline',
      currentTask: live?.currentTask,
      heartbeatAt: live?.heartbeatAt,
      lastCheckpoint: live?.lastUpdateAt ?? live?.heartbeatAt,
      missedCheckpoints: live?.missedCheckpoints ?? 0,
    }
  })
}
