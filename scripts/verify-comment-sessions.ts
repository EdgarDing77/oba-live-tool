import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Page } from 'playwright'
import {
  CompassListener,
  ControlListener,
  observeBroadcast,
} from '../electron/main/platforms/douyin/commentListener'
import { TaobaoCommentListener } from '../electron/main/platforms/taobao/commentListener'
import { csvCell } from '../electron/main/services/commentExportFormat'
import { CommentSessionArchive } from '../electron/main/services/commentSessionArchive'

import { viewerCommentHistory } from '../src/utils/filter'

for (const msg_type of ['taobao_comment', 'xiaohongshu_comment'] as const) {
  const current = {
    msg_type,
    msg_id: 'current',
    user_id: 'alice',
    nick_name: 'Alice',
    content: 'current question',
    time: 1,
  }
  const history = viewerCommentHistory(current, [
    { ...current, msg_id: 'prior', content: 'previous' },
    { ...current, user_id: 'other' },
    { msg_id: 'like', msg_type: 'room_like', user_id: 'alice', nick_name: 'Alice', time: 2 },
  ])
  assert.deepEqual(
    history.map(item => item.content),
    ['current question', 'previous'],
  )
}

async function archiveChecks(root: string) {
  const make = () =>
    new CommentSessionArchive(
      () => root,
      error => {
        throw error
      },
    )
  let archive = make()
  const a = { accountId: 'room/A', platform: '抖音小店' }
  const b = { ...a, accountId: 'room_A' }
  const live = '7880000000000000001'
  const a1 = archive.select(a, live)
  const b1 = archive.select(b, live)
  const a2 = archive.select(a, '7880000000000000002')
  const capture = (room: CommentSessionInfo, content: string, time = Date.now()) =>
    archive.append(room, '房间', 'compass', {
      content,
      time,
      msg_id: content,
      msg_type: 'comment',
      nick_name: '观众',
    })
  assert.notEqual(a1.id, b1.id)
  assert.notEqual(a1.id, a2.id)
  capture(a1, '=UNTRUSTED', new Date('2025-01-01T23:59:00').getTime())
  capture(b1, 'B-secret')
  capture(a2, 'different-broadcast')
  capture(a1, 'next-day-same-broadcast', new Date('2025-01-02T00:01:00').getTime())
  const snapshot = await archive.exportCsv(a.accountId, a1)
  const data = await readFile(snapshot.filePath, 'utf8')
  assert.equal(snapshot.count, 2)
  assert.match(data, /'=UNTRUSTED/)
  assert.match(data, /next-day-same-broadcast/)
  assert.doesNotMatch(data, /B-secret|different-broadcast/)
  assert.ok(snapshot.filePath.startsWith(root))
  for (const unsafe of [' +1', '@foo', '-1', '\tfoo', '\rfoo'])
    assert.ok(csvCell(unsafe).includes("'"))
  assert.equal(csvCell(-12), '-12')
  await archive.closeAll()
  archive = make()
  assert.deepEqual(archive.select(a, live), a1)
  capture(archive.select(a, live), 'reconnected')
  const resumed = await archive.exportCsv(a.accountId, a1)
  assert.equal(resumed.count, 3)
  const first = archive.select(a)
  const next = archive.select(a)
  assert.notEqual(first.id, next.id)
  capture(first, 'manual')
  await archive.closeAll()
  archive = make()
  assert.equal(archive.select(a, undefined, first.id).id, first.id)
  assert.throws(() => archive.select(b, undefined, first.id))
  await assert.rejects(archive.exportCsv(b.accountId, a1))
  await assert.rejects(archive.exportCsv(a.accountId, { ...a1, id: '../old' }))
  await writeFile(path.join(root, 'room_daily_20250101.ndjson'), '{"content":"legacy"}\n')
  const provisional = archive.select(a)
  capture(provisional, 'unconfirmed comment')
  archive.markUnconfirmed(provisional)
  assert.throws(() => archive.select(a, undefined, provisional.id))
  assert.equal(
    (await archive.listFiles(a.accountId)).find(item => item.id === provisional.id)?.unconfirmed,
    true,
  )
  assert.match((await archive.exportCsv(a.accountId, provisional)).fileName, /场号确认前片段/)
  assert.doesNotMatch(
    await readFile((await archive.exportCsv(a.accountId, a1)).filePath, 'utf8'),
    /unconfirmed comment/,
  )
  assert.equal((await archive.listFiles(a.accountId)).length, 4)
  assert.equal((await archive.listFiles(b.accountId)).length, 1)
  assert.equal(
    (await readFile(path.join(root, 'room_daily_20250101.ndjson'), 'utf8')).trim(),
    '{"content":"legacy"}',
  )
  await archive.closeAll()
}

const tick = () => new Promise<void>(resolve => setImmediate(resolve))
const promo = (id: string) => ({
  url: () => 'https://example.test/promotions_v2?',
  text: async () => `{"data":{"room_id":${id}}}`,
})

async function listenerChecks() {
  const page = new EventEmitter()
  const ids: string[] = []
  const comments: string[] = []
  const first = '7880000000000000001'
  const second = '7880000000000000002'
  const startRequest = (response: {
    url: () => string
    text?: () => Promise<string>
    json?: () => Promise<unknown>
  }) => {
    const request = { url: response.url }
    page.emit('request', request)
    return () => page.emit('response', { ...response, request: () => request })
  }
  const sample = { data: { comment_infos: [{ comment_id: '1', content: 'x', nick_name: '观众' }] } }
  const commentResponse = {
    url: () => 'https://example.test/comment/info?',
    json: async () => sample,
  }
  observeBroadcast(page as Page)
  // Identity request already in flight when the operator opens the listener.
  const identify = startRequest(promo(first))
  const control = new ControlListener(page as Page, id => ids.push(id))
  control.startCommentListener((_, id) => comments.push(id ?? ''))
  startRequest(commentResponse)()
  await tick()
  assert.deepEqual(comments, [])
  identify()
  await tick()
  assert.deepEqual(comments, [first])
  const delayed = startRequest(commentResponse)
  startRequest(promo(second))()
  await tick()
  delayed()
  await tick()
  assert.deepEqual(comments, [first])
  assert.deepEqual(ids, [first, second])
  control.stopCommentListener()
  page.emit('close')
  assert.equal(page.listenerCount('response'), 0)

  let compassURL = ''
  const compass = Object.assign(new EventEmitter(), {
    waitForSelector: async () => {},
    locator: () => ({ first: () => ({ evaluate: async () => {} }) }),
    close: async () => {},
    goto: async (url: string) => {
      compassURL = url
      const id = new URL(url).searchParams.get('live_room_id')
      if (!id) return
      // First-page messages can arrive before navigation resolves.
      const request = {
        url: () => 'https://example.test/message?',
        headers: () => ({}),
        frame: () => ({ url: () => compassURL }),
      }
      compass.emit('request', request)
      compass.emit('response', {
        request: () => request,
        url: request.url,
        json: async () => ({ data: { messages: { comment: [{ msg_id: id }] } } }),
      })
    },
  })
  Object.assign(page, { context: () => ({ newPage: async () => compass }) })
  const seen: string[] = []
  const listener = new CompassListener('douyin', page as Page, id => seen.push(`session:${id}`))
  const startup = listener.startCommentListener(m => seen.push(`message:${m.msg_id}`))
  startRequest(promo(first))()
  await startup
  startRequest(promo(second))()
  await tick()
  assert.deepEqual(seen, [
    `session:${first}`,
    `message:${first}`,
    `session:${second}`,
    `message:${second}`,
  ])
  listener.stopCommentListener()
  page.emit('close')
  assert.equal(compass.listenerCount('request'), 0)
  assert.equal(compass.listenerCount('response'), 0)
  assert.equal(page.listenerCount('response'), 0)
}

async function taobaoChecks() {
  const frame = { url: () => 'https://liveplatform.taobao.com/control', isDetached: () => false }
  const page = Object.assign(new EventEmitter(), { mainFrame: () => frame })
  const events: Array<[string, string | undefined]> = []
  const listener = new TaobaoCommentListener(page as Page, (comment, id) =>
    events.push([comment.msg_id, id]),
  )
  const url = () => 'https://h5api.m.taobao.com/h5/mtop.taobao.iliad.comment.query.anchorlatest/3.0'
  function pending(id: string, liveId?: string) {
    const request = { url, frame: () => frame }
    page.emit('request', request)
    const payload = { data: { comments: [{ commentId: id, renders: { liveId }, content: 'x' }] } }
    return () =>
      page.emit('response', {
        url,
        request: () => request,
        text: async () => `cb(${JSON.stringify(payload)});`,
      })
  }
  listener.start()
  pending('manual')()
  await tick()
  const priorPage = pending('late-document')
  page.emit('framenavigated', frame)
  priorPage()
  pending('same-manual-page')()
  await tick()
  const priorBroadcast = pending('late-broadcast')
  pending('platform-identified', 'live-2')()
  await tick()
  priorBroadcast()
  pending('same-verified-broadcast')()
  await tick()
  assert.deepEqual(events, [
    ['manual', undefined],
    ['same-manual-page', undefined],
    ['platform-identified', 'live-2'],
    ['same-verified-broadcast', 'live-2'],
  ])
  listener.stop()
  assert.equal(page.listenerCount('framenavigated'), 0)
  assert.equal(page.listenerCount('request'), 0)
  assert.equal(page.listenerCount('response'), 0)
}

const root = await mkdtemp(path.join(tmpdir(), 'oba-comment-sessions-'))
try {
  await archiveChecks(root)
  await listenerChecks()
  await taobaoChecks()
  console.log(
    '通过：两房并发、同日多场、跨午夜、重启续场、手动分场、CSV 隔离与公式保护、原始文件保留、平台场号切换、迟到响应丢弃、罗盘首屏及监听释放',
  )
} finally {
  await rm(root, { recursive: true, force: true })
}
