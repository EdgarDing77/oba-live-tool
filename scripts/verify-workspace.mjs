// Build the renderer in memory and exercise its normal controls with a local IPC double.
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'
import { build } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const result = await build({
  root,
  configFile: false,
  logLevel: 'error',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.join(root, 'src'), shared: path.join(root, 'shared') } },
  build: { write: false },
})
const files = new Map(result.output.map(asset => [asset.fileName, asset]))
const aiChunk = result.output.find(
  file => file.type === 'chunk' && file.facadeModuleId?.endsWith('/pages/AIChat/index.tsx'),
)
assert.ok(aiChunk?.isDynamicEntry)
const requestedFiles = new Set()
const chrome = process.env.CHROME_EXECUTABLE
const browser = await chromium.launch(chrome ? { executablePath: chrome } : { channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
try {
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') console.error(message.text())
  })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    const filename = url.pathname.slice(1) || 'index.html'
    requestedFiles.add(filename)
    const file = files.get(filename)
    if (url.origin !== 'https://workspace.test' || !file) return route.abort()
    const contentType =
      file.type === 'chunk'
        ? 'application/javascript'
        : file.fileName.endsWith('.css')
          ? 'text/css'
          : 'text/html'
    return route.fulfill({ contentType, body: file.type === 'chunk' ? file.code : file.source })
  })
  await page.addInitScript(() => {
    const listeners = new Map()
    let fresh = true
    window.workspaceCalls = []
    window.emitWorkspaceEvent = (channel, ...payload) => {
      for (const listener of listeners.get(channel) ?? []) listener(...payload)
    }
    window.ipcRenderer = {
      on(channel, listener) {
        if (!listeners.has(channel)) listeners.set(channel, new Set())
        listeners.get(channel).add(listener)
        return () => listeners.get(channel).delete(listener)
      },
      async invoke(channel, ...args) {
        window.workspaceCalls.push([channel, ...args])
        if (channel === 'tasks:liveControl:connect' && args[0].account.id === 'default') {
          return new Promise(resolve => {
            window.completeConnection = () => resolve(true)
          })
        }
        if (channel === 'tasks:autoReply:startCommentListener') {
          const session = {
            id: 'test-live',
            startedAt: Date.now(),
            platform: 'douyin',
            accountId: args[0],
          }
          window.emitWorkspaceEvent('tasks:autoReply:sessionChanged', args[0], session)
          return true
        }
        if (channel === 'tasks:liveControl:snapshot') {
          const id = sessionStorage.getItem('recoveryRoom')
          if (!id) return []
          if (fresh) {
            fresh = false
            window.emitWorkspaceEvent('tasks:liveControl:connectedEvent', id)
            return []
          }
          return [
            {
              accountId: id,
              accountName: 'B 店',
              platform: 'douyin',
              status: 'connected',
              tasks: ['auto-popup', 'comment-listener'],
              commentSession: {
                id: sessionStorage.getItem('testLive') ?? 'test-live',
                startedAt: 1,
                platform: 'douyin',
                accountId: id,
              },
            },
          ]
        }
        if (channel === 'app:getProviders') return null
        if (channel === 'tasks:autoPopup:registerShortcut' || channel === 'commentExport:listFiles')
          return []
        return true
      },
    }
    if (!localStorage.getItem('accounts-storage')) {
      localStorage.setItem(
        'accounts-storage',
        JSON.stringify({
          version: 0,
          state: { accounts: [{ id: 'default', name: 'A 店' }], currentAccountId: 'default' },
        }),
      )
      localStorage.setItem(
        'red-packet-storage',
        JSON.stringify({
          version: 2,
          state: { duration: '2分钟', cooldownSeconds: 35, lastSendTime: { default: 100 } },
        }),
      )
    }
  })
  await page.goto('https://workspace.test/')
  const button = name => page.getByRole('button', { name, exact: true })
  const link = name => page.getByRole('link', { name, exact: true })
  const roomA = page.getByRole('tab', { name: /^A 店/ })
  const roomB = page.getByRole('tab', { name: /^B 店/ })

  await link('全局设置').click()
  await page.getByPlaceholder('请选择或输入浏览器路径').fill('/shared/browser')
  await roomA.click()
  await button('连接直播控制台').click()
  await roomA.filter({ hasText: '连接中' }).waitFor()
  await button('添加直播间').click()
  await page.getByRole('textbox', { name: '直播间名称' }).fill('B 店')
  await button('添加').click()
  await roomB.filter({ hasText: '未连接' }).waitFor()
  await link('直播间设置').click()
  await page.getByPlaceholder('/shared/browser').fill('/room-b/browser')
  await link('直播控制台').click()
  await button('连接直播控制台').click()
  await roomB.filter({ hasText: '已连接' }).waitFor()
  await page.evaluate(() => window.completeConnection())
  await roomA.filter({ hasText: '已连接' }).waitFor()
  const connections = await page.evaluate(() =>
    window.workspaceCalls
      .filter(([channel]) => channel === 'tasks:liveControl:connect')
      .map(([, input]) => [input.account.name, input.chromePath]),
  )
  assert.deepEqual(connections, [
    ['A 店', '/shared/browser'],
    ['B 店', '/room-b/browser'],
  ])

  await link('自动弹窗').click()
  await button('添加商品').click()
  await button('开始任务').click()
  await roomB.filter({ hasText: '弹窗' }).waitFor()
  await roomA.click()
  await link('自动弹窗').click()
  await button('添加商品').click()
  await button('添加商品').click()
  await button('开始任务').click()
  await roomA.filter({ hasText: '弹窗' }).waitFor()
  const starts = await page.evaluate(() =>
    window.workspaceCalls.filter(([channel]) => channel === 'tasks:autoPopUp:start'),
  )
  const idB = starts[0][1]
  assert.deepEqual(
    starts.map(([, id, config]) => [id, config.goodsIds]),
    [
      [idB, [1]],
      ['default', [1, 2]],
    ],
  )
  await link('一键发红包').click()
  assert.equal(await page.getByRole('spinbutton', { name: '冷却时间（秒）' }).inputValue(), '35')
  await page.getByRole('spinbutton', { name: '冷却时间（秒）' }).fill('41')
  await roomB.click()
  await page.waitForURL(url => url.hash.endsWith('/auto-popup'))
  await page.evaluate(() => window.emitWorkspaceEvent('tasks:autoPopUp:stoppedEvent', 'default'))
  await roomB.filter({ hasText: '弹窗' }).waitFor()
  await roomA.filter({ hasNotText: '弹窗' }).waitFor()
  await link('一键发红包').click()
  assert.equal(await page.getByRole('spinbutton', { name: '冷却时间（秒）' }).inputValue(), '60')
  await roomA.click()
  await page.waitForURL(url => url.hash.endsWith('/default/red-packet'))
  await page
    .locator('[role="tabpanel"][aria-labelledby="room-tab-default"] #packet-cooldown')
    .waitFor()
  assert.equal(await page.getByRole('spinbutton', { name: '冷却时间（秒）' }).inputValue(), '41')
  await roomB.click()
  await link('自动回复').click()
  await page.getByRole('button', { name: /开始新场/ }).click()
  await roomB.filter({ hasText: '监听' }).waitFor()
  await button('开始任务').click()
  await roomB.filter({ hasText: '回复' }).waitFor()
  await roomA.click()
  await page
    .locator('[role="tabpanel"][aria-labelledby="room-tab-default"] #packet-cooldown')
    .waitFor()
  await page.evaluate(id => sessionStorage.setItem('recoveryRoom', id), idB)
  await page.reload()
  await roomB.filter({ hasText: '已连接 · 弹窗 · 监听 · 回复' }).waitFor()
  assert.equal(
    await page.evaluate(
      () => window.workspaceCalls.filter(([c]) => c === 'tasks:liveControl:snapshot').length,
    ),
    2,
  )
  assert.equal(await page.getByRole('spinbutton', { name: '冷却时间（秒）' }).inputValue(), '41')
  assert.equal(await page.getByRole('tab', { name: /^B 店/ }).count(), 1)
  await page.evaluate(() => sessionStorage.setItem('testLive', 'next-broadcast'))
  await page.reload()
  await roomB.filter({ hasText: '已连接 · 弹窗 · 监听', hasNotText: '回复' }).waitFor()
  assert.equal(requestedFiles.has(aiChunk.fileName), false)
  await link('AI 助手').click()
  await page.getByRole('heading', { name: 'AI 助手', exact: true }).waitFor()
  assert.equal(requestedFiles.has(aiChunk.fileName), true)
  assert.deepEqual(errors, [])
  console.log(
    '✓ 两个直播间可并发连接，启动与停止按房间路由，独立页签、配置迁移、全局路径与房间覆盖均通过',
  )
} catch (error) {
  console.error(page.url(), errors, (await page.locator('body').textContent())?.slice(0, 1400))
  throw error
} finally {
  await browser.close()
}
