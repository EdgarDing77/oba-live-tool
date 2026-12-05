import { Result } from '@praha/byethrow'
import { ErrorFactory } from '@praha/error-factory'
import { type BrowserConfig, browserManager } from '#/managers/BrowserSessionManager'
import { unregisterRoomShortcuts } from '#/managers/RoomShortcuts'
import { AccountSession } from '#/services/AccountSession'
import { commentExportService } from '#/services/CommentExportService'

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
  private removing = new Map<string, Promise<void>>()
  private retirementRequested = new Set<string>()
  private accountNames = new Map<string, string>()

  private assertCanConnect(accountId: string) {
    if (this.cleaning) throw new Error('正在关闭直播工作台')
    if (this.removing.has(accountId) || this.retirementRequested.has(accountId))
      throw new Error('直播间正在删除或已删除')
    if (this.resetting.has(accountId)) throw new Error('正在重置本直播间浏览器资料')
  }

  async connect(platform: LiveControlPlatform, account: Account, config: BrowserConfig) {
    this.assertCanConnect(account.id)
    const epoch = this.cleanupEpoch
    const closing =
      this.closing.get(account.id) ??
      (this.sessions.get(account.id)?.isClosed ? this.closeSession(account.id) : undefined)
    if (closing) {
      await closing
      if (epoch !== this.cleanupEpoch) throw new Error('连接已取消')
      this.assertCanConnect(account.id)
    }
    let session = this.sessions.get(account.id)
    if (!session) {
      this.setAccountName(account.id, account.name)
      const created: AccountSession = new AccountSession(platform, account, () => {
        if (this.sessions.get(account.id) === created)
          void this.closeSession(account.id).catch(() => {})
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
      this.removing.has(accountId) ||
      this.retirementRequested.has(accountId) ||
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

  async removeRoom(accountId: string): Promise<void> {
    if (typeof accountId !== 'string' || !accountId.trim()) throw new Error('直播间标识无效')
    const existing = this.removing.get(accountId)
    if (existing) return existing
    if (this.cleaning) throw new Error('正在关闭直播工作台，请重新打开后重试')
    this.retirementRequested.add(accountId)
    const removal = this.closeAndRemove(accountId).finally(() => this.removing.delete(accountId))
    this.removing.set(accountId, removal)
    return removal
  }

  private async closeAndRemove(accountId: string) {
    // A standalone reset can finish while this deletion is requested. Recheck native locks
    // in removeRoomProfiles even if that earlier reset failed.
    await this.closeSession(accountId)
    await this.resetting.get(accountId)?.catch(() => {})
    await commentExportService.releaseAccount(accountId)
    await browserManager.removeRoomProfiles(accountId)
    this.accountNames.delete(accountId)
  }

  snapshot(): RoomRuntimeSnapshot[] {
    return [...this.sessions.values()]
      .filter(session => !session.isClosed)
      .map(session => session.snapshot())
  }

  getSession(accountId: string): Result.Result<AccountSession, Error> {
    const session = this.sessions.get(accountId)
    return session?.isReady && !this.removing.has(accountId)
      ? Result.succeed(session)
      : Result.fail(new AccountNotFoundError())
  }

  setAccountName(accountId: string, accountName: string) {
    if (!this.removing.has(accountId) && !this.retirementRequested.has(accountId))
      this.accountNames.set(accountId, accountName)
  }

  getAccountName(accountId: string) {
    return this.accountNames.get(accountId) ?? '未定义账号'
  }

  closeSession(accountId: string): Promise<void> {
    const pending = this.closing.get(accountId)
    if (pending) return pending
    unregisterRoomShortcuts(accountId)
    const session = this.sessions.get(accountId)
    if (!session) return Promise.resolve()
    // Keep ownership on failure so a retry can close the same native browser safely.
    const closing = session
      .disconnect()
      .then(() => {
        this.sessions.delete(accountId)
      })
      .finally(() => this.closing.delete(accountId))
    this.closing.set(accountId, closing)
    return closing
  }

  cleanup() {
    if (this.cleaning) return this.cleaning
    ++this.cleanupEpoch
    for (const accountId of this.sessions.keys()) void this.closeSession(accountId)
    this.cleaning = Promise.allSettled([
      ...this.closing.values(),
      ...this.resetting.values(),
      ...this.removing.values(),
    ])
      .then(results => {
        const failed = results.find(result => result.status === 'rejected')
        if (failed?.status === 'rejected') throw failed.reason
      })
      .finally(() => {
        this.cleaning = undefined
      })
    return this.cleaning
  }
}

export const accountManager = new AccountManager()
