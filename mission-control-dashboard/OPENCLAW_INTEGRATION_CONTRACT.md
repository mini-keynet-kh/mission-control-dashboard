# OpenClaw Integration Contract (Manager-Approved)

This is the final config decision from mini for **OpenClaw-first** runtime.
No dummy data as default.

## Runtime decision
- Primary source: **OpenClaw Gateway HTTP Tools Invoke**
- Endpoint: `POST http://127.0.0.1:18789/tools/invoke`
- Auth: `Authorization: Bearer <OPENCLAW_GATEWAY_TOKEN>`
- Data provider default: `VITE_DATA_PROVIDER=openclaw`
- Mock provider: allowed only when explicitly set (`VITE_DATA_PROVIDER=mock`)

## Frontend env
- `VITE_DATA_PROVIDER=openclaw`
- `VITE_OPENCLAW_BASE_URL=http://127.0.0.1:18789`
- `VITE_OPENCLAW_TOOLS_PATH=/tools/invoke`

> Do **not** expose gateway token directly in browser bundle for production.
> Preferred: small backend/BFF proxy that injects token server-side.

## Auth details
- Header: `Authorization: Bearer ${OPENCLAW_GATEWAY_TOKEN}`
- Content-Type: `application/json`

## Canonical invoke payload
```json
{
  "tool": "sessions_list",
  "args": {}
}
```

## Mission Control data mapping (OpenClaw tool -> dashboard module)

### Agents
- Tool: `sessions_list`
- Args: `{ "kinds": ["group", "direct"], "limit": 100, "messageLimit": 1 }`
- Map to: `agents` (status, lastSeen, active workload)

### Activity log
- Tool: `message.read`
- Args (per specialist channel):
  - `{ "channel": "discord", "action": "read", "target": "channel:1476954160376315975", "limit": 50 }` (#coder)
  - plus growth/ops channels
- Map to: `activities`

### Tasks / blockers (derived)
- Source: recent Discord messages + explicit status lines
- Rules:
  - `START` => task opened/in-progress
  - `BLOCKED` => blocker entity
  - `DONE` + proof => task completed
- Secondary source: pinned in-progress messages (`message.list-pins`)

### KPIs
- Derived from same live stream:
  - checkpoint cadence compliance
  - blocked count
  - mean time-to-ack
  - done count per period

### Projects
- Static seed initially (Mission Control Dashboard, Resort Tracker, Mp3ify)
- Enriched with live counts from tasks/blockers/activities

## Mutation path (OpenClaw-native)

### Update task status
- Tool: `message.send`
- Action: post manager-structured update into project channel/thread
- This is the write source of truth in v1.

### Resolve blocker
- Tool: `message.send` + optional `message.react`
- Post explicit unblock resolution line and mark linked task status.

### Append activity
- Tool: `message.send` (structured status events)

## Polling / refresh
- UI refresh loop: every 30s (already implemented)
- Manual refresh button: required
- Suggested backoff: 30s -> 60s on repeated failures

## Error contract (adapter)
- 401/403 => auth/config error banner
- 404 on tool => gateway policy disallow (show required tool name)
- 429 => rate-limit warning + backoff
- 5xx => transient gateway error

## Security
- Keep gateway loopback-only
- Never commit gateway token
- Keep service_role secrets (if Supabase later) out of frontend

## Optional Phase 2 (Supabase)
- Supabase can be added as analytics/cache sink, not primary source.
- OpenClaw remains source-of-truth for operational state.
