import http from 'node:http'

const PORT = Number(process.env.OPENCLAW_PROXY_PORT || 8787)
const BASE_URL = process.env.OPENCLAW_BASE_URL || 'http://127.0.0.1:18789'
const TOOLS_PATH = process.env.OPENCLAW_TOOLS_PATH || '/tools/invoke'
const TOKEN = process.env.OPENCLAW_GATEWAY_TOKEN || ''

const ALLOWED_TOOLS = new Set(['sessions_list', 'message'])
const ALLOWED_MESSAGE_ACTIONS = new Set(['read', 'list-pins', 'send', 'react'])

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  })
  res.end(JSON.stringify(body))
}

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object') return 'Invalid JSON body'
  if (typeof payload.tool !== 'string') return 'Missing tool'
  if (!ALLOWED_TOOLS.has(payload.tool)) return `Tool not allowed: ${payload.tool}`

  if (payload.tool === 'message') {
    const action = payload?.args?.action
    if (!action || !ALLOWED_MESSAGE_ACTIONS.has(action)) {
      return `Message action not allowed: ${String(action)}`
    }
  }

  return null
}

async function forwardToGateway(payload) {
  const res = await fetch(`${BASE_URL}${TOOLS_PATH}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {})
    },
    body: JSON.stringify(payload)
  })

  const text = await res.text()
  return { status: res.status, text }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {})

  if (req.method !== 'POST' || req.url !== '/api/openclaw/invoke') {
    return send(res, 404, { error: 'Not found' })
  }

  let raw = ''
  req.on('data', (chunk) => {
    raw += chunk
    if (raw.length > 1024 * 1024) req.destroy()
  })

  req.on('end', async () => {
    try {
      const payload = JSON.parse(raw || '{}')
      const violation = validatePayload(payload)
      if (violation) return send(res, 403, { error: violation })

      const upstream = await forwardToGateway(payload)
      res.writeHead(upstream.status, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      })
      res.end(upstream.text)
    } catch (err) {
      send(res, 500, { error: err?.message || 'Proxy error' })
    }
  })
})

server.listen(PORT, () => {
  console.log(`[openclaw-proxy] listening on http://127.0.0.1:${PORT}/api/openclaw/invoke`)
})
