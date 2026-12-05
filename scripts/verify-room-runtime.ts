import assert from 'node:assert/strict'
import { Result } from '@praha/byethrow'
import type { ScopedLogger } from '../electron/main/logger'
import { createTask } from '../electron/main/tasks/BaseTask'
import { TaskStopReason } from '../electron/main/tasks/ITask'
import { buildPopupSequence } from '../electron/main/tasks/popupSequence'
import { RoomTasks } from '../electron/main/tasks/RoomTasks'

const logger = { info() {}, error() {} } as ScopedLogger
const monitor: CommentListenerTask = { type: 'comment-listener', config: { source: 'control' } }
function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => {
    release = resolve
  })
  return { wait, release }
}

// 停止挂起的监听后重新打开；旧任务的回调不可移除新任务。
const connecting = gate()
let starts = 0
let stops = 0
const room = new RoomTasks(() =>
  Result.succeed(
    createTask(
      { taskName: '监听', logger },
      {
        async onStart() {
          if (++starts === 1) await connecting.wait
        },
        onStop() {
          stops++
        },
      },
    ),
  ),
)
const firstStart = room.start(monitor)
const duplicate = room.start(monitor)
await Promise.resolve()
assert.equal(starts, 1)
room.stop('comment-listener')
assert.ok(Result.isSuccess(await room.start(monitor)))
connecting.release()
assert.ok(Result.isFailure(await firstStart))
assert.ok(Result.isFailure(await duplicate))
assert.ok(Result.isSuccess(await room.start(monitor)))
assert.equal(starts, 2)
room.close()
assert.equal(stops, 2)
assert.ok(Result.isFailure(await room.start(monitor)))

// 发言队列在每个房间独立执行，出队时检查场次，关闭房间后丢弃等待中的任务。
const allowSend = gate()
const began = gate()
const sent: string[] = []
let currentSession = 'a'
function createRoom(waitForFirst: boolean) {
  return new RoomTasks(spec => {
    assert.equal(spec.type, 'send-batch-messages')
    if (spec.config.sessionId !== currentSession) return Result.fail(new Error('场次已结束'))
    const text = spec.config.messages[0]
    const task = createTask(
      { taskName: '测试发言', logger },
      {
        async onStart() {
          sent.push(text)
          if (waitForFirst) {
            began.release()
            await allowSend.wait
          }
          task.stop(TaskStopReason.COMPLETED)
        },
      },
    )
    return Result.succeed(task)
  })
}
function reply(sessionId: string, text: string): SendBatchMessagesTask {
  return { type: 'send-batch-messages', config: { messages: [text], count: 1, sessionId } }
}
const roomA = createRoom(true)
const roomB = createRoom(false)
const first = roomA.start(reply('a', 'A1'))
const old = roomA.start(reply('a', '过期回复'))
await began.wait
assert.ok(Result.isSuccess(await roomB.start(reply('a', 'B1'))))
assert.deepEqual(sent, ['A1', 'B1'])
currentSession = 'b'
const next = roomA.start(reply('b', 'A2'))
allowSend.release()
assert.ok(Result.isSuccess(await first))
assert.ok(Result.isFailure(await old))
assert.ok(Result.isSuccess(await next))
assert.deepEqual(sent, ['A1', 'B1', 'A2'])
const pending = roomA.start(reply('b', '关闭后'))
roomA.close()
assert.ok(Result.isFailure(await pending))
assert.equal(sent.length, 3)

const sequence = buildPopupSequence({
  goodsIds: [],
  scheduler: { interval: [1000, 2000] },
  goodsItems: [
    { id: 8, repeatCount: 10000 },
    { id: 2, repeatCount: 2, itemInterval: [500, 600] },
  ],
})
assert.equal(sequence.length, 10002)
assert.equal(sequence.at(0), sequence.at(9999))
assert.equal(sequence.at(9999).id, 8)
assert.deepEqual(sequence.at(10000), { end: 10002, id: 2, interval: [500, 600] })
assert.equal(sequence.at(10001).id, 2)
assert.equal(buildPopupSequence({ goodsIds: [5], scheduler: { interval: [3, 4] } }).at(0).id, 5)
console.log('房间任务重复启动、启动取消、并发发言隔离、过期队列取消和商品循环索引验证通过。')
