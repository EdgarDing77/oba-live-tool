import { RefreshCwIcon, TerminalIcon } from 'lucide-react'
import { Suspense, useEffect } from 'react'
import { Outlet, useMatch } from 'react-router'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import LogDisplayer from '@/components/common/LogDisplayer'
import Sidebar from '@/components/common/Sidebar'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { Toaster } from '@/components/ui/toaster'
import { useDevMode } from '@/hooks/useDevMode'
import { Header } from './components/common/Header'
import { useIpcListener } from './hooks/useIpc'
import './App.css'
import { Button } from './components/ui/button'
import { UpdateDialog } from './components/update/UpdateDialog'
import { removeRoom, roomExists, useAccounts } from './hooks/useAccounts'
import { useGlobalPopupShortcuts } from './hooks/useAutoPopUp'
import { useChromeConfigStore } from './hooks/useChromeConfig'
import { useRoomRuntime } from './hooks/useRoomRuntime'
import { useToast } from './hooks/useToast'
import { useUpdateConfigStore, useUpdateStore } from './hooks/useUpdate'

function useGlobalIpcListener() {
  const setStorageState = useChromeConfigStore(s => s.setStorageState)
  const enableAutoCheckUpdate = useUpdateConfigStore(s => s.enableAutoCheckUpdate)
  const handleUpdate = useUpdateStore.use.handleUpdate()
  useIpcListener(IPC_CHANNELS.chrome.saveState, (id, state) => {
    if (roomExists(id)) setStorageState(id, state)
  })

  useIpcListener(IPC_CHANNELS.app.notifyUpdate, info => {
    if (enableAutoCheckUpdate) {
      handleUpdate(info)
    }
  })
}

function RoomShortcuts({ accountId }: { accountId: string }) {
  useGlobalPopupShortcuts(accountId)
  return null
}

function App() {
  const { enabled: devMode } = useDevMode()
  const accounts = useAccounts(s => s.accounts)
  const roomId = useMatch('/rooms/:roomId/*')?.params.roomId

  useGlobalIpcListener()
  const runtime = useRoomRuntime()
  const { toast } = useToast()
  useEffect(() => {
    let active = true
    const store = useAccounts.getState()
    for (const id of store.pendingRemovals) {
      const name = store.accounts.find(room => room.id === id)?.name ?? '直播间'
      removeRoom(id).catch(() => {
        if (active) toast.error(`「${name}」删除未完成，可从直播间标签旁重试。`)
      })
    }
    return () => {
      active = false
    }
  }, [toast])

  const handleRefresh = () => {
    window.location.reload()
  }

  const handleToggleDevTools = async () => {
    await window.ipcRenderer.invoke(IPC_CHANNELS.chrome.toggleDevTools)
  }

  return (
    <>
      {accounts.map(account => (
        <RoomShortcuts key={account.id} accountId={account.id} />
      ))}
      <ContextMenu>
        <ContextMenuTrigger disabled={!devMode} className="min-h-screen">
          <div className="flex flex-col h-screen bg-gray-50">
            {/* 头部标题 */}
            <Header />

            {/* 主体内容 */}
            <div className="flex-1 flex overflow-hidden">
              {/* 侧边栏 */}
              <Sidebar />

              {/* 主要内容区域 */}
              <main
                id="room-workspace"
                role={roomId ? 'tabpanel' : undefined}
                aria-labelledby={roomId ? `room-tab-${roomId}` : undefined}
                className="min-w-0 flex-1 overflow-y-auto px-6"
              >
                <Suspense
                  fallback={
                    <p role="status" className="py-8 text-sm text-muted-foreground">
                      正在加载页面…
                    </p>
                  }
                >
                  {runtime.status === 'ready' ? (
                    <Outlet />
                  ) : (
                    <div
                      role="status"
                      className="flex items-center gap-3 py-8 text-sm text-muted-foreground"
                    >
                      {runtime.status === 'loading' ? (
                        '正在读取直播间状态…'
                      ) : (
                        <>
                          无法读取直播间状态。
                          <Button variant="outline" onClick={runtime.retry}>
                            重试
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </Suspense>
              </main>
            </div>

            {/* 下半部分：日志显示器 */}
            <div className="h-[180px] bg-white border-t shadow-inner">
              <LogDisplayer />
            </div>
          </div>
          <UpdateDialog />
        </ContextMenuTrigger>
        {devMode && (
          <ContextMenuContent>
            <ContextMenuItem onClick={handleRefresh}>
              <RefreshCwIcon className="mr-2 h-4 w-4" />
              <span>刷新页面</span>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={handleToggleDevTools}>
              <TerminalIcon className="mr-2 h-4 w-4" />
              <span>开发者工具</span>
            </ContextMenuItem>
          </ContextMenuContent>
        )}
      </ContextMenu>
      <Toaster />
    </>
  )
}

export default App
