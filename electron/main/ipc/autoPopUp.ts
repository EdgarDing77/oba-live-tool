import { Result } from '@praha/byethrow'
import { throttle } from 'lodash-es'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import { createLogger } from '#/logger'
import { accountManager } from '#/managers/AccountManager'
import { registerRoomShortcuts, unregisterRoomShortcuts } from '#/managers/RoomShortcuts'
import { typedIpcMainHandle } from '#/utils'

const TASK_NAME = '自动弹窗'
const TASK_TYPE = 'auto-popup'

// IPC 处理程序
function setupIpcHandlers() {
  typedIpcMainHandle(IPC_CHANNELS.tasks.autoPopUp.start, async (_, accountId, config) => {
    return await Result.pipe(
      accountManager.getSession(accountId),
      Result.andThen(accountSession => accountSession.startTask({ type: TASK_TYPE, config })),
      Result.inspectError(error => {
        const logger = createLogger(`@${accountManager.getAccountName(accountId)}`).scope(TASK_NAME)
        logger.error('启动任务失败：', error)
      }),
      async result => Result.isSuccess(await result),
    )
  })

  typedIpcMainHandle(IPC_CHANNELS.tasks.autoPopUp.stop, async (_, accountId) => {
    return Result.pipe(
      accountManager.getSession(accountId),
      Result.inspect(accountSession => accountSession.stopTask(TASK_TYPE)),
      Result.inspectError(error => {
        const logger = createLogger(`@${accountManager.getAccountName(accountId)}`).scope(TASK_NAME)
        logger.error('停止任务失败：', error)
      }),
      r => Result.isSuccess(r),
    )
  })

  typedIpcMainHandle(IPC_CHANNELS.tasks.autoPopUp.updateConfig, async (_, accountId, newConfig) => {
    const logger = createLogger(`@${accountManager.getAccountName(accountId)}`).scope(TASK_NAME)
    Result.pipe(
      accountManager.getSession(accountId),
      Result.andThen(accountSession => accountSession.updateTaskConfig(TASK_TYPE, newConfig)),
      Result.inspect(_ => logger.info('更新配置成功')),
      Result.inspectError(error => logger.error('更新配置失败：', error)),
    )
  })

  typedIpcMainHandle(IPC_CHANNELS.tasks.autoPopUp.registerShortcuts, (_, accountId, shortcuts) => {
    const logger = createLogger(`@${accountManager.getAccountName(accountId)}`).scope('快捷键弹窗')
    if (Result.isFailure(accountManager.getSession(accountId))) {
      return shortcuts.map(shortcut => shortcut.accelerator)
    }
    const apply = throttle(
      (goodsIds: number[]) => {
        Result.pipe(
          accountManager.getSession(accountId),
          Result.andThen(session =>
            session.updateTaskConfig(TASK_TYPE, { goodsIds, goodsItems: [] }),
          ),
          Result.inspect(() => logger.info(`切换到商品组[${goodsIds.join(',')}]`)),
          Result.inspectError(error => logger.error('切换失败：', error)),
        )
      },
      1000,
      { trailing: false },
    )
    return registerRoomShortcuts(accountId, shortcuts, apply)
  })

  typedIpcMainHandle(IPC_CHANNELS.tasks.autoPopUp.unregisterShortcuts, (_, accountId) => {
    unregisterRoomShortcuts(accountId)
  })
}

export function setupAutoPopUpIpcHandlers() {
  setupIpcHandlers()
}
