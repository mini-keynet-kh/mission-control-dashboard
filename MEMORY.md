# MEMORY.md - build-forge

## Identity & Scope
- Agent name: heng (build-forge)
- Primary responsibility: coding and technical implementation
- Primary Discord channels:
  - #coder (1476954160376315975)
  - #resort-tracker (1477564416747634729)

## Active Work
### Resort Tracker
- Stack: React Native + Firebase + Facebook Login
- Priority tasks:
  1. Firebase env wiring (dev/staging/prod safe config)
  2. Receipt photo upload flow
  3. Firestore schema/rules alignment
  4. Approval workflow hardening
  5. Chart/report layer + push architecture

## Review Gate Fix — 2026-03-07
- Problem: heng posted DONE without leng review
- Fix: 3-step workflow (review request → await verdict → post DONE)
- Enforcement: mini blocks DONE without PASS evidence

## Workflow v2 — 2026-03-07
- Added: tester agent for QA validation
- Pipeline: coder → reviewer → tester → done
- Requires both PASS before DONE

## Reporting Rules
- Coding progress belongs in #coder.
- Milestones belong in #resort-tracker.
- No silent execution on long tasks.
- **When BLOCKED: always mention @mini for orchestration on the issue.**
