import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { validateGatewayAuth, corsHeaders, handlePreflight } from '@/lib/gateway-auth'

export const dynamic = 'force-dynamic'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || '',
  process.env.SUPABASE_SERVICE_ROLE_KEY || ''
)

/** GET — Read current gateway config (token masked) */
async function handleGet(req: NextRequest) {
  const origin = req.headers.get('origin')
  const cors = corsHeaders(origin)

  try {
    const { data, error } = await supabase
      .from('gateway_config')
      .select('*')
      .eq('id', 'default')
      .single()

    if (error || !data) {
      return NextResponse.json({
        gatewayUrl: process.env.OPENCLAW_GATEWAY_BASE || 'http://127.0.0.1:18789',
        gatewayToken: process.env.OPENCLAW_GATEWAY_TOKEN ? '••••••••' : '',
        source: 'env',
      }, { headers: cors })
    }

    return NextResponse.json({
      gatewayUrl: data.gateway_url,
      gatewayToken: data.gateway_token ? '••••••••' : '',
      updatedAt: data.updated_at,
      source: 'supabase',
    }, { headers: cors })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500, headers: cors })
  }
}

/** POST — Save gateway config or test connection */
async function handlePost(req: NextRequest) {
  const origin = req.headers.get('origin')
  const cors = corsHeaders(origin)
  const { searchParams } = req.nextUrl
  const isTest = searchParams.get('test') === 'true'

  const body = await req.json()
  const { gatewayUrl, gatewayToken } = body

  if (isTest) {
    // Test connection to the gateway
    try {
      const res = await fetch(`${gatewayUrl}/tools/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${gatewayToken}`,
        },
        body: JSON.stringify({ tool: 'session_status', args: {} }),
        signal: AbortSignal.timeout(5000),
      })
      
      if (res.ok) {
        return NextResponse.json({ connected: true, message: `Connected to ${gatewayUrl}` }, { headers: cors })
      }
      
      const errData = await res.json().catch(() => ({}))
      if (res.status === 401) {
        return NextResponse.json({ connected: false, message: 'Authentication failed — check token' }, { headers: cors })
      }
      
      return NextResponse.json({ connected: false, message: `Gateway returned ${res.status}: ${(errData as any)?.error?.message || 'Unknown error'}` }, { headers: cors })
    } catch (e: any) {
      return NextResponse.json({ connected: false, message: `Connection failed: ${e.message}` }, { headers: cors })
    }
  }

  // Save config
  if (!gatewayUrl) {
    return NextResponse.json({ error: 'Gateway URL is required' }, { status: 400, headers: cors })
  }

  try {
    const { error } = await supabase
      .from('gateway_config')
      .upsert({
        id: 'default',
        gateway_url: gatewayUrl,
        gateway_token: gatewayToken || '',
        updated_at: new Date().toISOString(),
      })

    if (error) throw error

    return NextResponse.json({
      ok: true,
      updatedAt: new Date().toISOString(),
      message: 'Settings saved',
    }, { headers: cors })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500, headers: cors })
  }
}

export async function GET(req: NextRequest) {
  const preflight = handlePreflight(req)
  if (preflight) return preflight

  const auth = await validateGatewayAuth(req)
  if (!auth.valid) {
    return NextResponse.json({ error: auth.error }, { status: auth.status || 401 })
  }
  return handleGet(req)
}

export async function POST(req: NextRequest) {
  const preflight = handlePreflight(req)
  if (preflight) return preflight

  const auth = await validateGatewayAuth(req)
  if (!auth.valid) {
    return NextResponse.json({ error: auth.error }, { status: auth.status || 401 })
  }
  return handlePost(req)
}

export async function OPTIONS(req: NextRequest) {
  return handlePreflight(req) || NextResponse.json(null, { status: 204 })
}
