-- MCD Phase 2: Supabase persistence schema
-- Run via Supabase SQL editor or `supabase db push`

-- ─── Projects ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Active',
  stage TEXT NOT NULL DEFAULT 'Development',
  progress_pct INTEGER NOT NULL DEFAULT 0,
  target_date TIMESTAMPTZ,
  channel_id TEXT,
  open_blockers INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ─── Tasks ────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id),
  assignee TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Backlog',
  priority TEXT NOT NULL DEFAULT 'P2',
  due_at TIMESTAMPTZ,
  sla_minutes INTEGER DEFAULT 60,
  evidence_url TEXT,
  dependency_owner TEXT,
  transition_count INTEGER DEFAULT 0,
  checkpoint_count INTEGER DEFAULT 0,
  review_action TEXT,        -- PASS | CHANGES_REQUIRED | null
  review_reviewer TEXT,
  review_comment TEXT,
  review_at TIMESTAMPTZ,
  review_source_channel TEXT,
  review_source_message_id TEXT,
  proof_url TEXT,
  proof_kind TEXT,
  proof_submitted_at TIMESTAMPTZ,
  proof_submitted_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ─── Agents ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  agent_key TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL DEFAULT 'coder',
  role_label TEXT,
  workspace_path TEXT,
  state TEXT NOT NULL DEFAULT 'Idle',
  queue_depth INTEGER DEFAULT 0,
  success_rate_pct INTEGER DEFAULT 0,
  heartbeat_at TIMESTAMPTZ,
  current_task TEXT,
  sla_state TEXT DEFAULT 'unknown',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ─── Blockers ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS blockers (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id),
  owner TEXT NOT NULL,
  dependency_target TEXT,
  severity TEXT NOT NULL DEFAULT 'Medium',
  status TEXT NOT NULL DEFAULT 'Open',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

-- ─── Activities (audit log) ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  context TEXT,
  level TEXT NOT NULL DEFAULT 'info',
  evidence_url TEXT,
  source_channel TEXT,
  source_channel_name TEXT,
  source_message_id TEXT,
  source_event_kind TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ─── Audit Events (event-sourced transitions) ────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  project_id TEXT,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  source_channel TEXT,
  source_channel_name TEXT,
  source_message_id TEXT,
  source_thread_id TEXT,
  source_event_kind TEXT,
  note TEXT,
  commit_hash TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ─── Review Requests ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS review_requests (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  message_id TEXT,           -- Discord message id of [REVIEW_REQUEST]
  thread_id TEXT,            -- peer-review thread id
  channel_id TEXT,
  verdict TEXT,              -- PASS | CHANGES_REQUIRED | null (pending)
  reviewer TEXT,
  verdict_message_id TEXT,   -- Discord message id of verdict
  created_at TIMESTAMPTZ DEFAULT NOW(),
  verdict_at TIMESTAMPTZ
);

-- ─── Indexes ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee);
CREATE INDEX IF NOT EXISTS idx_audit_task ON audit_events(task_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activities_created ON activities(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agents_key ON agents(agent_key);
CREATE INDEX IF NOT EXISTS idx_review_requests_task ON review_requests(task_id);

-- ─── RLS Policies ─────────────────────────────────────────────────────────────
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE blockers ENABLE ROW LEVEL SECURITY;
ALTER TABLE activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_requests ENABLE ROW LEVEL SECURITY;

-- Allow read access for authenticated + anon (dashboard is read-heavy)
CREATE POLICY "Allow read access" ON projects FOR SELECT USING (true);
CREATE POLICY "Allow read access" ON tasks FOR SELECT USING (true);
CREATE POLICY "Allow read access" ON agents FOR SELECT USING (true);
CREATE POLICY "Allow read access" ON blockers FOR SELECT USING (true);
CREATE POLICY "Allow read access" ON activities FOR SELECT USING (true);
CREATE POLICY "Allow read access" ON audit_events FOR SELECT USING (true);
CREATE POLICY "Allow read access" ON review_requests FOR SELECT USING (true);

-- Allow insert/update via service_role (server-side BFF only)
CREATE POLICY "Service role write" ON projects FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role write" ON tasks FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role write" ON agents FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role write" ON blockers FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role write" ON activities FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role write" ON audit_events FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role write" ON review_requests FOR ALL USING (true) WITH CHECK (true);

-- ─── Updated_at trigger ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_projects_updated BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_tasks_updated BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_agents_updated BEFORE UPDATE ON agents FOR EACH ROW EXECUTE FUNCTION update_updated_at();
