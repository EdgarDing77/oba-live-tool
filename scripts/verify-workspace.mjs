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
            window.completeConnection = (connected = true) => resolve(connected)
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
        if (channel === 'account:remove') {
          const id = args[0]
          return new Promise((resolve, reject) => {
            window.finishRemoval = error => {
              // Model the main process stopping only this room before it returns the removal receipt.
              if (id === 'default') window.completeConnection?.(false)
              window.emitWorkspaceEvent('tasks:autoPopUp:stoppedEvent', id)
              window.emitWorkspaceEvent('tasks:autoReply:listenerStopped', id)
              window.emitWorkspaceEvent('tasks:liveControl:disconnectedEvent', id)
              if (sessionStorage.getItem('recoveryRoom') === id)
                sessionStorage.removeItem('recoveryRoom')
              if (error) reject(new Error(error))
              else resolve(true)
            }
          })
        }
        if (channel === 'chrome:resetRoomProfile' && window.failProfileReset) {
          window.failProfileReset = false
          throw new Error('测试磁盘故障')
        }
        if (channel === 'app:getProviders') return null
        if (channel === 'tasks:autoPopup:registerShortcut' || channel === 'commentExport:listFiles')
          return []
        return true
      },
    }
    if (!localStorage.getItem('accounts-storage')) {
      localStorage.setItem(
        'live-control-storage',
        JSON.stringify({
          version: 0,
          state: { contexts: { default: { platform: 'douyin' } } },
        }),
      )
      localStorage.setItem(
        'chrome-config',
        JSON.stringify({
          version: 4,
          state: {
            contexts: {
              default: { path: '', headless: false, storageState: '{"cookies":[],"origins":[]}' },
              unassigned: {
                path: '',
                headless: false,
                storageState: '{"cookies":[],"origins":[]}',
              },
            },
          },
        }),
      )
      localStorage.setItem(
        'accounts-storage',
        JSON.stringify({
          version: 0,
          state: {
            accounts: [
              { id: 'default', name: 'A 店' },
              { id: 'unassigned', name: '待登录' },
            ],
            currentAccountId: 'default',
          },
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
  await page.getByRole('combobox').click()
  await page.getByRole('option', { name: '巨量百应' }).click()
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

  assert.equal(
    await page.evaluate(
      () => window.workspaceCalls.find(([c]) => c === 'tasks:liveControl:connect')[1].storageState,
    ),
    undefined,
  )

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
  await roomA.click()
  await link('直播控制台').click()
  await page.getByRole('combobox').click()
  await page.getByRole('option', { name: '抖音小店' }).click()
  await button('连接直播控制台').click()
  await roomA.filter({ hasText: '连接中' }).waitFor()
  assert.equal(
    await page.evaluate(
      () =>
        window.workspaceCalls.findLast(([c]) => c === 'tasks:liveControl:connect')[1].storageState,
    ),
    '{"cookies":[],"origins":[]}',
  )
  await page.evaluate(() => window.completeConnection())
  await roomA.filter({ hasText: '已连接' }).waitFor()
  await link('直播间设置').click()
  assert.equal(await button('请先断开此直播间').isDisabled(), true)
  await page.evaluate(() =>
    window.emitWorkspaceEvent('tasks:liveControl:disconnectedEvent', 'default'),
  )
  await button('清除浏览器资料').click()
  await button('取消').click()
  const resetCalls = () =>
    page.evaluate(() =>
      window.workspaceCalls.filter(([c]) => c === 'chrome:resetRoomProfile').map(([, id]) => id),
    )
  assert.deepEqual(await resetCalls(), [])
  await button('清除浏览器资料').click()
  await page.evaluate(() => {
    window.failProfileReset = true
  })
  await button('确认清除').click()
  await page.getByRole('alert').filter({ hasText: '测试磁盘故障' }).waitFor()
  const legacyState = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('chrome-config')).state.contexts.default.storageState,
    )
  assert.equal(await legacyState(), '{"cookies":[],"origins":[]}')
  await button('确认清除').click()
  await page.getByRole('alertdialog').waitFor({ state: 'hidden' })
  assert.equal(await legacyState(), '')
  const removalCalls = () =>
    page.evaluate(() =>
      window.workspaceCalls.filter(([channel]) => channel === 'account:remove').map(([, id]) => id),
    )
  const readAccounts = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('accounts-storage')).state)
  const dialogFor = name => page.getByRole('alertdialog', { name: `删除直播间「${name}」？` })
  const finishRemoval = error => page.evaluate(reason => window.finishRemoval(reason), error)
  const runningB = roomB.filter({ hasText: '已连接 · 弹窗 · 监听' })

  // Reset is a separate operation. Its confirmation and retry must never delete a workspace.
  assert.deepEqual(await resetCalls(), ['default', 'default'])
  assert.deepEqual(await removalCalls(), [])
  await page.getByRole('tab', { name: /^待登录/ }).click()
  await button('连接直播控制台').click()
  await page.getByRole('tab', { name: /^待登录.*已连接/ }).waitFor()
  const unassigned = await page.evaluate(
    () => window.workspaceCalls.findLast(([c]) => c === 'tasks:liveControl:connect')[1],
  )
  assert.equal(unassigned.account.id, 'unassigned')
  assert.equal(unassigned.storageState, undefined)
  // The original default room can be removed while its connection is pending.
  await roomA.click()
  await link('直播控制台').click()
  await button('连接直播控制台').click()
  await roomA.filter({ hasText: '连接中' }).waitFor()
  await runningB.waitFor()
  await button('删除直播间').click()
  const dialogA = dialogFor('A 店')
  await dialogA.waitFor()
  assert.deepEqual(await removalCalls(), [])
  await dialogA.getByRole('button', { name: '取消' }).click()
  await dialogA.waitFor({ state: 'hidden' })
  await roomA.filter({ hasText: '连接中' }).waitFor()
  await runningB.waitFor()
  assert.deepEqual(await removalCalls(), [])

  await button('删除直播间').click()
  await dialogA.getByRole('button', { name: '确认删除' }).click()
  assert.deepEqual(await removalCalls(), ['default'])
  assert.ok((await readAccounts()).accounts.some(room => room.id === 'default'))
  await finishRemoval()
  await roomA.waitFor({ state: 'detached' })
  await runningB.waitFor()
  const remaining = await readAccounts()
  assert.equal(remaining.accounts.length, 2)
  assert.ok(remaining.accounts.some(room => room.id === remaining.currentAccountId))
  await page.waitForURL(url => url.hash.includes(`/rooms/${remaining.currentAccountId}`))
  assert.equal(remaining.roomPages.default, undefined)
  const chromeAfterRemoval = await page.evaluate(
    () => JSON.parse(localStorage.getItem('chrome-config')).state,
  )
  assert.equal(chromeAfterRemoval.contexts.default, undefined)
  assert.equal(chromeAfterRemoval.contexts[idB].path, '/room-b/browser')
  assert.equal(chromeAfterRemoval.defaultPath, '/shared/browser')
  for (const storageKey of ['auto-popup-storage', 'live-control-storage', 'red-packet-storage']) {
    const contexts = await page.evaluate(
      key => JSON.parse(localStorage.getItem(key)).state.contexts,
      storageKey,
    )
    assert.equal(contexts.default, undefined, storageKey)
  }

  // A running listener and popup can be deleted directly from the room's settings.
  await roomB.click()
  await link('直播间设置').click()
  await button('删除此直播间').click()
  const dialogB = dialogFor('B 店')
  await dialogB.getByText('已归档的直播评论会保留。', { exact: false }).waitFor()
  assert.deepEqual(await removalCalls(), ['default'])
  const confirmB = await dialogB.getByRole('button', { name: '确认删除' }).elementHandle()
  await confirmB.click()
  assert.equal(await confirmB.isDisabled(), true)
  await confirmB.evaluate(node => node.click())
  assert.deepEqual(await removalCalls(), ['default', idB])
  assert.ok((await readAccounts()).accounts.some(room => room.id === idB))
  await finishRemoval('模拟资料清理失败')
  await dialogB.getByRole('alert').filter({ hasText: '模拟资料清理失败' }).waitFor()
  assert.ok((await readAccounts()).accounts.some(room => room.id === idB))
  await dialogB.getByRole('button', { name: '确认删除' }).click()
  await finishRemoval()
  await roomB.waitFor({ state: 'detached' })
  const last = page.getByRole('tab', { name: /^待登录/ })
  await last.filter({ hasText: '已连接' }).waitFor()
  await page.waitForURL(url => url.hash.includes('/rooms/unassigned'))
  assert.equal(await last.getAttribute('aria-selected'), 'true')
  assert.deepEqual(await resetCalls(), ['default', 'default'])
  assert.deepEqual(await removalCalls(), ['default', idB, idB])

  // Leave a prior room page in browser history, then delete the final workspace.
  await link('直播间设置').click()
  await link('直播控制台').click()
  await button('删除直播间').click()
  await dialogFor('待登录').getByRole('button', { name: '确认删除' }).click()
  assert.deepEqual(await removalCalls(), ['default', idB, idB, 'unassigned'])
  assert.deepEqual((await readAccounts()).pendingRemovals, ['unassigned'])
  // Reload between confirmation and receipt. Only that already-authorized deletion is retried.
  await page.reload()
  await page.waitForFunction(() => typeof window.finishRemoval === 'function')
  assert.deepEqual(await removalCalls(), ['unassigned'])
  assert.deepEqual((await readAccounts()).accounts.map(room => room.id), ['unassigned'])
  await finishRemoval()
  const empty = page.getByRole('heading', { name: '暂无直播间' })
  await empty.waitFor()
  assert.equal(await page.getByRole('tab').count(), 0)
  const afterDeletion = await readAccounts()
  assert.deepEqual(afterDeletion.accounts, [])
  assert.deepEqual(afterDeletion.pendingRemovals, [])
  await page.goBack()
  await empty.waitFor()
  await page.goto('https://workspace.test/#/rooms/default/auto-reply')
  await empty.waitFor()
  await page.reload()
  await empty.waitFor()
  assert.equal(await page.getByRole('tab').count(), 0)
  assert.deepEqual((await readAccounts()).accounts, [])
  await button('添加直播间').click()
  await page.getByRole('textbox', { name: '直播间名称' }).fill('重建门店')
  await button('添加').click()
  const replacement = page.getByRole('tab', { name: /^重建门店/ })
  await replacement.waitFor()
  const recreated = await readAccounts()
  assert.equal(recreated.accounts.length, 1)
  assert.equal(recreated.accounts[0].name, '重建门店')
  assert.equal(recreated.currentAccountId, recreated.accounts[0].id)
  assert.notEqual(recreated.currentAccountId, 'default')
  await page.waitForURL(url => url.hash.includes(`/rooms/${recreated.currentAccountId}`))
  await page.reload()
  await replacement.waitFor()
  assert.equal(await page.getByRole('tab').count(), 1)
  assert.deepEqual(errors, [])
  console.log(
    '✓ 双房间连接与任务、换场与刷新恢复、旧登录归属、资料重置、删除确认与重试、后台房间隔离、末房删除及空态恢复均通过',
  )
} catch (error) {
  console.error(page.url(), errors, (await page.locator('body').textContent())?.slice(0, 1400))
  throw error
} finally {
  await browser.close()
}
