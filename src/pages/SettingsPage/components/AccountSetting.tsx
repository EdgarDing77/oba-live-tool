import { useState } from 'react'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import { useAccounts } from '@/hooks/useAccounts'
import { useToast } from '@/hooks/useToast'
import { Button } from '../../../components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../components/ui/card'
import { Input } from '../../../components/ui/input'

import { RoomProfileAction } from './RoomProfileAction'

export function AccountSetting() {
  const { accounts, currentAccountId, updateAccountName } = useAccounts()
  const { toast } = useToast()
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
          <RoomProfileAction removeRoom label="删除此直播间" />
        </div>
      </CardContent>
    </Card>
  )
}
