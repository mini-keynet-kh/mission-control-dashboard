/**
 * useRealtime.ts — Supabase Realtime subscriptions for MCD Phase 2
 * Replaces/supplements 30s polling with live WebSocket updates
 */

import { useEffect, useRef, useCallback } from 'react'
import { getSupabaseClient } from '../lib/supabase'

export type RealtimeChangeEvent = {
  table: string
  event: 'INSERT' | 'UPDATE' | 'DELETE'
  payload: any
}

export function useRealtime(
  tables: string[],
  onChange: (e: RealtimeChangeEvent) => void,
  enabled = true
) {
  const channelRef = useRef<any>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const subscribe = useCallback(() => {
    if (!enabled) return
    const sb = getSupabaseClient()
    if (!sb) return

    const channel = sb.channel('mcd-realtime-v1')
    for (const table of tables) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload: any) => {
          onChangeRef.current({
            table,
            event: payload.eventType as any,
            payload: payload.new ?? payload.old,
          })
        }
      )
    }
    channel.subscribe((status: string) => {
      console.log('[Realtime] status:', status)
    })
    channelRef.current = channel
  }, [tables, enabled])

  const unsubscribe = useCallback(() => {
    if (channelRef.current) {
      const sb = getSupabaseClient()
      if (sb) sb.removeChannel(channelRef.current)
      channelRef.current = null
    }
  }, [])

  useEffect(() => {
    subscribe()
    return () => unsubscribe()
  }, [subscribe, unsubscribe])

  return { subscribe, unsubscribe }
}
