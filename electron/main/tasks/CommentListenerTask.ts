import { Result } from '@praha/byethrow'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import type { ScopedLogger } from '#/logger'
import type { ICommentListener } from '#/platforms/IPlatform'
import { commentExportService } from '#/services/CommentExportService'
import { WebSocketService } from '#/services/WebSocketService'
import windowManager from '#/windowManager'
import { createTask } from './BaseTask'
import { TaskStopReason } from './ITask'

const activeSessions = new Map<string, CommentSessionInfo>()

export function getCurrentCommentSession(accountId: string) {
  return activeSessions.get(accountId) ?? null
}

export function isCurrentCommentSession(accountId: string, sessionId: string) {
  return activeSessions.get(accountId)?.id === sessionId
}

export function createCommentListenerTask(
  platform: ICommentListener,
  config: CommentListenerConfig,
  account: Account,
  _logger: ScopedLogger,
  platformName: string,
) {
  const logger = _logger.scope('自动回复')
  const scope = { platform: platformName, accountId: account.id }
  let wsService: WebSocketService | undefined
  let session: CommentSessionInfo | undefined
  const retiredBroadcasts = new Set<string>()
  const recentIds = new Set<string>()

  function selectSession(broadcastId?: string) {
    if (session && (!broadcastId || broadcastId === session.broadcastId)) return session
    const next = commentExportService.select(
      scope,
      broadcastId,
      broadcastId ? undefined : config.resumeSessionId,
    )
    if (session) {
      if (session.broadcastId) retiredBroadcasts.add(session.broadcastId)
      else if (broadcastId) commentExportService.markUnconfirmed(session)
      commentExportService.close(session)
    }
    recentIds.clear()
    session = next
    activeSessions.set(account.id, session)
    windowManager.send(IPC_CHANNELS.tasks.autoReply.sessionChanged, account.id, session)
    return session
  }

  function broadcastMessage(message: LiveMessage, broadcastId?: string) {
    if (!task.isRunning() || (broadcastId && retiredBroadcasts.has(broadcastId))) return
    const current = selectSession(broadcastId)
    if (message.msg_id) {
      const key = JSON.stringify([message.msg_type, message.msg_id])
      if (recentIds.has(key)) return
      recentIds.add(key)
      if (recentIds.size > 2048) {
        const oldest = recentIds.values().next().value
        if (oldest !== undefined) recentIds.delete(oldest)
      }
    }
    const comment = { ...message, time: Date.now() }
    windowManager.send(IPC_CHANNELS.tasks.autoReply.showComment, {
      accountId: account.id,
      sessionId: current.id,
      comment,
    })
    wsService?.broadcast({ ...comment, account_id: account.id, session_id: current.id })
    if (config.dataExport?.enable) {
      try {
        commentExportService.append(current, account.name, config.source, comment, error =>
          task.stop(TaskStopReason.ERROR, error),
        )
      } catch (error) {
        task.stop(TaskStopReason.ERROR, error)
      }
    }
  }

  const task = createTask(
    { taskName: '自动回复', logger },
    {
      onStart: async () => {
        selectSession()
        if (config.ws) {
          const server = new WebSocketService()
          wsService = server
          server.start(config.ws.port).catch(error => {
            server.stop(error)
            if (wsService === server) wsService = undefined
          })
        }
        await platform.startCommentListener(
          broadcastMessage,
          config.source,
          id => {
            if (task.isRunning() && !retiredBroadcasts.has(id)) selectSession(id)
          },
          error => task.stop(TaskStopReason.ERROR, error),
        )
        if (task.isRunning()) logger.info('开始监听评论')
      },
      onStop: () => {
        if (session) {
          commentExportService.close(session)
          if (activeSessions.get(account.id) === session) activeSessions.delete(account.id)
        }
        platform.stopCommentListener()
        wsService?.stop()
      },
    },
  )
  task.addStopListener((_, reason, error) => {
    const detail = reason === TaskStopReason.ERROR ? String(error) : undefined
    windowManager.send(IPC_CHANNELS.tasks.autoReply.listenerStopped, account.id, detail)
  })
  return Result.succeed(task)
}
