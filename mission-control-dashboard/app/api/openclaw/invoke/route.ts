/**
 * BFF Proxy — OpenClaw Tools Invoke
 * Injects OPENCLAW_GATEWAY_TOKEN server-side.
 * Token is NEVER exposed to the browser bundle.
 *
 * Allowlist:
 *   tools: sessions_list, message
 *   message actions: read, list-pins, send, react
 */

import { NextRequest, NextResponse } from 'next/server'

const GATEWAY_BASE = process.env.OPENCLAW_GATEWAY_BASE ?? 'http://127.0.0.1:18789'
const GATEWAY_TOKEN = process.env.OPENCLAW_GATEWAY_TOKEN ?? ''
const TOOLS_PATH = process.env.OPENCLAW_TOOLS_PATH ?? '/tools/invoke'

const ALLOWED_TOOLS = new Set(['sessions_list', 'message'])
const ALLOWED_MESSAGE_ACTIONS = new Set(['read', 'list-pins', 'send', 'react'])

let lastCallTs = 0
const MIN_SPACING_MS = 200 // simple rate-limit: 5 req/s max

export async function POST(req: NextRequest) {
  // Rate limiting
  const now = Date.now()
  if (now - lastCallTs < MIN_SPACING_MS) {
    return NextResponse.json({ error: 'Rate limited' }, { status: 429 })
  }
  lastCallTs = now

  let body: { tool: string; args?: Record<string, unknown> }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const { tool, args = {} } = body

  // Allowlist check
  if (!ALLOWED_TOOLS.has(tool)) {
    return NextResponse.json({ error: `Tool not allowed: ${tool}` }, { status: 403 })
  }
  if (tool === 'message') {
    const action = args.action as string | undefined
    if (!action || !ALLOWED_MESSAGE_ACTIONS.has(action)) {
      return NextResponse.json({ error: `Message action not allowed: ${action}` }, { status: 403 })
    }
  }

  if (!GATEWAY_TOKEN) {
    return NextResponse.json({ error: 'OPENCLAW_GATEWAY_TOKEN not configured on server' }, { status: 500 })
  }

  try {
    const upstream = await fetch(`${GATEWAY_BASE}${TOOLS_PATH}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${GATEWAY_TOKEN}`,
      },
      body: JSON.stringify({ tool, args }),
    })

    const data = await upstream.json().catch(() => ({}))

    if (!upstream.ok) {
      return NextResponse.json(data, { status: upstream.status })
    }

    return NextResponse.json(data, { status: 200 })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Upstream error'
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}
