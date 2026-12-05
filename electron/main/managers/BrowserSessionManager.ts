import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, readlink, rename, rm, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import path from 'node:path'
import { type BrowserContext, chromium, type Page } from 'playwright'

export interface BrowserSession {
  context: BrowserContext
  page: Page
  profilePath: string
  close(): Promise<void>
}

export interface BrowserConfig {
  chromePath?: string
  headless?: boolean
  storageState?: string
}

const platformHosts: Record<LiveControlPlatform, string[]> = {
  douyin: ['fxg.jinritemai.com', 'compass.jinritemai.com'],
  buyin: ['buyin.jinritemai.com', 'compass.jinritemai.com'],
  eos: ['eos.douyin.com'],
  wxchannel: ['channels.weixin.qq.com'],
  kuaishou: ['zs.kwaixiaodian.com', 'login.kwaixiaodian.com'],
  taobao: ['liveplatform.taobao.com', 'login.taobao.com'],
  xiaohongshu: ['ark.xiaohongshu.com', 'customer.xiaohongshu.com'],
  pgy: ['pgy.xiaohongshu.com'],
  dev: [],
}

type LoginState = Awaited<ReturnType<BrowserContext['storageState']>>

function legacyLogin(raw: string, platform: LiveControlPlatform): LoginState | undefined {
  let saved: LoginState
  try {
    saved = JSON.parse(raw)
  } catch {
    return
  }
  if (!Array.isArray(saved?.cookies) || !Array.isArray(saved?.origins)) return
  const hosts = platformHosts[platform]
  const origins = saved.origins.filter(entry => {
    if (!entry || !Array.isArray(entry.localStorage) || !URL.canParse(entry.origin)) return false
    const url = new URL(entry.origin)
    return url.protocol === 'https:' && hosts.includes(url.hostname)
  })
  const cookies = saved.cookies.filter(cookie => {
    if (typeof cookie?.domain !== 'string') return false
    const domain = cookie.domain.toLowerCase().replace(/^\./, '')
    // Exact host cookies and the platform's own registrable domain only.
    return hosts.some(host => host === domain || host.split('.').slice(1).join('.') === domain)
  })
  if (cookies.length || origins.length) return { cookies, origins }
}

