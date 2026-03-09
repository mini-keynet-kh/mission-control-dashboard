-- Migration: gateway_config table for MCD settings UI
-- Created: 2026-03-09
-- CHANGE-ID: MCD-GATEWAY-SETTINGS-20260309

CREATE TABLE IF NOT EXISTS gateway_config (
  id text PRIMARY KEY DEFAULT 'default',
  gateway_url text NOT NULL DEFAULT 'http://127.0.0.1:18789',
  gateway_token text NOT NULL DEFAULT '',
  updated_at timestamptz DEFAULT now()
);

INSERT INTO gateway_config (id, gateway_url, gateway_token)
VALUES ('default', 'http://127.0.0.1:18789', '')
ON CONFLICT (id) DO NOTHING;
