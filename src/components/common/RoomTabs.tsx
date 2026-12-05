import { Plus } from 'lucide-react'
import { memo, useState } from 'react'
import { useMatch, useNavigate } from 'react-router'
import { useAccounts } from '@/hooks/useAccounts'
import { useAutoMessageStore } from '@/hooks/useAutoMessage'
import { useAutoPopUpStore } from '@/hooks/useAutoPopUp'
import { useAutoReplyStore } from '@/hooks/useAutoReply'
import { useLiveControlStore } from '@/hooks/useLiveControl'
import { useToast } from '@/hooks/useToast'
import { cn } from '@/lib/utils'
import { RoomProfileAction } from '@/pages/SettingsPage/components/RoomProfileAction'
import { roomPath } from '@/router/RoomWorkspace'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { Input } from '../ui/input'
import { Tabs, TabsList, TabsTrigger } from '../ui/tabs'

const RoomTab = memo(function RoomTab({ account }: { account: Account }) {
  const { id, name } = account
  const connection = useLiveControlStore(s => s.contexts[id]?.isConnected ?? 'disconnected')
  const popup = useAutoPopUpStore(s => s.contexts[id]?.isRunning)
  const message = useAutoMessageStore(s => s.contexts[id]?.isRunning)
  const listening = useAutoReplyStore(s => s.contexts[id]?.isListening === 'listening')
  const replying = useAutoReplyStore(s => s.contexts[id]?.isRunning)
  const status = { connected: '已连接', connecting: '连接中', disconnected: '未连接' }[connection]
  const tasks = [popup && '弹窗', message && '发言', listening && '监听', replying && '回复']
    .filter(Boolean)
    .join(' · ')

  return (
    <TabsTrigger
      value={id}
      id={`room-tab-${id}`}
      aria-controls="room-workspace"
      className="h-auto min-w-32 max-w-64 shrink-0 flex-col items-start gap-1 px-3 py-2"
    >
      <span className="flex w-full items-center gap-2">
        <span
          className={cn(
            'size-2 shrink-0 rounded-full',
            connection === 'connected'
              ? 'bg-emerald-500'
              : connection === 'connecting'
                ? 'bg-amber-500'
                : 'bg-slate-300',
          )}
        />
        <span className="truncate">{name}</span>
      </span>
      <span className="text-xs font-normal text-muted-foreground">
        {[status, tasks].filter(Boolean).join(' · ')}
      </span>
    </TabsTrigger>
  )
})

export function RoomTabs() {
  const accounts = useAccounts(s => s.accounts)
  const addAccount = useAccounts(s => s.addAccount)
  const activeId = useMatch('/rooms/:roomId/*')?.params.roomId
  const navigate = useNavigate()
  const { toast } = useToast()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')

  function openRoom(id: string) {
    navigate(roomPath(id, useAccounts.getState().roomPages[id]))
  }

  function addRoom() {
    const trimmed = name.trim()
    if (!trimmed || accounts.some(a => a.name === trimmed)) {
      toast.error(trimmed ? '直播间名称已存在' : '请输入直播间名称')
      return
    }
    const id = addAccount(trimmed)
    setAdding(false)
    openRoom(id)
  }

  return (
    <div className="flex min-w-0 items-center gap-3 border-b bg-muted/40 px-4 py-2">
      <Tabs
        value={activeId ?? ''}
        activationMode="manual"
        onValueChange={openRoom}
        className="min-w-0 overflow-x-auto"
      >
        <TabsList
          aria-label="直播间工作台"
          className="h-auto justify-start gap-1 bg-transparent p-0"
        >
          {accounts.map(account => (
            <RoomTab key={account.id} account={account} />
          ))}
        </TabsList>
      </Tabs>
      <Button
        variant="outline"
        size="sm"
        className="shrink-0"
        onClick={() => {
          setName('')
          setAdding(true)
        }}
      >
        <Plus className="size-4" /> 添加直播间
      </Button>
      <RoomProfileAction removeRoom roomId={activeId ?? ''} />
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>添加直播间</DialogTitle>
            <DialogDescription>使用易于识别的名称，方便同时管理多个直播间。</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={event => {
              event.preventDefault()
              addRoom()
            }}
          >
            <Input
              autoFocus
              aria-label="直播间名称"
              placeholder="直播间名称"
              value={name}
              onChange={event => setName(event.target.value)}
            />
            <Button type="submit">添加</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
