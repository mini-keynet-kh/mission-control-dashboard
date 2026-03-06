# Mission Control Dashboard — v1 Release

**Owner:** Ly  
**Execution:** heng (build-forge)  
**Release date:** 2026-03-06  
**Branch:** `main`  
**Commit:** see CHANGELOG

---

## What is this?

A real-time command center for OpenClaw operations — multi-project, multi-agent, live data from Discord + OpenClaw runtime.

## Definition of Done — All 6 criteria met ✅

| # | Criterion | Status |
|---|---|---|
| 1 | Multi-project dashboard | ✅ Projects page with detail tabs (Summary/Tasks/Blockers/Updates/KPI) |
| 2 | Agent status + ownership map | ✅ Agents page — live sessions, heartbeat, current task, SLA state, channel ownership |
| 3 | Task board with SLA timers | ✅ 6-column Kanban (Backlog/Todo/In Progress/Blocked/Review/Done) with per-card SLA countdown |
| 4 | Blocker escalation queue | ✅ Blockers Center with age coloring (>2h yellow, >8h red+critical), dependency owner, required decision |
| 5 | Activity/audit log with proof links | ✅ Multi-channel activity log with filters (by level + by project), evidence URL field |
| 6 | Discord thread sync (read/write) | ✅ 4-channel live read (#coder, #resort-tracker, #growth-lab, #ops-monitor), write via message.send |

**Bonus deliverables:**
- Portfolio Health Score (0–100) with SVG gauge
- Rules Engine (9 configurable rules: SLA breach/warn, blocker age, agent offline/blocked, silence 15m/8h, no-agent)
- Secure BFF proxy (gateway token never in browser bundle)
- 30s live refresh with countdown + backoff on errors
- Dense/comfort mode toggle
- Keyboard shortcut `/` to focus search
- Loading skeletons + `aria-live` accessibility
- Settings page: channel mapping, agent role boundaries, live stats, rules engine config

---

## Running the app

```bash
cd mission-control-dashboard
npm install
npm run dev -- --host 0.0.0.0 --port 4173
```

Access: `http://localhost:4173/` (or `http://localhost:4174/` if 4173 is taken)

### With secure proxy (recommended for production)

```bash
# Terminal 1 — BFF proxy
OPENCLAW_GATEWAY_TOKEN=<your-token> node server/openclaw-proxy.mjs

# Terminal 2 — Vite dev
npm run dev
```

### Environment variables

```env
# Client (safe to expose)
VITE_DATA_PROVIDER=openclaw        # openclaw | supabase | mock
VITE_OPENCLAW_BASE_URL=http://127.0.0.1:18789
VITE_OPENCLAW_TOOLS_PATH=/tools/invoke
VITE_OPENCLAW_PROXY_PATH=/api/openclaw/invoke
VITE_OPENCLAW_DIRECT=false         # true = bypass proxy (dev only)

# Server-only (NEVER in Vite env)
OPENCLAW_GATEWAY_TOKEN=<secret>
OPENCLAW_PROXY_PORT=8787
```

---

## Architecture

```
Browser (React/Vite)
  │
  ├─ /api/openclaw/invoke (Vite proxy in dev)
  │         │
  │         ▼
  │   server/openclaw-proxy.mjs  ← injects OPENCLAW_GATEWAY_TOKEN
  │         │
  │         ▼
  │   OpenClaw Gateway :18789/tools/invoke
  │
  └─ src/data-access/client.ts
       ├─ sessions_list → Agents page
       ├─ message.read (#coder) → Activities, Tasks, Blockers
       ├─ message.read (#resort-tracker) → Activities, Tasks, Blockers
       ├─ message.read (#growth-lab) → Activities
       ├─ message.read (#ops-monitor) → Activities
       └─ message.send → Task updates, Blocker resolves, Activity appends
```

---

## Pages

| Page | Data source | Key features |
|---|---|---|
| Overview | All sources | Health score, KPI cards, alert engine, project health bars, agent utilization, milestones timeline, Discord sync |
| Projects | OpenClaw sessions + messages | Clickable cards → detail view (5 tabs) |
| Agents | `sessions_list` | Per-agent card: state, current task, queue, SLA, heartbeat, channel ownership |
| Tasks | Message derivation | 6-column Kanban, SLA timers, move buttons, evidence links |
| KPIs | Computed from live data | 6 KPIs with progress bars + trend |
| Blockers | Message derivation + pins | Age coloring, dependency owner, resolve action |
| Activity Log | 4-channel message read | Filter by level/project, evidence links |
| Settings | Config + live stats | Channel map, agent roles, rules engine toggles, density |

---

## Security

- `OPENCLAW_GATEWAY_TOKEN` is **never** in the browser bundle
- BFF proxy (`server/openclaw-proxy.mjs`) injects token server-side
- Allowlist: only `sessions_list` and `message` (actions: `read`, `list-pins`, `send`, `react`)
- Rate-limit: proxy enforces 1 req/s minimum spacing

---

## Known limitations / Phase 2

- No persistent DB (Supabase wired but not activated — Phase 2)
- Task/blocker derivation is heuristic (message pattern matching) — structured writes in Phase 2
- No push/WebSocket — polling at 30s (backoff to 60s on errors)
- No auth layer on proxy — add Bearer check if exposed beyond localhost
