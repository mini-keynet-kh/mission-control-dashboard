import { NextResponse, type NextRequest } from 'next/server'
import { withGatewayAuth } from '@/lib/gateway-auth'
import { getGatewayStatus } from '@/lib/gateway-api'

export const dynamic = 'force-dynamic'

async function handler(_req: NextRequest) {
  try {
    const status = await getGatewayStatus()
    return NextResponse.json(status)
  } catch (e: any) {
    return NextResponse.json(
      { status: 'down', error: e.message, activeSessions: 0, totalAgents: 0 },
      { status: 503 }
    )
  }
}

export const GET = withGatewayAuth(handler)

export async function OPTIONS(req: NextRequest) {
  const { handlePreflight } = await import('@/lib/gateway-auth')
  return handlePreflight(req) || NextResponse.json(null, { status: 204 })
}
