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
import { removeRoom, roomExists, useAccounts } from '@/hooks/useAccounts'
import { useChromeConfigStore } from '@/hooks/useChromeConfig'
import { useLiveControlStore } from '@/hooks/useLiveControl'
import { useToast } from '@/hooks/useToast'

interface RoomProfileActionProps {
  removeRoom?: boolean
  roomId?: string
  label?: string
}

export function RoomProfileAction({
  removeRoom: deleting = false,
  roomId,
  label,
}: RoomProfileActionProps) {
  const room = useAccounts(s => s.accounts.find(a => a.id === (roomId ?? s.currentAccountId)))
  const [target, setTarget] = useState<Account>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const connection = useLiveControlStore(
    s => s.contexts[target?.id ?? room?.id ?? '']?.isConnected ?? 'disconnected',
  )
  const { toast } = useToast()
  const locked = !deleting && connection !== 'disconnected'
  const actionLabel = label ?? (deleting ? '删除直播间' : '清除浏览器资料')

  async function confirm() {
    if (!target || busy || locked) return
    const { id, name } = target
    setBusy(true)
    setFailure('')
    try {
      if (deleting) {
        await removeRoom(id)
      } else {
        await window.ipcRenderer.invoke(IPC_CHANNELS.chrome.resetRoomProfile, id)
        if (roomExists(id)) useChromeConfigStore.getState().setStorageState(id, '')
      }
      setTarget(undefined)
      toast.success(deleting ? `已删除直播间「${name}」` : `已清除「${name}」的浏览器资料`)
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
        className="shrink-0"
        title={room ? `${actionLabel} · ${room.name}` : '请先选择直播间'}
        disabled={!room || busy || locked}
        onClick={() => {
          setFailure('')
          setTarget(room)
        }}
      >
        {deleting ? <TrashIcon /> : <EraserIcon />}
        {locked ? '请先断开此直播间' : actionLabel}
      </Button>
      <AlertDialog
        open={Boolean(target)}
        onOpenChange={open => {
          if (!open && !busy) setTarget(undefined)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleting
                ? `删除直播间「${target?.name}」？`
                : `清除「${target?.name}」的浏览器资料？`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleting
                ? '将停止此房间运行中的任务，断开连接，并删除本机的房间配置、任务设置及其所有平台的浏览器资料。'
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
            <AlertDialogCancel disabled={busy}>{failure ? '关闭' : '取消'}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy || locked}
              onClick={event => {
                event.preventDefault()
                void confirm()
              }}
            >
              {busy ? '正在清理…' : deleting ? '确认删除' : '确认清除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
