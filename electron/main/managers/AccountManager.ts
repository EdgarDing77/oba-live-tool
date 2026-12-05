import { Result } from '@praha/byethrow'
import { ErrorFactory } from '@praha/error-factory'
import { type BrowserConfig, browserManager } from '#/managers/BrowserSessionManager'
import { unregisterRoomShortcuts } from '#/managers/RoomShortcuts'
import { AccountSession } from '#/services/AccountSession'

class AccountNotFoundError extends ErrorFactory({
  name: 'AccountNotFoundError',
  message: '直播间尚未连接中控台',
}) {}

export class AccountManager {
  private sessions = new Map<string, AccountSession>()
  private closing = new Map<string, Promise<void>>()
  private cleanupEpoch = 0
  private cleaning?: Promise<void>
  private resetting = new Map<string, Promise<void>>()
  private accountNames = new Map<string, string>()

  async connect(platform: LiveControlPlatform, account: Account, config: BrowserConfig) {
    if (this.cleaning) throw new Error('正在关闭直播工作台')
    if (this.resetting.has(account.id)) throw new Error('正在重置本直播间浏览器资料')
    const epoch = this.cleanupEpoch
    const closing = this.closing.get(account.id)
    if (closing) {
      await closing
      if (epoch !== this.cleanupEpoch) throw new Error('连接已取消')
    }
    let session = this.sessions.get(account.id)
    if (!session) {
      this.setAccountName(account.id, account.name)
      const created: AccountSession = new AccountSession(platform, account, () => {
        if (this.sessions.get(account.id) === created) void this.closeSession(account.id)
      })
      this.sessions.set(account.id, created)
      session = created
    }
    if (session.platformName !== platform) throw new Error('请先断开当前平台的连接')
    try {
      await session.connect(config)
    } catch (error) {
      if (this.sessions.get(account.id) === session) await this.closeSession(account.id)
      throw error
    }
  }

  async resetRoomProfile(accountId: string) {
    if (
      this.cleaning ||
      this.sessions.has(accountId) ||
      this.closing.has(accountId) ||
      this.resetting.has(accountId)
    ) {
      throw new Error('请先断开本直播间并等待浏览器关闭')
    }
    const resetting = browserManager.resetRoomProfile(accountId).finally(() => {
      this.resetting.delete(accountId)
    })
    this.resetting.set(accountId, resetting)
    return resetting
  }

  snapshot(): RoomRuntimeSnapshot[] {
    return Array.from(this.sessions.values(), session => session.snapshot())
  }

  getSession(accountId: string): Result.Result<AccountSession, Error> {
    const session = this.sessions.get(accountId)
    return session?.isReady ? Result.succeed(session) : Result.fail(new AccountNotFoundError())
  }

  setAccountName(accountId: string, accountName: string) {
    this.accountNames.set(accountId, accountName)
  }

  getAccountName(accountId: string) {
    return this.accountNames.get(accountId) ?? '未定义账号'
  }

  closeSession(accountId: string): Promise<void> {
    const session = this.sessions.get(accountId)
    if (!session) return this.closing.get(accountId) ?? Promise.resolve()
    unregisterRoomShortcuts(accountId)
    this.sessions.delete(accountId)
    const closing = session.disconnect().finally(() => {
      this.closing.delete(accountId)
    })
    this.closing.set(accountId, closing)
    return closing
  }

  cleanup() {
    if (this.cleaning) return this.cleaning
    ++this.cleanupEpoch
    for (const accountId of this.sessions.keys()) void this.closeSession(accountId)
    this.cleaning = Promise.all([...this.closing.values(), ...this.resetting.values()])
      .then(() => {})
      .finally(() => {
        this.cleaning = undefined
      })
    return this.cleaning
  }
}

export const accountManager = new AccountManager()
