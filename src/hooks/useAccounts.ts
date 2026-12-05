import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import { EVENTS, eventEmitter } from '@/utils/events'

interface Account {
  id: string
  name: string
}

interface AccountsStore {
  accounts: Account[]
  currentAccountId: string
  roomPages: Record<string, string>
  addAccount: (name: string) => string
  removeAccount: (id: string) => void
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

      addAccount: (name: string) => {
        const newId = crypto.randomUUID()
        set(state => {
          state.accounts.push({
            id: newId,
            name,
          })
          eventEmitter.emit(EVENTS.ACCOUNT_ADDED, newId, name)
        })
        return newId
      },

      removeAccount: (id: string) => {
        set(state => {
          if (id === 'default') {
            return
          }
          delete state.roomPages[id]
          state.accounts = state.accounts.filter(acc => acc.id !== id)
          if (state.currentAccountId === id) {
            state.currentAccountId = 'default'
          }
          eventEmitter.emit(EVENTS.ACCOUNT_REMOVED, id)
        })
      },

      openRoomPage: (id, page) => {
        const { currentAccountId, roomPages } = get()
        if (currentAccountId === id && roomPages[id] === page) return
        set(state => {
          state.currentAccountId = id
          state.roomPages[id] = page
        })
      },

      getCurrentAccount: () => {
        return get().accounts.find(acc => acc.id === get().currentAccountId)
      },

      updateAccountName: (id: string, name: string) => {
        set(state => {
          const account = state.accounts.find(acc => acc.id === id)
          if (account) {
            account.name = name
            // eventEmitter.emit(EVENTS.ACCOUNT_UPDATED, id, name)
          }
        })
      },
    })),
    {
      name: 'accounts-storage',
    },
  ),
)
