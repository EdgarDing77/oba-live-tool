import { useEffect, useState } from 'react'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import { AUTO_REPLY } from '@/constants'
import { roomCanRun, roomExists, useAccounts } from './useAccounts'
import { useAutoMessageStore } from './useAutoMessage'
import { useAutoPopUpStore } from './useAutoPopUp'
import { getSavedReplySessions, useAutoReplyStore, useRoomCommentHandler } from './useAutoReply'
import { useLiveControlStore } from './useLiveControl'
import { useToast } from './useToast'

export function useRoomRuntime() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const handleComment = useRoomCommentHandler()
  const { toast } = useToast()

  // biome-ignore lint/correctness/useExhaustiveDependencies: retry starts a new snapshot request
  useEffect(() => {
    let active = true
    let syncing = true
    let revision = 0
    const savedReplies = getSavedReplySessions()
    const buffered = new Map<string, { comment: LiveMessage; sessionId: string }[]>()
    const api = window.ipcRenderer
    const { liveControl, autoPopUp, autoMessage, autoReply } = IPC_CHANNELS.tasks
    const live = useLiveControlStore.getState()
    const reply = useAutoReplyStore.getState()
    const popup = useAutoPopUpStore.getState()
    const messages = useAutoMessageStore.getState()
    const name = (id: string) =>
      useAccounts.getState().accounts.find(a => a.id === id)?.name ?? '直播间'

    // Listen first. A state transition in flight invalidates the snapshot, then we read it again.
    const unsubscribe = [
      api.on(liveControl.connectedEvent, id => {
        if (!roomExists(id)) return
        revision++
        live.setIsConnected(id, 'connected')
      }),
      api.on(liveControl.disconnectedEvent, id => {
        if (!roomExists(id)) return
        revision++
        delete savedReplies[id]
        live.setIsConnected(id, 'disconnected')
        live.setAccountName(id, null)
        reply.setSession(id)
        popup.setIsRunning(id, false)
        messages.setIsRunning(id, false)
        toast.error(`${name(id)} 已断开连接`)
      }),
      api.on(liveControl.notifyAccountName, result => {
        if (result.ok && roomExists(result.accountId)) {
          revision++
          live.setAccountName(result.accountId, result.accountName || '')
        }
      }),
      api.on(autoMessage.stoppedEvent, id => {
        if (!roomExists(id)) return
        revision++
        messages.setIsRunning(id, false)
        toast.error(`${name(id)} 自动发言已停止`)
      }),
      api.on(autoPopUp.stoppedEvent, id => {
        if (!roomExists(id)) return
        revision++
        popup.setIsRunning(id, false)
        toast.error(`${name(id)} 自动弹窗已停止`)
      }),
      api.on(autoReply.listenerStopped, (id, error) => {
        if (!roomExists(id)) return
        revision++
        delete savedReplies[id]
        reply.setIsListening(id, error ? 'error' : 'stopped')
        if (error) toast.error(`${name(id)} 评论监听已停止 · ${error}`)
      }),
      api.on(autoReply.sessionChanged, (id, session) => {
        if (!roomExists(id)) return
        revision++
        if (savedReplies[id] !== session.id) delete savedReplies[id]
        reply.setSession(id, session)
      }),
      api.on(autoReply.showComment, ({ accountId, comment, sessionId }) => {
        if (!roomCanRun(accountId)) return
        if (!syncing) {
          handleComment(comment, accountId, sessionId)
          return
        }
        const rows = buffered.get(accountId) ?? []
        if (rows.length >= AUTO_REPLY.MAX_COMMENTS) rows.shift()
        rows.push({ comment, sessionId })
        buffered.set(accountId, rows)
      }),
    ]

    async function restore() {
      while (active) {
        const atRequest = revision
        const rooms = await api.invoke(liveControl.snapshot)
        if (!active) return
        if (atRequest !== revision) continue
        for (const room of rooms) {
          const id = room.accountId
          if (!roomExists(id)) continue
          live.setPlatform(id, room.platform)
          live.setIsConnected(id, room.status)
          live.setAccountName(id, room.accountName)
          popup.setIsRunning(id, room.tasks.includes('auto-popup'))
          messages.setIsRunning(id, room.tasks.includes('auto-comment'))
          reply.setSession(id, room.commentSession ?? undefined)
          const listening = room.tasks.includes('comment-listener')
          reply.setIsListening(id, listening ? 'listening' : 'stopped')
          reply.setIsRunning(
            id,
            Boolean(
              roomCanRun(id) &&
                listening &&
                room.commentSession &&
                savedReplies[id] === room.commentSession.id,
            ),
          )
          delete savedReplies[id]
        }
        for (const id of Object.keys(savedReplies)) {
          if (roomExists(id)) reply.setIsRunning(id, false)
        }
        syncing = false
        for (const [id, entries] of buffered) {
          if (!roomCanRun(id)) continue
          for (const { comment, sessionId } of entries) handleComment(comment, id, sessionId)
        }
        buffered.clear()
        setStatus('ready')
        return
      }
    }

    setStatus('loading')
    restore().catch(() => {
      if (active) setStatus('error')
    })
    return () => {
      active = false
      for (const off of unsubscribe) off()
      buffered.clear()
    }
  }, [attempt, handleComment, toast])

  return { status, retry: () => setAttempt(n => n + 1) }
}
