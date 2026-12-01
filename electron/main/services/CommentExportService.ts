import { createWriteStream, existsSync, type WriteStream } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { app, shell } from 'electron'
import { createLogger } from '#/logger'
import { buildCsv } from './commentExportFormat'

const SCOPE = '数据导出'

/** NDJSON 文件后缀 */
const DATA_SUFFIX = '.ndjson'
/** 导出的 CSV 文件后缀 */
const CSV_SUFFIX = '.csv'

/** 单条落盘记录的元信息 */
export type CommentExportMeta = {
  platform: string
  accountId: string
  accountName: string
  source: string
}

type ExportStream = {
  stream: WriteStream
  filePath: string
  meta: CommentExportMeta
  count: number
}

/** 把文件名里的非法字符替换掉，避免 Windows 下无法落盘 */
function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'unknown'
}

/** 按本地时区生成 YYYYMMDD 目录日期 */
function dateStamp(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}${m}${d}`
}

/**
 * 实时消息数据落盘服务。
 *
 * 监听期间收到的每条消息都会以 NDJSON（每行一个 JSON 对象）的形式追加写入文件，
 * 文件按「平台_账号_日期」分文件存放。相比 WebSocket 广播，这种方式不依赖外部客户端，
 * 应用自身监听期间的数据不会因为没有客户端连接而丢失。
 */
export class CommentExportService {
  private logger = createLogger(SCOPE)
  private streams = new Map<string, ExportStream>()

  /** 导出目录：用户数据目录下的 exports */
  get exportDir(): string {
    return path.join(app.getPath('userData'), 'exports')
  }

  /** 确保导出目录存在 */
  async ensureDir(): Promise<string> {
    const dir = this.exportDir
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true })
    }
    return dir
  }

  /** 计算某个账号当天对应的数据文件路径 */
  private resolveDataFile(meta: CommentExportMeta): string {
    const name = `${sanitizeFileName(meta.platform)}_${sanitizeFileName(meta.accountId)}_${dateStamp()}`
    return path.join(this.exportDir, `${name}${DATA_SUFFIX}`)
  }

  /**
   * 开始为某个账号落盘。若已有流则复用。
   * @returns 数据文件路径
   */
  async open(meta: CommentExportMeta): Promise<string> {
    const existing = this.streams.get(meta.accountId)
    if (existing) return existing.filePath

    await this.ensureDir()
    const filePath = this.resolveDataFile(meta)
    const stream = createWriteStream(filePath, { flags: 'a', encoding: 'utf8' })
    // 写入端异常不应该影响评论监听本身
    stream.on('error', err => {
      this.logger.error(`写入导出文件失败: ${filePath}`, err)
    })
    this.streams.set(meta.accountId, { stream, filePath, meta, count: 0 })
    this.logger.info(`开始记录实时数据: ${filePath}`)
    return filePath
  }

  /** 运行时切换监听来源时，同步更新落盘记录的来源字段 */
  setSource(accountId: string, source: string): void {
    const entry = this.streams.get(accountId)
    if (entry) {
      entry.meta.source = source
    }
  }

  /** 追加一条消息记录 */
  append(accountId: string, message: LiveMessage): void {
    const entry = this.streams.get(accountId)
    if (!entry) return

    // 直播跨天时切换到新的数据文件
    const expectedPath = this.resolveDataFile(entry.meta)
    if (expectedPath !== entry.filePath) {
      try {
        entry.stream.end()
      } catch (err) {
        this.logger.error('关闭导出文件失败', err)
      }
      const stream = createWriteStream(expectedPath, { flags: 'a', encoding: 'utf8' })
      stream.on('error', err => {
        this.logger.error(`写入导出文件失败: ${expectedPath}`, err)
      })
      entry.stream = stream
      entry.filePath = expectedPath
      this.logger.info(`已切换到新的数据文件: ${expectedPath}`)
    }

    const record = {
      platform: entry.meta.platform,
      account_id: entry.meta.accountId,
      account_name: entry.meta.accountName,
      source: entry.meta.source,
      ...message,
    }
    try {
      entry.stream.write(`${JSON.stringify(record)}\n`)
      entry.count += 1
    } catch (err) {
      this.logger.error('写入导出记录失败', err)
    }
  }

  /** 关闭某个账号的写入流 */
  close(accountId: string): void {
    const entry = this.streams.get(accountId)
    if (!entry) return
    try {
      entry.stream.end()
    } catch (err) {
      this.logger.error('关闭导出文件失败', err)
    }
    this.streams.delete(accountId)
    this.logger.info(`已停止记录实时数据，共写入 ${entry.count} 条`)
  }

  /** 关闭全部写入流，应用退出前调用 */
  closeAll(): void {
    for (const accountId of [...this.streams.keys()]) {
      this.close(accountId)
    }
  }

  /** 当前正在记录的文件数量 */
  get activeCount(): number {
    return this.streams.size
  }

  /** 列出导出目录下已有的数据文件 */
  async listFiles(): Promise<ExportFileInfo[]> {
    await this.ensureDir()
    const names = await readdir(this.exportDir)
    const files: ExportFileInfo[] = []
    for (const name of names) {
      if (!name.endsWith(DATA_SUFFIX)) continue
      const filePath = path.join(this.exportDir, name)
      try {
        const info = await stat(filePath)
        if (!info.isFile()) continue
        files.push({
          name,
          filePath,
          size: info.size,
          modifiedAt: info.mtimeMs,
        })
      } catch {
        // 文件可能刚好被清理，跳过即可
      }
    }
    files.sort((a, b) => b.modifiedAt - a.modifiedAt)
    return files
  }

  /** 读取全部数据文件并解析成记录数组 */
  private async readRecords(accountId?: string): Promise<Record<string, unknown>[]> {
    await this.ensureDir()
    const names = (await readdir(this.exportDir)).filter(n => n.endsWith(DATA_SUFFIX))
    const records: Record<string, unknown>[] = []
    for (const name of names) {
      const filePath = path.join(this.exportDir, name)
      let content: string
      try {
        content = await readFile(filePath, 'utf8')
      } catch (err) {
        this.logger.error(`读取导出文件失败: ${name}`, err)
        continue
      }
      for (const line of content.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const record = JSON.parse(trimmed) as Record<string, unknown>
          if (accountId && record.account_id !== accountId) continue
          records.push(record)
        } catch {
          // 跳过损坏的行，不影响其它数据
        }
      }
    }
    return records
  }

  /**
   * 将记录导出为 CSV 文件。
   * @param accountId 指定账号时只导出该账号的数据，不传则导出全部
   */
  async exportCsv(
    accountId?: string,
  ): Promise<{ filePath: string; fileName: string; count: number }> {
    const records = await this.readRecords(accountId)

    const stamp = dateStamp()
    const scopeName = accountId ? sanitizeFileName(accountId) : 'all'
    const fileName = `live-data_${scopeName}_${stamp}${CSV_SUFFIX}`
    const filePath = path.join(this.exportDir, fileName)
    // 加 BOM，保证 Excel 打开中文不乱码
    await writeFile(filePath, `\uFEFF${buildCsv(records)}`, 'utf8')
    this.logger.info(`已导出 ${records.length} 条记录到 ${fileName}`)
    return { filePath, fileName, count: records.length }
  }

  /** 在系统文件管理器中打开导出目录 */
  async openFolder(): Promise<string> {
    const dir = await this.ensureDir()
    await shell.openPath(dir)
    return dir
  }
}

export const commentExportService = new CommentExportService()
