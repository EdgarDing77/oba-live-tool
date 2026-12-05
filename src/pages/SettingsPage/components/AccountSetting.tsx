import { useMemoizedFn } from 'ahooks'
import { BanIcon, TrashIcon } from 'lucide-react'
import { useState } from 'react'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import { useAccounts } from '@/hooks/useAccounts'
import { useCurrentLiveControl } from '@/hooks/useLiveControl'
import { useToast } from '@/hooks/useToast'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../../components/ui/alert-dialog'
import { Button } from '../../../components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../components/ui/card'
import { Input } from '../../../components/ui/input'

export function AccountSetting() {
  const { accounts, removeAccount, currentAccountId, updateAccountName } = useAccounts()
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)
  const { toast } = useToast()
  const isConnected = useCurrentLiveControl(context => context.isConnected)
  const currentAccount = accounts.find(acc => acc.id === currentAccountId)
  const [name, setName] = useState(currentAccount?.name ?? '')
  const renameRoom = () => {
    const trimmed = name.trim()
    if (!trimmed || accounts.some(a => a.id !== currentAccountId && a.name === trimmed)) {
      toast.error(trimmed ? '直播间名称已存在' : '请输入直播间名称')
      return
    }
    updateAccountName(currentAccountId, trimmed)
    void window.ipcRenderer.invoke(IPC_CHANNELS.account.switch, {
      account: { id: currentAccountId, name: trimmed },
    })
    setName(trimmed)
    toast.success('直播间名称已保存')
  }
  const handleDeleteAccount = useMemoizedFn(() => {
    if (currentAccountId === 'default' || isConnected !== 'disconnected') return
    removeAccount(currentAccountId)
    setIsDeleteDialogOpen(false)
    toast.success('直播间配置已删除')
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>直播间资料</CardTitle>
        <CardDescription>此名称用于识别本机的直播间工作台。</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="flex gap-2"
          onSubmit={e => {
            e.preventDefault()
            renameRoom()
          }}
        >
          <Input aria-label="直播间名称" value={name} onChange={e => setName(e.target.value)} />
          <Button variant="outline" disabled={name.trim() === currentAccount?.name}>
            保存名称
          </Button>
        </form>
        <div className="flex items-center justify-between rounded-lg">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">直播间 </span>
            <span className="font-medium">{currentAccount?.name}</span>
          </div>
          {currentAccountId !== 'default' ? (
            isConnected === 'disconnected' ? (
              <Button
                variant="destructive"
                size="sm"
                className="gap-2"
                onClick={() => setIsDeleteDialogOpen(true)}
              >
                <TrashIcon className="h-4 w-4" />
                <span>删除直播间</span>
              </Button>
            ) : (
              <Button variant="destructive" size="sm" className="gap-2" disabled>
                <TrashIcon className="h-4 w-4" />
                <span>请先断开中控台连接</span>
              </Button>
            )
          ) : (
            <Button disabled size="sm" className="gap-2">
              <BanIcon className="h-4 w-4" />
              <span>默认直播间</span>
            </Button>
          )}
        </div>

        <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>确认删除「{currentAccount?.name}」的本地配置？</AlertDialogTitle>
              <AlertDialogDescription>将从本机移除该直播间及其任务配置。</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={handleDeleteAccount}>确认</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  )
}
