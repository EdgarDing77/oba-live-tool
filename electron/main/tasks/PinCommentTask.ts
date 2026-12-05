import { Result } from '@praha/byethrow'
import type { ScopedLogger } from '#/logger'
import type { IPinComment } from '#/platforms/IPlatform'
import { createTask } from './BaseTask'
import { TaskStopReason } from './ITask'

const TASK_NAME = '评论上墙'
const TIMEOUT = 10 * 1000 // 上墙间隔最少为 10 秒
export const createPinCommentTask = (
  platform: IPinComment,
  initial: PinCommentTask['config'],
  isCurrentSession: (sessionId: string) => boolean,
  _logger: ScopedLogger,
) => {
  const logger = _logger.scope(TASK_NAME)
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: PinCommentTask['config'] | undefined = initial
  async function poll() {
    if (!pending || (pending.sessionId && !isCurrentSession(pending.sessionId))) {
      // 主动结束任务，方便下次调用
      task.stop(TaskStopReason.MANUAL)
      return
    }
    const { comment } = pending
    pending = undefined
    try {
      const result = await platform.pinComment(comment)
      if (Result.isFailure(result)) {
        throw result.error
      }
      logger.info(`评论「${comment}」上墙成功`)
    } catch (err) {
      logger.error('评论上墙失败', err)
    }
    if (!task.isRunning()) return
    timer = setTimeout(() => {
      timer = null
      poll()
    }, TIMEOUT)
  }

  const baseTask = createTask(
    {
      logger,
      taskName: TASK_NAME,
    },
    {
      onStart: () => {
        poll()
      },
      onStop: () => {
        timer && clearTimeout(timer)
      },
    },
  )
  const task = {
    ...baseTask,
    updateConfig: (config: Partial<PinCommentTask['config']>) => {
      if (config.comment) pending = { comment: config.comment, sessionId: config.sessionId }
      return Result.succeed()
    },
  }
  return Result.succeed(task)
}