async function exists(file: string) {
  try {
    await lstat(file)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

async function markLegacyConsumed(file: string, value: string) {
  try {
    await writeFile(file, value, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

/** Chromium on macOS/Linux may leave a host-PID symlink after a crash. */
async function profileInUse(profile: string) {
  const lock = path.join(profile, 'SingletonLock')
  if (!(await exists(lock))) return false
  const target = await readlink(lock).catch(() => '')
  const match = /^(.+)-([1-9]\d*)$/.exec(target)
  if (match?.[1] === hostname()) {
    try {
      process.kill(Number(match[2]), 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
    }
  }
  return true
}

async function privateDirectory(dir: string) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if (!(await lstat(dir)).isDirectory()) throw new Error('浏览器资料路径必须是本机目录')
}

export class BrowserSessionManager {
  private rooms = new Map<
    string,
    { platform: LiveControlPlatform; ready: Promise<BrowserSession> }
  >()
  private resetting = new Set<string>()

  constructor(private profileRoot?: string) {}

  private async profileLocations(accountId: string) {
    if (typeof accountId !== 'string' || !accountId.trim()) throw new Error('直播间标识无效')
    const root =
      this.profileRoot ??
      path.join((await import('electron')).app.getPath('userData'), 'browser-profiles')
    await privateDirectory(root)
    const key = createHash('sha256').update(accountId).digest('hex')
    const retiredRoot = path.join(root, '.removed')
    await privateDirectory(retiredRoot)
    return { dir: path.join(root, key), retired: path.join(retiredRoot, key) }
  }

  private async accountDirectory(accountId: string) {
    const { dir, retired } = await this.profileLocations(accountId)
    if (await exists(retired)) throw new Error('此直播间已删除')
    await privateDirectory(dir)
    return dir
  }

  async createSession(
    accountId: string,
    platform: LiveControlPlatform,
    config: BrowserConfig,
  ): Promise<BrowserSession> {
    if (!Object.hasOwn(platformHosts, platform)) throw new Error('直播平台无效')
    if (this.resetting.has(accountId)) throw new Error('正在重置本直播间浏览器资料')
    const current = this.rooms.get(accountId)
    if (current) {
      if (current.platform !== platform) throw new Error('请先断开当前平台的连接')
      return current.ready
    }

    const release = () => {
      if (this.rooms.get(accountId)?.ready === ready) this.rooms.delete(accountId)
    }
    const ready = this.open(accountId, platform, config, release)
    this.rooms.set(accountId, { platform, ready })
    try {
      return await ready
    } catch (error) {
      release()
      throw error
    }
  }

  private async open(
    accountId: string,
    platform: LiveControlPlatform,
    config: BrowserConfig,
    release: () => void,
  ): Promise<BrowserSession> {
    const accountDir = await this.accountDirectory(accountId)
    const profilePath = path.join(accountDir, platform)
    await privateDirectory(profilePath)
    const migrationMarker = path.join(accountDir, '.legacy-login-consumed')
    const fresh = (await readdir(profilePath)).length === 0
    const legacy =
      fresh && config.storageState && !(await exists(migrationMarker))
        ? legacyLogin(config.storageState, platform)
        : undefined
    let executablePath = config.chromePath
    if (!executablePath) {
      const { findChromium } = await import('#/utils/checkChrome')
      executablePath = await findChromium()
    }
    // Chromium owns the native profile lock. Do not remove it or attach to another process.
    const context = await chromium.launchPersistentContext(profilePath, {
      executablePath,
      headless: config.headless ?? true,
      chromiumSandbox: true,
      viewport: null,
    })
    const browser = context.browser()
    browser?.once('disconnected', release)
    if (!browser) context.once('close', release)
    let closing: Promise<void> | undefined
    const close = () => {
      closing ??= context
        .close()
        .then(release)
        .catch(error => {
          closing = undefined
          throw error
        })
      return closing
    }
    try {
      if (legacy) {
        await context.setStorageState(legacy)
        await markLegacyConsumed(migrationMarker, platform)
      }
      const page = context.pages()[0] ?? (await context.newPage())
      return { context, page, profilePath, close }
    } catch (error) {
      await close()
      throw error
    }
  }

  async removeRoomProfiles(accountId: string) {
    if (this.resetting.has(accountId)) throw new Error('正在处理本直播间资料')
    this.resetting.add(accountId)
    try {
      // A previous close may have failed. Retry it before touching any profile on disk.
      const room = this.rooms.get(accountId)
      if (room) await (await room.ready).close()
      const { dir, retired } = await this.profileLocations(accountId)
      const hasProfiles = await exists(dir)
      const alreadyRetired = await exists(retired)
      for (const folder of [hasProfiles ? dir : null, alreadyRetired ? retired : null]) {
        if (!folder) continue
        if (!(await lstat(folder)).isDirectory()) throw new Error('直播间资料路径无效')
        for (const entry of await readdir(folder, { withFileTypes: true })) {
          if (entry.isDirectory() && (await profileInUse(path.join(folder, entry.name)))) {
            throw new Error('浏览器资料仍被占用，请关闭对应 Chrome 窗口后重试')
          }
        }
      }
      // Rename first: an interrupted purge can be replayed, but this ID cannot launch again.
      if (!alreadyRetired) {
        if (hasProfiles) await rename(dir, retired)
        else await mkdir(retired, { mode: 0o700 })
      }
      const options = { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }
      if (hasProfiles && alreadyRetired) await rm(dir, options)
      for (const entry of await readdir(retired)) {
        await rm(path.join(retired, entry), options)
      }
    } finally {
      this.resetting.delete(accountId)
    }
  }

  async resetRoomProfile(accountId: string) {
    if (this.rooms.has(accountId) || this.resetting.has(accountId))
      throw new Error('请先断开本直播间并等待浏览器关闭')
    this.resetting.add(accountId)
    try {
      const dir = await this.accountDirectory(accountId)
      const entries = (await readdir(dir, { withFileTypes: true })).filter(entry =>
        Object.hasOwn(platformHosts, entry.name),
      )
      for (const entry of entries) {
        const profile = path.join(dir, entry.name)
        if (!entry.isDirectory() || (await exists(path.join(profile, 'SingletonLock')))) {
          throw new Error('浏览器资料仍被占用或路径无效，请关闭对应 Chrome 窗口后重试')
        }
      }
      // Keep this marker even after resetting all profiles: old renderer credentials must not reappear.
      await markLegacyConsumed(path.join(dir, '.legacy-login-consumed'), 'reset')
      for (const entry of entries)
        await rm(path.join(dir, entry.name), {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 150,
        })
    } finally {
      this.resetting.delete(accountId)
    }
  }
}

export const browserManager = new BrowserSessionManager()
