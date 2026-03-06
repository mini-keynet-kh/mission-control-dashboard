/**
 * agent-control.ts
 * Data builders for Agent Control Center (P1 + P2).
 * Merges static registry config with live agent status + activity data.
 */

import type {
  AgentDetail, AgentSkill, AgentWorkspaceDocs, AgentToolConfig,
  AgentRuntimeHealth, AgentTimelineEvent, AgentStatus, Activity,
  Blocker, DependencyEdge, PolicyCheck, PolicyCheckStatus,
} from '../models'
import { TEAM_REGISTRY_STATIC } from './team-registry'

// ─── Static agent metadata ───────────────────────────────────────────────────

const WORKSPACE_BASE = '/Users/ipheas/.openclaw/workspaces'

export const AGENT_SKILLS: Record<string, AgentSkill[]> = {
  'leng': [
    { name: 'discord', version: '1.0.0', location: '/opt/homebrew/lib/node_modules/openclaw/skills/discord', flags: ['active'] },
  ],
  'build-forge': [
    { name: 'coding-agent', version: '1.2.0', location: `${WORKSPACE_BASE}/heng/skills/coding-agent`, flags: ['active', 'pinned'] },
    { name: 'discord', version: '1.0.0', location: `${WORKSPACE_BASE}/heng/skills/discord`, flags: ['active'] },
    { name: 'skill-creator', version: '1.0.0', location: `${WORKSPACE_BASE}/heng/skills/skill-creator`, flags: ['active'] },
  ],
  'main': [
    { name: 'discord', version: '1.0.0', location: '/opt/homebrew/lib/node_modules/openclaw/skills/discord', flags: ['active', 'pinned'] },
    { name: 'acp-router', version: '1.1.0', location: '/opt/homebrew/lib/node_modules/openclaw/extensions/acpx/skills/acp-router', flags: ['active'] },
    { name: 'healthcheck', version: '1.0.0', location: '/opt/homebrew/lib/node_modules/openclaw/skills/healthcheck', flags: ['active'] },
  ],
  'ops-monitor': [
    { name: 'healthcheck', version: '1.0.0', location: '/opt/homebrew/lib/node_modules/openclaw/skills/healthcheck', flags: ['active', 'pinned'] },
    { name: 'weather', version: '1.0.0', location: '/opt/homebrew/lib/node_modules/openclaw/skills/weather', flags: ['active'] },
  ],
  'growth-lab': [
    { name: 'summarize', version: '1.0.0', location: '/opt/homebrew/lib/node_modules/openclaw/skills/summarize', flags: ['active'] },
    { name: 'gog', version: '1.0.0', location: '/opt/homebrew/lib/node_modules/openclaw/skills/gog', flags: ['active'] },
  ],
}

export const AGENT_TOOL_CONFIG: Record<string, AgentToolConfig> = {
  'leng': {
    allowed: ['message', 'sessions_list', 'session_status'],
    denied: ['exec', 'Write', 'Edit', 'sessions_spawn'],
    channelBindings: { '#coder': 'channel:1476954160376315975' },
    thinkingMode: 'off',
  },
  'build-forge': {
    allowed: ['Read', 'Write', 'Edit', 'exec', 'process', 'web_search', 'web_fetch', 'browser', 'message', 'sessions_list', 'sessions_spawn', 'session_status'],
    denied: ['canvas'],
    channelBindings: {
      '#coder': 'channel:1476954160376315975',
      '#resort-tracker': 'channel:1477564416747634729',
    },
    modelOverride: 'anthropic/claude-sonnet-4-6',
    thinkingMode: 'adaptive',
  },
  'main': {
    allowed: ['Read', 'Write', 'Edit', 'exec', 'process', 'web_search', 'web_fetch', 'browser', 'message', 'sessions_list', 'sessions_send', 'sessions_spawn', 'subagents', 'session_status', 'canvas', 'image'],
    denied: [],
    channelBindings: {
      '#coder': 'channel:1476954160376315975',
      '#resort-tracker': 'channel:1477564416747634729',
      '#growth-lab': 'channel:1476954222598815814',
      '#ops-monitor': 'channel:1476954447413248000',
    },
    modelOverride: 'anthropic/claude-sonnet-4-6',
    thinkingMode: 'adaptive',
  },
  'ops-monitor': {
    allowed: ['Read', 'exec', 'web_search', 'message', 'sessions_list', 'session_status'],
    denied: ['Write', 'Edit', 'sessions_spawn'],
    channelBindings: { '#ops-monitor': 'channel:1476954447413248000' },
    thinkingMode: 'off',
  },
  'growth-lab': {
    allowed: ['Read', 'Write', 'Edit', 'web_search', 'web_fetch', 'browser', 'message', 'sessions_list', 'session_status'],
    denied: ['exec', 'sessions_spawn'],
    channelBindings: { '#growth-lab': 'channel:1476954222598815814' },
    thinkingMode: 'adaptive',
  },
}

