import type { IncomingMessage } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { createLogger } from '#/logger'

const DEFAULT_PORT = 12354
const MAX_BUFFERED_BYTES = 1024 * 1024

function isLocalOrigin(origin?: string) {
  if (origin === undefined) return true // 桌面采集客户端通常不发送 Origin
  try {
    const url = new URL(origin)
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    )
  } catch {
    return false
  }
}

export class WebSocketService {
  private wss: WebSocketServer | null = null
  private starting?: Promise<void>
  private readonly logger = createLogger('WebSocket服务')

  start(port = DEFAULT_PORT) {
    if (this.starting) return this.starting
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return Promise.reject(new Error('无效的 WebSocket 端口'))
    }
    const server = new WebSocketServer({
      host: '127.0.0.1',
      port,
      perMessageDeflate: false,
      maxPayload: 16 * 1024,
      verifyClient: ({ req }: { req: IncomingMessage }) => isLocalOrigin(req.headers.origin),
    })
    this.wss = server
    this.starting = new Promise<void>((resolve, reject) => {
      server.once('listening', () => {
        this.logger.success(`评论广播已启动，地址 127.0.0.1:${port}`)
        resolve()
      })
      server.on('error', err => {
        this.logger.error(`评论广播端口 ${port} 出错，请为每个直播间设置独立端口`, err)
        if (this.wss === server) this.stop()
        reject(err)
      })
      server.once('close', () => reject(new Error('WebSocket 服务已关闭')))
    })
    server.on('connection', socket => {
      socket.on('error', err => this.logger.warn('评论广播客户端连接出错', err))
    })
    return this.starting
  }

  broadcast<T>(data: T) {
    const clients = this.wss?.clients
    if (!clients?.size) return
    const message = JSON.stringify(data)
    for (const client of clients) {
      if (client.readyState !== WebSocket.OPEN) continue
      if (client.bufferedAmount > MAX_BUFFERED_BYTES) client.terminate()
      else client.send(message)
    }
  }

  stop(reason?: unknown) {
    const server = this.wss
    if (!server) return
    this.wss = null
    this.starting = undefined
    for (const client of server.clients) client.terminate()
    server.close()
    this.logger.info('WebSocket 服务已停止', reason)
  }
}
