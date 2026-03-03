# OpenClaw Integration Contract (Mission Control Dashboard)

Fill this once and the UI can be fully wired to live OpenClaw data.

## Environment
- `VITE_DATA_PROVIDER=openclaw`
- `VITE_OPENCLAW_BASE_URL=`
- `VITE_OPENCLAW_TOKEN=` (or leave blank if gateway uses cookie/session)

## Auth
- Method: `Bearer token` | `Cookie session` | `None (internal network)`
- Header format (if custom):

## Read endpoints (GET)
- `/api/mission-control/projects`
- `/api/mission-control/tasks`
- `/api/mission-control/agents`
- `/api/mission-control/blockers`
- `/api/mission-control/activities`
- `/api/mission-control/kpis`

### Response shape examples
Provide 1 JSON sample per endpoint.

## Mutation endpoints
- `PATCH /api/mission-control/tasks/:id` body: `{ "status": "In Progress" }`
- `POST /api/mission-control/blockers/:id/resolve` body: `{}`
- `POST /api/mission-control/activities` body: `{ "actor": "...", "action": "...", "context": "...", "level": "info" }`

### Mutation response shape examples
Provide success + error JSON sample.

## Notes
- rate limits:
- refresh cadence recommendation:
- required headers (tenant, org, etc):
- timezone/date format:
