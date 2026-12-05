import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import { EVENTS, eventEmitter } from '@/utils/events'
import { roomExists, useAccounts } from './useAccounts'

interface RedPacketSettings {
  cooldownSeconds: number
  duration: string
  lastSendTime: number
}

export const defaultRedPacketSettings: RedPacketSettings = {
  cooldownSeconds: 60,
  duration: '6小时',
  lastSendTime: 0,
}

interface RedPacketStore {
  contexts: Record<string, RedPacketSettings>
  sending: Record<string, boolean>
  setSending: (accountId: string, sending: boolean) => void
  updateSettings: (accountId: string, settings: Partial<RedPacketSettings>) => void
}

export const useRedPacketStore = create<RedPacketStore>()(
  persist(
    immer(set => {
      eventEmitter.on(EVENTS.ACCOUNT_REMOVED, (id: string) =>
        set(state => {
          delete state.contexts[id]
          delete state.sending[id]
        }),
      )
      return {
        contexts: {},
        sending: {},
        setSending: (id, sending) =>
          set(state => {
            if (!roomExists(id)) return
            state.sending[id] = sending
          }),
        updateSettings: (id, settings) =>
          set(state => {
            if (!roomExists(id)) return
            state.contexts[id] = { ...defaultRedPacketSettings, ...state.contexts[id], ...settings }
          }),
      }
    }),
    {
      name: 'red-packet-storage',
      version: 3,
      partialize: state => ({ contexts: state.contexts }),
      migrate: persisted => {
        const previous = persisted as {
          cooldownSeconds?: number
          duration?: string
          lastSendTime?: Record<string, number>
        }
        const contexts: Record<string, RedPacketSettings> = {}
        for (const { id } of useAccounts.getState().accounts) {
          contexts[id] = {
            cooldownSeconds: previous.cooldownSeconds ?? defaultRedPacketSettings.cooldownSeconds,
            duration: previous.duration ?? defaultRedPacketSettings.duration,
            lastSendTime: previous.lastSendTime?.[id] ?? 0,
          }
        }
        return { contexts }
      },
    },
  ),
)
