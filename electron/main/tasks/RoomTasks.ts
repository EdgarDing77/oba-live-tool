import { Result } from '@praha/byethrow'
import { type ITask, TaskStopReason } from './ITask'

export class RoomTasks {
  private activeTasks = new Map<
    LiveControlTask['type'],
    {
      task: ITask
      started: Promise<Result.Result<void, Error>>
    }
  >()
  private closed = false
  private batchTail = Promise.resolve()
  private queuedBatches = 0

  constructor(private create: (task: LiveControlTask) => Result.Result<ITask, Error>) {}

  public async start(task: LiveControlTask): Result.ResultAsync<void, Error> {
    if (task.type === 'send-batch-messages') {
      if (this.queuedBatches >= 32) return Result.fail(new Error('本直播间发言队列已满'))
      this.queuedBatches++
      const result = this.batchTail.then(() => this.runTask(task))
      this.batchTail = result.then(
        () => {},
        () => {},
      )
      try {
        return await result
      } finally {
        this.queuedBatches--
      }
    }
    return this.runTask(task)
  }

  private async runTask(task: LiveControlTask): Result.ResultAsync<void, Error> {
    if (this.closed) return Result.fail(new Error('直播间已断开'))
    const current = this.activeTasks.get(task.type)
    if (current) {
      if (task.type === 'pin-comment') return this.update(task.type, task.config)
      return current.started
    }
    const result = this.create(task)
    if (Result.isFailure(result)) return result
    const instance = result.value
    let stoppedError: Error | undefined
    instance.addStopListener((_, reason, error) => {
      if (reason !== TaskStopReason.COMPLETED) {
        stoppedError = error instanceof Error ? error : new Error('任务已停止')
      }
      if (this.activeTasks.get(task.type)?.task === instance) this.activeTasks.delete(task.type)
    })
    // 先登记再启动：监听器初始化期间可被停止；一次性任务也可能在 start 返回前完成。
    const started = Promise.resolve().then(async () => {
      if (this.activeTasks.get(task.type)?.task !== instance)
        return Result.fail(new Error('任务已取消'))
      await instance.start()
      return stoppedError ? Result.fail(stoppedError) : Result.succeed()
    })
    this.activeTasks.set(task.type, { task: instance, started })
    return started
  }

  activeTypes() {
    return [...this.activeTasks.keys()]
  }

  public stop(type: LiveControlTask['type']) {
    const current = this.activeTasks.get(type)
    this.activeTasks.delete(type)
    current?.task.stop()
  }

  public update<T extends LiveControlTask>(
    type: T['type'],
    config: Partial<T['config']>,
  ): Result.Result<void, Error> {
    const task = this.activeTasks.get(type)?.task
    if (task?.updateConfig) {
      return task.updateConfig(config)
    }
    return Result.fail(new Error(`当前任务不支持更新配置：${type}`))
  }

  close() {
    this.closed = true
    for (const { task } of this.activeTasks.values()) task.stop()
    this.activeTasks.clear()
  }
}
