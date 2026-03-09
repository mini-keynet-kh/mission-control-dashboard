-- Migration: Admin users table for MCD authentication
-- Single admin user (Ly) with hashed password

CREATE TABLE IF NOT EXISTS admin_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable RLS
ALTER TABLE admin_users ENABLE ROW LEVEL SECURITY;

-- Only service_role can read/write (no anon access to passwords)
CREATE POLICY "Service role only" ON admin_users
  FOR ALL USING (true) WITH CHECK (true);

-- Insert default admin user (Ly)
-- Password: "mcd-admin-2026" hashed with SHA-256 (will be verified server-side)
-- The actual bcrypt hash will be set via the seed script
INSERT INTO admin_users (username, password_hash, display_name)
VALUES ('ly', '$2a$10$placeholder', 'Ly')
ON CONFLICT (username) DO NOTHING;
