import { EraserIcon, TrashIcon } from 'lucide-react'
import { useState } from 'react'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { useAccounts } from '@/hooks/useAccounts'
import { useChromeConfigStore } from '@/hooks/useChromeConfig'
import { useCurrentLiveControl } from '@/hooks/useLiveControl'
import { useToast } from '@/hooks/useToast'

export function RoomProfileAction({ removeRoom = false }: { removeRoom?: boolean }) {
  const room = useAccounts(s => s.getCurrentAccount())
  const connection = useCurrentLiveControl(s => s.isConnected)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const { toast } = useToast()
  if (!room) return null
  const { id, name } = room
  const locked = connection !== 'disconnected' || (removeRoom && id === 'default')
  const label = removeRoom ? '删除直播间' : '清除浏览器资料'

  async function confirm() {
    if (busy || locked) return
    setBusy(true)
    setFailure('')
    try {
      await window.ipcRenderer.invoke(IPC_CHANNELS.chrome.resetRoomProfile, id)
      useChromeConfigStore.getState().setStorageState(id, '')
      if (removeRoom) useAccounts.getState().removeAccount(id)
      setOpen(false)
      toast.success(removeRoom ? `已删除直播间「${name}」` : `已清除「${name}」的浏览器资料`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setFailure(`清理未完成 · ${message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button
        variant="destructive"
        size="sm"
        disabled={busy || locked}
        onClick={() => {
          setFailure('')
          setOpen(true)
        }}
      >
        {removeRoom ? <TrashIcon /> : <EraserIcon />}
        {removeRoom && id === 'default'
          ? '默认直播间'
          : connection !== 'disconnected'
            ? '请先断开此直播间'
            : label}
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={value => {
          if (!busy) setOpen(value)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {removeRoom ? `删除直播间「${name}」？` : `清除「${name}」的浏览器资料？`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {removeRoom
                ? '将删除本机上的直播间配置、任务设置及此房间所有平台的浏览器资料。'
                : '将清除本直播间在所有平台的登录信息、站点数据和缓存，下次连接需要重新登录。'}
              已归档的直播评论会保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy || locked}
              onClick={event => {
                event.preventDefault()
                void confirm()
              }}
            >
              {busy ? '正在清理…' : removeRoom ? '确认删除' : '确认清除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
