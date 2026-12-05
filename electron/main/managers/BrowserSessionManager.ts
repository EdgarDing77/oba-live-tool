import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  chromium,
  type Page,
} from 'playwright'

export interface BrowserSession {
  context: BrowserContext
  page: Page
  /** 释放本房间的上下文；最后一个房间退出时同时关闭浏览器。 */
  close(): Promise<void>
}

export type StorageState = BrowserContextOptions['storageState']
export interface BrowserConfig {
  chromePath?: string
  headless?: boolean
  storageState?: string
}

interface BrowserEntry {
  browser: Promise<Browser>
  rooms: number
}

export class BrowserSessionManager {
  private entries = new Map<string, BrowserEntry>()

  constructor(
    private launch = (executablePath: string, headless: boolean) =>
      chromium.launch({ executablePath, headless, chromiumSandbox: true }),
  ) {}

  public async createSession(
    headless = true,
    storageState?: StorageState,
    chromePath?: string,
  ): Promise<BrowserSession> {
    let path = chromePath
    if (!path) {
      const { findChromium } = await import('#/utils/checkChrome')
      path = await findChromium()
    }
    const key = JSON.stringify([path, headless])
    let entry = this.entries.get(key)
    if (!entry) {
      const browser = this.launch(path, headless)
      const created = { browser, rooms: 0 }
      this.entries.set(key, created)
      const forget = () => {
        if (this.entries.get(key) === created) this.entries.delete(key)
      }
      void browser.then(instance => instance.once('disconnected', forget), forget)
      entry = created
    }
    // 等待 launch/newContext 时也要持有引用，避免其他房间同时退出导致浏览器提前关闭。
    const lease = entry
    lease.rooms++
    const browser = await lease.browser
    let context: BrowserContext | undefined
    let closing: Promise<void> | undefined
    const release = async () => {
      try {
        await context?.close()
      } finally {
        if (--lease.rooms === 0) {
          if (this.entries.get(key) === lease) this.entries.delete(key)
          await browser.close()
        }
      }
    }
    const close = () => (closing ??= release())
    try {
      context = await browser.newContext({ viewport: null, storageState })
      const page = await context.newPage()
      return { context, page, close }
    } catch (error) {
      await close()
      throw error
    }
  }
}

export const browserManager = new BrowserSessionManager()
