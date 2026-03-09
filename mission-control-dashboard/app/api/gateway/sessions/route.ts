import { NextResponse, type NextRequest } from 'next/server'
import { withGatewayAuth } from '@/lib/gateway-auth'
import { getGatewaySessions } from '@/lib/gateway-api'

export const dynamic = 'force-dynamic'

async function handler(_req: NextRequest) {
  try {
    const sessions = await getGatewaySessions(100)
    return NextResponse.json({ sessions, count: sessions.length })
  } catch (e: any) {
    return NextResponse.json(
      { sessions: [], count: 0, error: e.message },
      { status: 503 }
    )
  }
}

export const GET = withGatewayAuth(handler)

export async function OPTIONS(req: NextRequest) {
  const { handlePreflight } = await import('@/lib/gateway-auth')
  return handlePreflight(req) || NextResponse.json(null, { status: 204 })
}
