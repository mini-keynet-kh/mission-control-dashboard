# Changelog — Mission Control Dashboard

All notable changes documented with commit hashes.

---

## [1.0.0] — 2026-03-06

### Added (v1 full build)

**Phase A — Scaffold** (`b7e328e`)
- React + TypeScript + Vite scaffold
- 8-page navigation: Overview, Projects, Agents, Tasks, KPIs, Blockers, Activity Log, Settings
- Local model stubs and seed data

**Phase B/C — Interactive board + KPIs** (`f3ca83a`)
- Kanban task board (Todo/In Progress/Review/Done)
- SLA timers per task card
- Alert engine (SLA + blocker + agent state)
- KPI visualization with progress bars
- Discord sync layer (simulated)

**Supabase scaffold** (`d30f2d7`)
- `src/lib/supabase.ts`, `.env.example`
- Data access layer (Supabase provider — Phase 2)

**OpenClaw pivot + UI enhancements** (`fe01a61`)
- `DashboardDataSource` interface
- `OpenClawDataSource`, `SupabaseDataSource`, `MockDataSource`
- 30s auto-refresh loop
- Provider badge in topbar
- Sticky topbar, global search, live status chips, card hover micro-interactions

**Integration contract** (`e84aee7`)
- `OPENCLAW_INTEGRATION_CONTRACT.md` — canonical tool-invoke protocol

**Tools-invoke adapter** (`d224864`)
- `src/data-access/client.ts` — full OpenClaw API wiring

**Secure BFF proxy** (`60699b6`)
- `server/openclaw-proxy.mjs` — server-side token injection
- Allowlist enforcement, rate limiting
- Vite dev proxy route
- `dev:proxy` npm script

**UI polish** (`aeac1bb`)
- `useDeferredValue` for search
- `/` keyboard shortcut to focus search
- Dense/comfort mode toggle
- Loading skeleton shimmer
- `aria-live` / `aria-busy` accessibility

**Full OpenClaw live integration** (`1d41dc5`)
- Multi-channel reads: `#coder`, `#resort-tracker`, `#growth-lab`, `#ops-monitor`
- Agent deduplication by agent name
- Live stats export for Settings page
- Real-time sync event feed from live Discord reads
- Backoff to 60s on repeated failures

**Agent name cleanup** (`75c3e61`)
- Group sessions by agent name (one card per agent)
- Friendly labels: `🔨 build-forge`, `🎯 main (manager)`, `📡 ops-monitor`, `🌱 growth-lab`

**v1 spec implementation** (`feb5184`)
- Portfolio Health Score (0–100) with SVG gauge
- Project detail view with 5 tabs (Summary/Tasks/Blockers/Updates/KPI)
- Blocker age SLA coloring (>2h warning, >8h critical+red)
- `Blocked` column added to Kanban (6 columns total)
- Milestones timeline on Overview
- Agent utilization row with current task display
- Activity log filters (by level + by project)
- Settings: channel mapping, agent role boundaries

**Rules engine + release docs** (this release)
- `src/lib/rules-engine.ts` — 9 configurable alert rules
  - `sla-breach`, `sla-warn`
  - `blocker-critical-age` (>8h), `blocker-warning-age` (>2h)
  - `agent-offline`, `agent-blocked`
  - `silence-15m`, `silence-8h`
  - `no-agent-running`
- Rules engine wired into alerts (replaces manual alert computation)
- Settings page: per-rule toggle (ON/OFF)
- `RELEASE.md` — full deployment + architecture docs
- `CHANGELOG.md` (this file)

### Changed
- `models.ts` — extended with `BlockerAge`, `PortfolioHealth`, `Milestone`, `stage`/`currentTask`/`evidenceUrl` fields
- `data.ts` — enriched seed data with real agent names, milestones, blocker dependency fields
- `data-access/types.ts` — `DashboardData` now includes `milestones` + `portfolioHealth`

### Security
- Gateway token never in browser bundle (BFF proxy enforced)
- Proxy allowlist: `sessions_list`, `message` (read/list-pins/send/react only)
