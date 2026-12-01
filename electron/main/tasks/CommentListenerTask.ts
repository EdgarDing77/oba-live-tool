import { Result } from '@praha/byethrow'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import type { ScopedLogger } from '#/logger'
import type { ICommentListener } from '#/platforms/IPlatform'
import { commentExportService } from '#/services/CommentExportService'
import { WebSocketService } from '#/services/WebSocketService'
import windowManager from '#/windowManager'
import { createTask } from './BaseTask'
import { TaskStopReason } from './ITask'

const TASK_NAME = '自动回复'

export function createCommentListenerTask(
  platform: ICommentListener,
  config: CommentListenerConfig,
  account: Account,
  _logger: ScopedLogger,
  platformName: string,
) {
  const logger = _logger.scope(TASK_NAME)
  let wsService: WebSocketService | null
  /** 实时数据落盘开关是否已经生效 */
  let exportEnabled = false

  async function startExport() {
    exportEnabled = true
    try {
      await commentExportService.open({
        platform: platformName,
        accountId: account.id,
        accountName: account.name,
        source: config.source,
      })
    } catch (err) {
      // 落盘失败不应该影响评论监听本身
      exportEnabled = false
      logger.error('启动实时数据落盘失败：', err)
    }
  }

  function stopExport() {
    if (!exportEnabled) return
    exportEnabled = false
    commentExportService.close(account.id)
  }

  async function execute() {
    try {
      if (config.ws) {
        wsService = new WebSocketService()
        // WebSocket 服务启动失败不会影响评论监听
        wsService.start(config.ws.port).catch(err => {
          wsService?.stop(err)
          wsService = null
        })
      }
      if (config.dataExport?.enable) {
        await startExport()
      }
      await platform.startCommentListener(broadcastMessage, config.source)
      logger.info('开始监听评论')
    } catch (err) {
      // 失败了还要告诉渲染层关闭按钮
      windowManager.send(IPC_CHANNELS.tasks.autoReply.listenerStopped, account.id)
      task.stop(TaskStopReason.ERROR, err)
    }
  }

  function broadcastMessage(message: LiveMessage) {
    const comment: LiveMessage = {
      ...message,
      time: Date.now(),
    }
    windowManager.send(IPC_CHANNELS.tasks.autoReply.showComment, {
      accountId: account.id,
      comment: comment,
    })

    wsService?.broadcast(comment)

    // 落盘到本地文件，不依赖外部客户端连接
    if (exportEnabled) {
      commentExportService.append(account.id, comment)
    }
  }

  function updateConfig(cfg: Partial<CommentListenerConfig>) {
    if (cfg.ws && cfg.ws.port !== config.ws?.port) {
      config.ws = cfg.ws
      if (!wsService) {
        wsService = new WebSocketService()
      }
      wsService.stop()
      wsService.start(config.ws.port).catch(err => {
        wsService?.stop(err)
        wsService = null
      })
    }
    if (cfg.source && config.source !== cfg.source) {
      config.source = cfg.source
      commentExportService.setSource(account.id, cfg.source)
      platform.stopCommentListener()
      platform.startCommentListener(broadcastMessage, cfg.source)
    }
    if (cfg.dataExport) {
      config.dataExport = cfg.dataExport
      if (cfg.dataExport.enable && !exportEnabled) {
        startExport()
      } else if (!cfg.dataExport.enable && exportEnabled) {
        stopExport()
      }
    }
    return Result.succeed()
  }

  const task = createTask(
    {
      taskName: TASK_NAME,
      logger,
    },
    {
      onStart: async () => {
        await execute()
      },
      onStop: () => {
        platform.stopCommentListener()
        wsService?.stop()
        wsService = null
        stopExport()
      },
    },
  )

  return Result.succeed({
    ...task,
    updateConfig,
  })
}