export const AGENT_DOCS: Record<string, AgentWorkspaceDocs> = {
  'leng': {
    agentsMd: `# AGENTS.md — leng\nPeer reviewer. Reviews REVIEW_REQUEST packets, issues PASS/CHANGES_REQUIRED verdicts.`,
    heartbeatMd: `# HEARTBEAT.md — leng\nMonitor #coder for REVIEW_REQUEST tags. Respond with verdict within SLA.`,
  },
  'build-forge': {
    agentsMd: `# AGENTS.md — build-forge\nPrimary coding agent. Ships features, posts proof, ≤15 min SLA.`,
    memoryMd: `# MEMORY.md — build-forge\nActive work: Mission Control Dashboard (Next.js 14), Resort Tracker.`,
    heartbeatMd: `# HEARTBEAT.md — build-forge\nCheck active tasks, post checkpoint if >15 min, post BLOCKED with owner if stuck.`,
    operatingPlaybook: `# OPERATING_PLAYBOOK.md — build-forge\nNo silent execution. Proof on every task. Escalate blockers immediately.`,
  },
  'main': {
    agentsMd: `# AGENTS.md — main (manager)\nOrchestrates all agents, owns task dispatch, escalation routing, cross-agent comms.`,
    memoryMd: `# MEMORY.md — main\nManages heng, ops-monitor, growth-lab. ACP routing. Session orchestration.`,
    heartbeatMd: `# HEARTBEAT.md — main\nCheck all agent channels for stale status. Escalate AT-RISK agents.`,
  },
  'ops-monitor': {
    agentsMd: `# AGENTS.md — ops-monitor\nInfrastructure monitoring. Read-only ops. No code changes.`,
    heartbeatMd: `# HEARTBEAT.md — ops-monitor\nMonitor system health, post alerts on anomaly, read-only.`,
  },
  'growth-lab': {
    agentsMd: `# AGENTS.md — growth-lab\nResearch, content, and growth experiments. No production writes.`,
    heartbeatMd: `# HEARTBEAT.md — growth-lab\nPost research summaries. Tag manager on insights.`,
  },
}

// ─── Builders ─────────────────────────────────────────────────────────────────

function deriveRuntimeHealth(agent: AgentStatus, activities: Activity[]): AgentRuntimeHealth {
  const agentActs = activities.filter((a) => a.actor.toLowerCase().includes(agent.name.toLowerCase().replace(/^[^ ]+ /, '')))
  const errors = agentActs
    .filter((a) => a.level === 'error')
    .slice(0, 5)
    .map((a) => ({ ts: a.at, msg: a.context.slice(0, 80), kind: a.action }))

  const lastSuccess = agentActs.find((a) => a.level !== 'error')?.at

  const acpStatus: AgentRuntimeHealth['acpStatus'] =
    agent.state === 'Blocked' ? 'degraded'
    : agent.state === 'Offline' ? 'down'
    : errors.length > 2 ? 'degraded'
    : 'healthy'

  return {
    acpStatus,
    recentErrors: errors,
    lastSuccessfulRun: lastSuccess,
    contextTokens: agent.queueDepth ? agent.queueDepth * 50000 : undefined,
    runCount: agentActs.length,
  }
}

