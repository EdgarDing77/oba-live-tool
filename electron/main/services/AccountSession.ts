import { Result } from '@praha/byethrow'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import { TaskNotSupportedError } from '#/errors/AppError'
import { createLogger } from '#/logger'
import {
  type BrowserConfig,
  type BrowserSession,
  browserManager,
} from '#/managers/BrowserSessionManager'
import { platformFactory } from '#/platforms'
import {
  type IPlatform,
  isCommentListener,
  isPerformComment,
  isPerformPopup,
  isPinComment,
  isSendRedPacket,
} from '#/platforms/IPlatform'
import { createAutoCommentTask } from '#/tasks/AutoCommentTask'
import { createAutoPopupTask } from '#/tasks/AutoPopupTask'
import {
  createCommentListenerTask,
  getCurrentCommentSession,
  isCurrentCommentSession,
} from '#/tasks/CommentListenerTask'
import type { ITask } from '#/tasks/ITask'
import { createPinCommentTask } from '#/tasks/PinCommentTask'
import { RoomTasks } from '#/tasks/RoomTasks'
import { createSendBatchMessageTask } from '#/tasks/SendBatchMessageTask'
import windowManager from '#/windowManager'

export class AccountSession {
  private platform: IPlatform
  private browserSession: BrowserSession | null = null
  private tasks = new RoomTasks(task => {
    if (
      task.type === 'send-batch-messages' &&
      task.config.sessionId &&
      !isCurrentCommentSession(this.account.id, task.config.sessionId)
    ) {
      return Result.fail(new Error('评论场次已结束'))
    }
    return makeTask(task, this.platform, this.account, this.logger)
  })
  private sendingRedPacket = false
  private accountName: string | null = null
  private connection?: Promise<void>
  private closed = false
  isReady = false

  constructor(
    readonly platformName: LiveControlPlatform,
    private account: Account,
    private onPageClosed: () => void,
    private logger = createLogger(`@${account.name}`),
  ) {
    this.platform = new platformFactory[platformName]()
  }

  get isClosed() {
    return this.closed
  }

  connect(config: BrowserConfig) {
    this.connection ??= this.open(config)
    return this.connection
  }

  private ensureOpen() {
    if (this.closed) throw new Error('连接已取消')
  }

  private async openBrowser(headless: boolean, chromePath?: string, storageState?: string) {
    this.ensureOpen()
    const session = await browserManager.createSession(this.account.id, this.platformName, {
      headless,
      storageState,
      chromePath,
    })
    if (this.closed) {
      await session.close()
      throw new Error('连接已取消')
    }
    this.browserSession = session
    return session
  }

  private async open(config: BrowserConfig) {
    const { chromePath, headless = true } = config
    let session = await this.openBrowser(headless, chromePath, config.storageState)
    if (!(await this.platform.connect(session))) {
      this.ensureOpen()
      if (headless) {
        await session.close()
        this.logger.info('请在打开的浏览器中登录')
        session = await this.openBrowser(false, chromePath)
      }
      await this.platform.login(session)
      if (headless) {
        // Chromium may discard session-only cookies on a clean exit between login and headless use.
        const transientCookies = (await session.context.cookies()).filter(
          cookie => cookie.expires === -1,
        )
        await session.close()
        session = await this.openBrowser(true, chromePath)
        if (transientCookies.length) await session.context.addCookies(transientCookies)
      }
      if (!(await this.platform.connect(session))) throw new Error('登录后未能进入直播控制台')
    }

    this.ensureOpen()
    if (session.page.isClosed()) throw new Error('控制台页面已关闭')
    if (config.storageState) windowManager.send(IPC_CHANNELS.chrome.saveState, this.account.id, '')
    session.page.once('close', this.onPageClosed)
    this.isReady = true
    windowManager.send(IPC_CHANNELS.tasks.liveControl.connectedEvent, this.account.id)
    this.platform
      .getAccountName(session)
      .then(accountName => {
        if (this.isReady) {
          this.accountName = accountName
          windowManager.send(IPC_CHANNELS.tasks.liveControl.notifyAccountName, {
            ok: true,
            accountId: this.account.id,
            accountName,
          })
        }
      })
      .catch(error => {
        if (this.isReady) this.logger.error('获取用户名失败：', error)
      })
    this.logger.success('成功与中控台建立连接')
  }

  snapshot(): RoomRuntimeSnapshot {
    return {
      accountId: this.account.id,
      platform: this.platformName,
      status: this.isReady ? 'connected' : 'connecting',
      accountName: this.accountName,
      tasks: this.tasks.activeTypes(),
      commentSession: getCurrentCommentSession(this.account.id),
    }
  }

  async disconnect() {
    const notify = !this.closed
    this.closed = true
    this.isReady = false
    const session = this.browserSession
    session?.page.off('close', this.onPageClosed)
    this.tasks.close()
    if (notify)
      windowManager.send(IPC_CHANNELS.tasks.liveControl.disconnectedEvent, this.account.id)
    try {
      await session?.close()
    } catch (error) {
      this.logger.error('无法关闭直播间浏览器上下文：', error)
      throw error
    }
    // 正在创建的上下文会在 openBrowser 中检查 closed 并释放自己。
    await this.connection?.catch(() => {})
    this.browserSession = null
  }

  public async startTask(task: LiveControlTask): Result.ResultAsync<void, Error> {
    if (!this.isReady) return Result.fail(new Error('直播间尚未连接'))
    return this.tasks.start(task)
  }

  public stopTask(type: LiveControlTask['type']) {
    this.tasks.stop(type)
  }

  public async sendRedPacket(duration: string): Result.ResultAsync<void, Error> {
    if (!isSendRedPacket(this.platform)) {
      return Result.fail(
        new TaskNotSupportedError({
          taskName: '一键发红包',
          targetName: this.platform.platformName,
        }),
      )
    }
    if (this.sendingRedPacket) return Result.fail(new Error('本直播间正在发放红包'))
    this.sendingRedPacket = true
    try {
      return await this.platform.sendRedPacket(duration)
    } finally {
      this.sendingRedPacket = false
    }
  }

  public updateTaskConfig<T extends LiveControlTask>(
    type: T['type'],
    config: Partial<T['config']>,
  ): Result.Result<void, Error> {
    return this.tasks.update(type, config)
  }
}

function makeTask<T extends LiveControlTask>(
  task: T,
  platform: IPlatform,
  account: Account,
  logger: ReturnType<typeof createLogger>,
): Result.Result<ITask, Error> {
  if (task.type === 'auto-popup' && isPerformPopup(platform)) {
    return createAutoPopupTask(platform, task.config, account, logger)
  }
  if (task.type === 'auto-comment' && isPerformComment(platform)) {
    return createAutoCommentTask(platform, task.config, account, logger)
  }
  if (task.type === 'send-batch-messages' && isPerformComment(platform)) {
    return createSendBatchMessageTask(platform, task.config, logger)
  }
  if (task.type === 'comment-listener' && isCommentListener(platform)) {
    return createCommentListenerTask(platform, task.config, account, logger, platform.platformName)
  }
  if (task.type === 'pin-comment' && isPinComment(platform)) {
    return createPinCommentTask(
      platform,
      task.config,
      id => isCurrentCommentSession(account.id, id),
      logger,
    )
  }
  return Result.fail(
    new TaskNotSupportedError({
      taskName: task.type,
      targetName: platform.platformName,
    }),
  )
}
