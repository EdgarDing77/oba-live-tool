import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { app, shell } from 'electron'
import { createLogger } from '#/logger'
import { CommentSessionArchive } from './commentSessionArchive'

const logger = createLogger('数据导出')

class CommentExportService extends CommentSessionArchive {
  async openFolder(accountId?: string) {
    const dir = accountId ? this.accountDir(accountId) : this.root()
    await mkdir(dir, { recursive: true })
    const error = await shell.openPath(dir)
    if (error) throw new Error(error)
    return dir
  }
}

export const commentExportService = new CommentExportService(
  () => path.join(app.getPath('userData'), 'exports'),
  error => logger.error('评论归档失败', error),
)
