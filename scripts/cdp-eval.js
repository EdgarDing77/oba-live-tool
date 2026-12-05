#!/usr/bin/env node
/**
 * 通过 Chrome DevTools Protocol 在运行中的 Electron 应用里执行表达式。
 *
 * 开发时通过 OBA_LOCAL_DEBUG=1 pnpm dev 启用本机 9222 端口，然后可以
 * 拿到渲染进程的 window 对象，驱动真实的 IPC 通道做端到端验证。
 *
 * 用法: node scripts/cdp-eval.js '<js 表达式>'
 * 依赖: 项目自带的 ws 包
 */
import { WebSocket } from 'ws'

const PORT = process.env.CDP_PORT || 9222
const expression = process.argv[2]

if (!expression) {
  console.error("用法: node scripts/cdp-eval.js '<js 表达式>'")
  process.exit(2)
}

async function findPageTarget() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
  const targets = await res.json()
  const page = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl)
  if (!page) throw new Error('未找到可用的页面 target')
  return page
}

function evaluate(ws, expression) {
  return new Promise((resolve, reject) => {
    const id = 1
    const timer = setTimeout(() => reject(new Error('CDP 超时')), 240000)
    const onMessage = raw => {
      const msg = JSON.parse(raw.toString())
      if (msg.id !== id) return
      clearTimeout(timer)
      ws.off('message', onMessage)
      if (msg.error) reject(new Error(JSON.stringify(msg.error)))
      else resolve(msg.result)
    }
    ws.on('message', onMessage)
    ws.send(
      JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: {
          expression,
          awaitPromise: true,
          returnByValue: true,
          userGesture: true,
        },
      }),
    )
  })
}

async function main() {
  const target = await findPageTarget()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })

  const result = await evaluate(ws, expression)

  if (result.exceptionDetails) {
    console.error('❌ 执行抛错:')
    console.error(
      result.exceptionDetails.exception?.description || JSON.stringify(result.exceptionDetails),
    )
    process.exitCode = 1
  } else {
    const value = result.result?.value
    console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2))
  }
  ws.close()
}

main().catch(err => {
  console.error('❌', err.message)
  process.exit(1)
})
