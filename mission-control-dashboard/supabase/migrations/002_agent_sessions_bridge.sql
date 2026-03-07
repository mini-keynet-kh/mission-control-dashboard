-- Migration: Add agent_sessions table for OpenClaw → Supabase bridge
-- This allows MCD to read live agent data without gateway token

CREATE TABLE IF NOT EXISTS agent_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'Idle',
  current_task_id TEXT,
  last_active TIMESTAMPTZ DEFAULT NOW(),
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable RLS
ALTER TABLE agent_sessions ENABLE ROW LEVEL SECURITY;

-- Read access for anon (MCD dashboard)
CREATE POLICY "Allow read access" ON agent_sessions FOR SELECT USING (true);

-- Write access for service_role (sync script)
CREATE POLICY "Service role write" ON agent_sessions FOR ALL USING (true) WITH CHECK (true);

-- Index for faster lookups
CREATE INDEX idx_agent_sessions_agent_id ON agent_sessions(agent_id);
CREATE INDEX idx_agent_sessions_status ON agent_sessions(status);
CREATE INDEX idx_agent_sessions_last_active ON agent_sessions(last_active DESC);

-- Trigger for updated_at
CREATE OR REPLACE FUNCTION update_updated_at_agent_sessions()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_agent_sessions_updated
  BEFORE UPDATE ON agent_sessions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_agent_sessions();
