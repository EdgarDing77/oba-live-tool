// 运行方式：pnpm verify:room-browsers [Chrome 可执行文件路径]
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import {
  type BrowserSession,
  BrowserSessionManager,
} from '../electron/main/managers/BrowserSessionManager'

const profileRoot = await mkdtemp(path.join(tmpdir(), 'oba-test-profiles-'))
const executablePath = process.argv[2] ?? chromium.executablePath()
const roomIds = ['fixture-A', 'fixture-B', 'fixture-C']
const opened = new Set<BrowserSession>()
const server = createServer((request, response) => {
  const id = request.url?.slice('/login/'.length)
  if (request.url?.startsWith('/login/') && id && roomIds.includes(id)) {
    // 三个测试账号使用相同的域名和 Cookie 名，实际登录由服务端检查。
    response.setHeader(
      'Set-Cookie',
      `test_login=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`,
    )
  }
  const cookie = request.headers.cookie?.match(/(?:^|; )test_login=([^;]+)/)?.[1]
  response.setHeader('Content-Type', 'text/plain; charset=utf-8')
  response.end(cookie ?? '未登录')
})

async function launchRooms(manager: BrowserSessionManager, ids: string[]) {
  const results = await Promise.allSettled(
    ids.map(async id => {
      const room = await manager.createSession(id, 'douyin', {
        headless: true,
        chromePath: executablePath,
      })
      opened.add(room)
      return room
    }),
  )
  return results.map(result => {
    if (result.status === 'rejected') throw result.reason
    return result.value
  })
}

async function inspectChrome(room: BrowserSession) {
  const browser = room.context.browser()
  assert.ok(browser)
  const devtools = await browser.newBrowserCDPSession()
  try {
    const { processInfo } = await devtools.send('SystemInfo.getProcessInfo')
    const pid = processInfo.find(proc => proc.type === 'browser')?.id
    assert.ok(pid)
    const versionPage = await room.context.newPage()
    let profile: string
    try {
      await versionPage.goto('chrome://version/')
      const profileDir = await versionPage.locator('#profile_path').textContent()
      assert.ok(profileDir)
      profile = await realpath(path.dirname(profileDir.trim()))
    } finally {
      await versionPage.close()
    }
    assert.equal(profile, await realpath(room.profilePath))
    assert.ok(profile.startsWith((await realpath(profileRoot)) + path.sep))
    return { pid, profile }
  } finally {
    await devtools.detach()
  }
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const rooms = await launchRooms(new BrowserSessionManager(profileRoot), roomIds)
  const profiles = await Promise.all(rooms.map(inspectChrome))
  assert.equal(new Set(profiles.map(entry => entry.pid)).size, 3)
  assert.equal(new Set(profiles.map(entry => entry.profile)).size, 3)

  async function whoAmI(room: BrowserSession) {
    await room.page.goto(origin)
    return room.page.locator('body').textContent()
  }
  await Promise.all(
    rooms.map(async (room, index) => {
      assert.equal(await whoAmI(room), '未登录')
      await room.page.goto(`${origin}/login/${roomIds[index]}`)
      await room.page.evaluate(id => localStorage.setItem('workbench', id), roomIds[index])
    }),
  )
  assert.deepEqual(await Promise.all(rooms.map(whoAmI)), roomIds)
  await Promise.all([rooms[1].close(), rooms[1].close()])
  assert.equal(await whoAmI(rooms[0]), roomIds[0])
  assert.equal(await whoAmI(rooms[2]), roomIds[2])
  await Promise.all(rooms.map(room => room.close()))

  // 使用全新的管理器重新启动全部浏览器，不提供任何登录快照。
  const reopened = await launchRooms(new BrowserSessionManager(profileRoot), roomIds)
  assert.deepEqual(await Promise.all(reopened.map(whoAmI)), roomIds)
  const restarted = await Promise.all(reopened.map(inspectChrome))
  assert.deepEqual(
    restarted.map(entry => entry.profile),
    profiles.map(entry => entry.profile),
  )
  assert.equal(new Set(restarted.map(entry => entry.pid)).size, 3)
  for (const [index, room] of reopened.entries()) {
    assert.equal(await room.page.evaluate(() => localStorage.getItem('workbench')), roomIds[index])
  }
  await reopened[0].close()
  const otherPlatform = await new BrowserSessionManager(profileRoot).createSession(
    roomIds[0],
    'buyin',
    {
      headless: true,
      chromePath: executablePath,
    },
  )
  opened.add(otherPlatform)
  assert.equal(await whoAmI(otherPlatform), '未登录')
  assert.notEqual((await inspectChrome(otherPlatform)).profile, profiles[0].profile)
  console.log(
    '通过：三个测试账号在同域同时登录，三个 Chrome 主进程使用三个独立的持久 profile；关闭其中一个不影响其余两个，全部关闭再启动后各自恢复登录。',
  )
} finally {
  await Promise.allSettled([...opened].map(room => room.close()))
  server.closeAllConnections()
  if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
  await rm(profileRoot, { recursive: true, force: true })
}
