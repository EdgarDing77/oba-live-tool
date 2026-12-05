import { useMemo } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import { EVENTS, eventEmitter } from '@/utils/events'
import { getAccountData, STORAGE_KEYS } from '@/utils/storage'
import { roomExists, useAccounts } from './useAccounts'

interface ChromeConfig {
  path: string
  storageState: string
  storagePlatform?: LiveControlPlatform
  headless: boolean
}

interface ChromeConfigStore {
  defaultPath: string
  setDefaultPath: (path: string) => void
  contexts: Record<string, ChromeConfig>
  setPath: (accountId: string, path: string) => void
  setStorageState: (accountId: string, storageState: string) => void
  setHeadless: (accountId: string, headless: boolean) => void
}

const defaultContext = (): ChromeConfig => ({
  path: '',
  storageState: '',
  headless: false,
})

export const useChromeConfigStore = create<ChromeConfigStore>()(
  persist(
    immer(set => {
      eventEmitter.on(EVENTS.ACCOUNT_REMOVED, (accountId: string) => {
        set(state => {
          delete state.contexts[accountId]
        })
      })

      const ensureContext = (state: ChromeConfigStore, accountId: string) => {
        if (!state.contexts[accountId]) {
          state.contexts[accountId] = defaultContext()
        }
        return state.contexts[accountId]
      }
      return {
        defaultPath: '',
        setDefaultPath: defaultPath => set({ defaultPath }),
        contexts: {
          default: defaultContext(),
        },
        setPath: (accountId, path) => {
          if (!roomExists(accountId)) return
          set(state => {
            const context = ensureContext(state, accountId)
            context.path = path
          })
        },
        setStorageState: (accountId, storageState) => {
          set(state => {
            const context = ensureContext(state, accountId)
            context.storageState = storageState
            if (!storageState) delete context.storagePlatform
          })
        },
        setHeadless: (accountId, headless) => {
          set(state => {
            const context = ensureContext(state, accountId)
            context.headless = headless
          })
        },
      }
    }),
    {
      name: 'chrome-config',
      version: 5,
      migrate: (persistedState, version) => {
        const previous = persistedState as {
          defaultPath?: string
          path?: string
          contexts?: Record<string, Partial<ChromeConfig>>
        }
        const contexts: Record<string, ChromeConfig> = {}
        const legacyContexts = previous.contexts ?? { default: { path: previous.path } }
        for (const [id, room] of Object.entries(legacyContexts)) {
          const storageState = version === 4 ? (room.storageState ?? '') : ''
          contexts[id] = {
            path: room.path ?? '',
            headless: room.headless ?? false,
            storageState,
            // Old releases stored a single session per room, for the explicitly saved platform. An unknown owner is never imported.
            storagePlatform: storageState
              ? getAccountData<{ platform?: LiveControlPlatform }>(STORAGE_KEYS.LIVE_CONTROL, id)
                  ?.platform
              : undefined,
          }
        }
        return { defaultPath: previous.defaultPath ?? '', contexts }
      },
    },
  ),
)

export function useCurrentChromeConfig<T>(getters: (state: ChromeConfig) => T): T {
  const currentAccountId = useAccounts(state => state.currentAccountId)
  return useChromeConfigStore(state => {
    const context = state.contexts[currentAccountId] ?? defaultContext()
    return getters(context)
  })
}

export function useCurrentChromeConfigActions() {
  const setPath = useChromeConfigStore(state => state.setPath)
  const setStorageState = useChromeConfigStore(state => state.setStorageState)
  const setHeadless = useChromeConfigStore(state => state.setHeadless)
  const currentAccountId = useAccounts(state => state.currentAccountId)

  return useMemo(
    () => ({
      setPath: (path: string) => setPath(currentAccountId, path),
      setStorageState: (storageState: string) => setStorageState(currentAccountId, storageState),
      setHeadless: (headless: boolean) => setHeadless(currentAccountId, headless),
    }),
    [currentAccountId, setPath, setStorageState, setHeadless],
  )
}
