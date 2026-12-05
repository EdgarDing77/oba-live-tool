import { IPC_CHANNELS } from 'shared/ipcChannels'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import { EVENTS, eventEmitter } from '@/utils/events'
import { clearAccountStorage } from '@/utils/storage'

interface AccountsStore {
  accounts: Account[]
  currentAccountId: string
  roomPages: Record<string, string>
  pendingRemovals: string[]
  addAccount: (name: string) => string
  markRemovalPending: (id: string) => void
  finishRemoval: (id: string) => void
  openRoomPage: (id: string, page: string) => void
  getCurrentAccount: () => Account | undefined
  updateAccountName: (id: string, name: string) => void
}

export const useAccounts = create<AccountsStore>()(
  persist(
    immer((set, get) => ({
      accounts: [{ id: 'default', name: '默认账号' }],
      currentAccountId: 'default',
      roomPages: {},
      pendingRemovals: [],

      addAccount: name => {
        const id = crypto.randomUUID()
        set(state => {
          state.accounts.push({ id, name })
          if (!state.currentAccountId) state.currentAccountId = id
        })
        eventEmitter.emit(EVENTS.ACCOUNT_ADDED, id, name)
        return id
      },

      markRemovalPending: id => {
        if (get().pendingRemovals.includes(id)) return
        set(state => {
          state.pendingRemovals.push(id)
        })
      },

      finishRemoval: id => {
        // Until the last write succeeds, the persisted room and pending request can both be retried.
        eventEmitter.emit(EVENTS.ACCOUNT_REMOVED, id)
        clearAccountStorage(id)
        set(state => {
          const index = state.accounts.findIndex(room => room.id === id)
          if (index !== -1) state.accounts.splice(index, 1)
          delete state.roomPages[id]
          state.pendingRemovals = state.pendingRemovals.filter(pending => pending !== id)
          if (state.currentAccountId === id) {
            state.currentAccountId = state.accounts[index]?.id ?? state.accounts.at(-1)?.id ?? ''
          }
        })
      },

      openRoomPage: (id, page) => {
        const { accounts, currentAccountId, roomPages } = get()
        if (!accounts.some(room => room.id === id)) return
        if (currentAccountId === id && roomPages[id] === page) return
        set(state => {
          state.currentAccountId = id
          state.roomPages[id] = page
        })
      },

      getCurrentAccount: () =>
        get().accounts.find(account => account.id === get().currentAccountId),

      updateAccountName: (id, name) =>
        set(state => {
          const room = state.accounts.find(room => room.id === id)
          if (room) room.name = name
        }),
    })),
    {
      name: 'accounts-storage',
      merge: (saved, initial) => {
        const previous = saved as Partial<AccountsStore> | undefined
        const accounts = previous?.accounts ?? initial.accounts
        const currentId = previous?.currentAccountId
        const currentAccountId =
          accounts.find(room => room.id === currentId)?.id ?? accounts[0]?.id ?? ''
        return {
          ...initial,
          accounts,
          currentAccountId,
          roomPages: previous?.roomPages ?? {},
          pendingRemovals: previous?.pendingRemovals ?? [],
        }
      },
    },
  ),
)

export function roomExists(id: string) {
  return useAccounts.getState().accounts.some(room => room.id === id)
}

export function roomCanRun(id: string) {
  return roomExists(id) && !useAccounts.getState().pendingRemovals.includes(id)
}

const removalRequests = new Map<string, Promise<void>>()

export function removeRoom(id: string): Promise<void> {
  const running = removalRequests.get(id)
  if (running) return running
  const store = useAccounts.getState()
  if (!roomExists(id) && !store.pendingRemovals.includes(id)) return Promise.resolve()
  store.markRemovalPending(id)
  const request = window.ipcRenderer
    .invoke(IPC_CHANNELS.account.remove, id)
    .then(() => useAccounts.getState().finishRemoval(id))
    .finally(() => removalRequests.delete(id))
  removalRequests.set(id, request)
  return request
}