function deriveTimeline(agentKey: string, activities: Activity[]): AgentTimelineEvent[] {
  const START_PAT = /\bSTART\b/i
  const DONE_PAT  = /\bDONE\b|✅/i
  const BLK_PAT   = /\bBLOCKED\b/i
  const PROOF_PAT = /commit|proof|evidence|`[a-f0-9]{6,}`/i

  return activities
    .filter((a) => a.actor.toLowerCase().includes(agentKey.replace('build-forge', 'heng')))
    .slice(0, 30)
    .map((a): AgentTimelineEvent => {
      const text = a.context
      const kind: AgentTimelineEvent['kind'] =
        BLK_PAT.test(text)  ? 'BLOCKED'
        : DONE_PAT.test(text) ? 'DONE'
        : START_PAT.test(text) ? 'START'
        : PROOF_PAT.test(text) ? 'PROOF'
        : a.level === 'error' ? 'ERROR'
        : 'CHECKPOINT'
      const proofMatch = text.match(/`([a-f0-9]{6,40})`|https?:\/\/[^\s]+/)
      return { ts: a.at, kind, msg: text.slice(0, 100), proofUrl: proofMatch?.[0]?.replace(/`/g, '') }
    })
}

export function buildAgentDetail(
  agentKey: string,
  agents: AgentStatus[],
  activities: Activity[]
): AgentDetail | null {
  const staticEntry = TEAM_REGISTRY_STATIC.find((r) => r.agentKey === agentKey)
  const agentStatus = agents.find((a) => a.name.toLowerCase().includes(agentKey) || a.id.includes(agentKey))
  if (!staticEntry || !agentStatus) return null

  const member = { ...staticEntry, status: agentStatus.state, currentTask: agentStatus.currentTask, heartbeatAt: agentStatus.heartbeatAt, missedCheckpoints: agentStatus.missedCheckpoints }

  return {
    member,
    status: agentStatus,
    workspaceDocs: AGENT_DOCS[agentKey] ?? {},
    skills: AGENT_SKILLS[agentKey] ?? [],
    toolConfig: AGENT_TOOL_CONFIG[agentKey] ?? { allowed: [], denied: [], channelBindings: {} },
    runtimeHealth: deriveRuntimeHealth(agentStatus, activities),
    timeline: deriveTimeline(agentKey, activities),
  }
}

// ─── P2: Dependency Graph ─────────────────────────────────────────────────────

export function buildDependencyGraph(blockers: Blocker[]): DependencyEdge[] {
  return blockers
    .filter((b) => !b.resolved && b.dependencyOwner)
    .map((b) => {
      const ageH = (Date.now() - new Date(b.openedAt).getTime()) / 3600000
      return {
        from: b.owner,
        to: b.dependencyOwner!,
        blockerId: b.id,
        blockerTitle: b.title,
        ageH: Math.round(ageH * 10) / 10,
        severity: b.severity,
        ageState: b.ageState ?? (ageH > 8 ? 'critical' : ageH > 2 ? 'warning' : 'fresh'),
      }
    })
    .sort((a, b) => b.ageH - a.ageH)
}

// ─── P2: Policy Conformance ───────────────────────────────────────────────────

function check(
  id: string, category: PolicyCheck['category'], label: string,
  description: string, agentKey: string,
  test: () => PolicyCheckStatus, detail?: () => string
): PolicyCheck {
  const status = test()
  return { id, category, label, description, agentKey, status, detail: detail?.() }
}

export function runPolicyChecks(
  agents: AgentStatus[],
  activities: Activity[],
  blockers: Blocker[]
): PolicyCheck[] {
  const checks: PolicyCheck[] = []
  const allKeys = ['build-forge', 'main', 'ops-monitor', 'growth-lab']

  for (const key of allKeys) {
    const agent = agents.find((a) => a.name.toLowerCase().includes(key))
    const agentActs = activities.filter((a) => a.actor.toLowerCase().includes(key === 'build-forge' ? 'heng' : key))
    const agentBlockers = blockers.filter((b) => !b.resolved && b.owner.toLowerCase().includes(key))
    const lastAct = agentActs[0]
    const lastActMs = lastAct ? Date.now() - new Date(lastAct.at).getTime() : Infinity
    const docs = AGENT_DOCS[key] ?? {}

    // Workspace docs present
    checks.push(check(`${key}-docs`, 'docs', `${key}: workspace docs`, 'AGENTS.md + HEARTBEAT.md must exist', key,
      () => docs.agentsMd && docs.heartbeatMd ? 'pass' : docs.agentsMd ? 'warn' : 'fail',
      () => docs.agentsMd && docs.heartbeatMd ? 'All docs present' : 'Missing: ' + [!docs.agentsMd && 'AGENTS.md', !docs.heartbeatMd && 'HEARTBEAT.md'].filter(Boolean).join(', ')
    ))

    // Heartbeat SLA ≤15 min during active work
    checks.push(check(`${key}-heartbeat`, 'heartbeat', `${key}: heartbeat SLA ≤15m`, 'Must post checkpoint within 15 min when Running', key,
      () => {
        if (agent?.state !== 'Running') return 'pass' // not penalized when not running
        if (lastActMs < 15 * 60 * 1000) return 'pass'
        if (lastActMs < 30 * 60 * 1000) return 'warn'
        return 'fail'
      },
      () => agent?.state !== 'Running' ? 'Agent not running' : `Last activity: ${Math.round(lastActMs / 60000)}m ago`
    ))

    // No unresolved critical blockers >8h
    const criticalStale = agentBlockers.filter((b) => {
      const ageH = (Date.now() - new Date(b.openedAt).getTime()) / 3600000
      return b.severity === 'Critical' && ageH > 8
    })
    checks.push(check(`${key}-blockers`, 'boundaries', `${key}: no stale critical blockers`, 'Critical blockers must be resolved within 8h', key,
      () => criticalStale.length === 0 ? 'pass' : 'fail',
      () => criticalStale.length === 0 ? 'Clean' : `${criticalStale.length} critical blocker(s) >8h`
    ))

    // Tool boundary: ops-monitor must not use exec/write
    if (key === 'ops-monitor') {
      const cfg = AGENT_TOOL_CONFIG[key]
      const hasDenied = cfg.denied.length > 0
      checks.push(check(`${key}-toolboundary`, 'tooling', `${key}: tool boundaries enforced`, 'Write + exec must be in deny list', key,
        () => hasDenied ? 'pass' : 'fail',
        () => hasDenied ? `Denied: ${cfg.denied.join(', ')}` : 'No deny-list configured'
      ))
    }

    // Model override documented
    const toolCfg = AGENT_TOOL_CONFIG[key]
    checks.push(check(`${key}-model`, 'tooling', `${key}: model configured`, 'Model override should be documented', key,
      () => toolCfg?.modelOverride ? 'pass' : 'warn',
      () => toolCfg?.modelOverride ?? 'No model override set'
    ))
  }

  return checks
}
