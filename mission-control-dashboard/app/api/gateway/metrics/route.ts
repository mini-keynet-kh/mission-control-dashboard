import { NextResponse, type NextRequest } from 'next/server'
import { withGatewayAuth } from '@/lib/gateway-auth'
import { getGatewayMetrics } from '@/lib/gateway-api'

export const dynamic = 'force-dynamic'

async function handler(_req: NextRequest) {
  try {
    const metrics = await getGatewayMetrics()
    return NextResponse.json(metrics)
  } catch (e: any) {
    return NextResponse.json(
      { totalMessages: 0, activeAgents: 0, sessions: [], models: {}, error: e.message },
      { status: 503 }
    )
  }
}

export const GET = withGatewayAuth(handler)

export async function OPTIONS(req: NextRequest) {
  const { handlePreflight } = await import('@/lib/gateway-auth')
  return handlePreflight(req) || NextResponse.json(null, { status: 204 })
}
