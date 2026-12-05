// 运行方式：pnpm exec tsx scripts/verify-room-browsers.ts [Chrome 可执行文件路径]
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import {
  type BrowserSession,
  BrowserSessionManager,
} from '../electron/main/managers/BrowserSessionManager'

const manager = new BrowserSessionManager()
const executablePath = process.argv[2] ?? chromium.executablePath()
const rooms: BrowserSession[] = []

try {
  const opened = await Promise.all(
    ['A', 'B', 'C'].map(async name => {
      const room = await manager.createSession(true, undefined, executablePath)
      rooms.push(room)
      // The synthetic controller never reaches the network.
      await room.context.route('**/*', route =>
        route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<title>本地测试中控台</title>',
        }),
      )
      await room.page.goto('https://room.test/')
      await room.context.addCookies([{ name: 'account', value: name, url: 'https://room.test/' }])
      await room.page.evaluate(value => localStorage.setItem('room', value), name)
      return room
    }),
  )

  const browsers = new Set(opened.map(room => room.context.browser()))
  assert.equal(browsers.size, 1)
  const browser = opened[0].context.browser()
  assert.ok(browser)
  assert.equal(browser.contexts().length, 3)
  for (const [index, room] of opened.entries()) {
    const name = ['A', 'B', 'C'][index]
    assert.deepEqual(
      await room.page.evaluate(() => [localStorage.getItem('room'), document.cookie]),
      [name, `account=${name}`],
    )
  }
  await Promise.all([opened[1].close(), opened[1].close()])
  assert.equal(browser.contexts().length, 2)
  assert.equal(await opened[0].page.title(), '本地测试中控台')
  assert.equal(await opened[2].page.title(), '本地测试中控台')
  await Promise.all([opened[0].close(), opened[2].close()])
  assert.equal(browser.isConnected(), false)
  console.log(
    '通过：三个并发房间共用一个浏览器实例，登录状态独立，关闭中间房间不影响其他房间，最后一个房间退出后浏览器关闭。',
  )
} finally {
  await Promise.allSettled(rooms.map(room => room.close()))
}
