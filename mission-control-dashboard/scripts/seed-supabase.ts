/**
 * seed-supabase.ts — Seed initial data into Supabase for MCD Phase 2
 * Run: npx tsx scripts/seed-supabase.ts
 */

import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://snhadgrympwrppljtknm.supabase.co'
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''

if (!SERVICE_ROLE_KEY) {
  console.error('SUPABASE_SERVICE_ROLE_KEY not set. Run with: SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/seed-supabase.ts')
  process.exit(1)
}

const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

async function seed() {
  console.log('🌱 Seeding Supabase...')

  // Projects
  const projects = [
    { id: 'p1', name: 'Mission Control Dashboard', owner: 'build-forge', status: 'Active', stage: 'Development', progress_pct: 72, channel_id: 'channel:1476954160376315975' },
    { id: 'p2', name: 'Resort Tracker', owner: 'build-forge', status: 'Active', stage: 'Development', progress_pct: 35, channel_id: 'channel:1477564416747634729' },
    { id: 'p3', name: 'Growth Lab Research', owner: 'growth-lab', status: 'Active', stage: 'Research', progress_pct: 20, channel_id: 'channel:1476954222598815814' },
    { id: 'p4', name: 'Infrastructure Ops', owner: 'ops-monitor', status: 'Active', stage: 'Maintenance', progress_pct: 90, channel_id: 'channel:1476954447413248000' },
  ]

  const { error: projErr } = await sb.from('projects').upsert(projects, { onConflict: 'id' })
  if (projErr) console.error('Projects error:', projErr.message)
  else console.log(`  ✅ ${projects.length} projects seeded`)

  // Agents
  const agents = [
    { id: 'agent-build-forge', name: '🔨 build-forge', agent_key: 'build-forge', role: 'coder', role_label: 'Primary Coder', workspace_path: '/Users/ipheas/.openclaw/workspaces/heng', state: 'Running', queue_depth: 2, success_rate_pct: 94, current_task: 'MCD Phase 2', sla_state: 'ok' },
    { id: 'agent-main', name: '🎯 main (manager)', agent_key: 'main', role: 'manager', role_label: 'Session Manager', workspace_path: '/Users/ipheas/.openclaw/workspaces/mini', state: 'Running', queue_depth: 1, success_rate_pct: 98, current_task: 'Orchestration', sla_state: 'ok' },
    { id: 'agent-ops-monitor', name: '📡 ops-monitor', agent_key: 'ops-monitor', role: 'ops', role_label: 'Infrastructure Monitor', workspace_path: '/Users/ipheas/.openclaw/workspaces/yong', state: 'Running', queue_depth: 0, success_rate_pct: 99, current_task: 'Health checks', sla_state: 'ok' },
    { id: 'agent-growth-lab', name: '🌱 growth-lab', agent_key: 'growth-lab', role: 'researcher', role_label: 'Research & Growth', workspace_path: '/Users/ipheas/.openclaw/workspaces/hok', state: 'Idle', queue_depth: 0, success_rate_pct: 85, sla_state: 'ok' },
    { id: 'agent-leng', name: '🔍 leng (reviewer)', agent_key: 'leng', role: 'reviewer', role_label: 'Peer Reviewer', workspace_path: '/Users/ipheas/.openclaw/workspaces/leng', state: 'Running', queue_depth: 0, success_rate_pct: 100, current_task: 'Review gate', sla_state: 'ok' },
  ]

  const { error: agentErr } = await sb.from('agents').upsert(agents, { onConflict: 'id' })
  if (agentErr) console.error('Agents error:', agentErr.message)
  else console.log(`  ✅ ${agents.length} agents seeded`)

  // Tasks
  const tasks = [
    { id: 'task-mcd-p2-supabase', title: 'MCD Phase 2: Supabase activation', project_id: 'p1', assignee: 'build-forge', status: 'Done', priority: 'P0', sla_minutes: 120 },
    { id: 'task-mcd-p2-live-parser', title: 'MCD Phase 2: Enhanced live data parser', project_id: 'p1', assignee: 'build-forge', status: 'Done', priority: 'P1', sla_minutes: 180 },
    { id: 'task-mcd-p2-acc', title: 'MCD Phase 2: Agent Control Center wiring', project_id: 'p1', assignee: 'build-forge', status: 'In Progress', priority: 'P1', sla_minutes: 180 },
    { id: 'task-mcd-p2-realtime', title: 'MCD Phase 2: WebSocket/realtime push', project_id: 'p1', assignee: 'build-forge', status: 'Todo', priority: 'P1', sla_minutes: 240 },
    { id: 'task-mcd-p2-auth', title: 'MCD Phase 2: Auth guard', project_id: 'p1', assignee: 'build-forge', status: 'Todo', priority: 'P2', sla_minutes: 120 },
    { id: 'task-resort-firebase', title: 'Resort Tracker: Firebase env wiring', project_id: 'p2', assignee: 'build-forge', status: 'Todo', priority: 'P1', sla_minutes: 120 },
    { id: 'task-resort-photos', title: 'Resort Tracker: Receipt photo upload', project_id: 'p2', assignee: 'build-forge', status: 'Backlog', priority: 'P2', sla_minutes: 240 },
  ]

  const { error: taskErr } = await sb.from('tasks').upsert(tasks, { onConflict: 'id' })
  if (taskErr) console.error('Tasks error:', taskErr.message)
  else console.log(`  ✅ ${tasks.length} tasks seeded`)

  // Activities
  const activities = [
    { id: 'act-seed-1', actor: 'build-forge', action: 'Commit', context: '[#coder] 7da6aaf — fix: Supabase client.ts build error', level: 'info' },
    { id: 'act-seed-2', actor: 'build-forge', action: 'Commit', context: '[#coder] 9ee930b — feat: enhanced live data parsing', level: 'info' },
    { id: 'act-seed-3', actor: 'build-forge', action: 'Commit', context: '[#coder] 4c323db — feat: Supabase activation', level: 'info' },
    { id: 'act-seed-4', actor: 'leng', action: 'Review Verdict: PASS ✅', context: '[#coder] PASS on 7da6aaf + 9ee930b', level: 'info' },
    { id: 'act-seed-5', actor: 'leng', action: 'Review Verdict: PASS ✅', context: '[#coder] PASS on 4c323db', level: 'info' },
    { id: 'act-seed-6', actor: 'openclaw', action: 'Task Dispatch', context: '[#coder] Phase 2 items 1-6 assigned to build-forge', level: 'info' },
  ]

  const { error: actErr } = await sb.from('activities').upsert(activities, { onConflict: 'id' })
  if (actErr) console.error('Activities error:', actErr.message)
  else console.log(`  ✅ ${activities.length} activities seeded`)

  console.log('\n✅ Seed complete!')
}

seed().catch(console.error)
