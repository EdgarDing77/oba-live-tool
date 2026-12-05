import { createHash, randomUUID } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  type WriteStream,
  writeFileSync,
} from 'node:fs'
import { open, readdir, readFile, rename, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { finished, pipeline } from 'node:stream/promises'
import { CSV_CORE_COLUMNS, csvCell, formatTimeText } from './commentExportFormat'

type Scope = Pick<CommentSessionInfo, 'accountId' | 'platform'>
type Selection = Pick<CommentSessionInfo, 'id' | 'platform'>

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

function directoryName(value: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('账号或平台为空')
  const prefix = value.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40)
  return `${prefix}-${digest(value).slice(0, 12)}`
}

function validId(id: string) {
  if (!/^(?:[a-f\d]{64}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/.test(id)) {
    throw new Error('场次标识无效')
  }
}

/** The root is injected so disk layout and concurrent snapshots can be exercised without Electron. */
export class CommentSessionArchive {
  private lastSessions = new Map<string, CommentSessionInfo>()
  private writers = new Map<string, WriteStream>()
  private closing = new Map<string, Promise<void>>()
  private writeFailures = new Map<string, Error>()

  constructor(
    readonly root: () => string,
    private onError: (error: Error) => void,
  ) {}

  accountDir(accountId: string) {
    return path.join(this.root(), directoryName(accountId))
  }

  private sessionDir(accountId: string, selection: Selection) {
    validId(selection.id)
    return path.join(this.accountDir(accountId), directoryName(selection.platform), selection.id)
  }

  private load(accountId: string, selection: Selection): CommentSessionInfo {
    const dir = this.sessionDir(accountId, selection)
    const meta = JSON.parse(
      readFileSync(path.join(dir, 'session.json'), 'utf8'),
    ) as CommentSessionInfo
    if (
      meta.id !== selection.id ||
      meta.accountId !== accountId ||
      meta.platform !== selection.platform
    ) {
      throw new Error('场次与直播间不匹配')
    }
    return meta
  }

  select(scope: Scope, broadcastId?: string, resumeId?: string): CommentSessionInfo {
    const id = broadcastId
      ? digest(JSON.stringify([scope.platform, scope.accountId, broadcastId]))
      : (resumeId ?? randomUUID())
    const selection = { ...scope, id }
    const previous = this.lastSessions.get(scope.accountId)
    if (previous?.id === id && previous.platform === scope.platform) {
      if (resumeId && previous.unconfirmed) throw new Error('平台场号确认前的片段无法续接')
      return previous
    }
    if (
      resumeId ||
      existsSync(path.join(this.sessionDir(scope.accountId, selection), 'session.json'))
    ) {
      const stored = this.load(scope.accountId, selection)
      if (resumeId && stored.unconfirmed) throw new Error('平台场号确认前的片段无法续接')
      this.lastSessions.set(scope.accountId, stored)
      return stored
    }
    const session = { ...selection, startedAt: Date.now(), broadcastId }
    this.lastSessions.set(scope.accountId, session)
    return session
  }

  markUnconfirmed(session: CommentSessionInfo) {
    const dir = this.sessionDir(session.accountId, session)
    const meta = path.join(dir, 'session.json')
    if (session.broadcastId || !existsSync(meta)) return
    const temporary = path.join(dir, `.${randomUUID()}.json`)
    writeFileSync(temporary, JSON.stringify({ ...session, unconfirmed: true }, null, 2), {
      flag: 'wx',
      mode: 0o600,
    })
    renameSync(temporary, meta)
    if (this.lastSessions.get(session.accountId)?.id === session.id) {
      this.lastSessions.set(session.accountId, { ...session, unconfirmed: true })
    }
  }

  append(
    session: CommentSessionInfo,
    accountName: string,
    source: string,
    comment: LiveMessage,
    onFailure?: (error: Error) => void,
  ) {
    const dir = this.sessionDir(session.accountId, session)
    const failure = this.writeFailures.get(dir)
    if (failure) throw failure
    let writer = this.writers.get(dir)
    if (!writer) {
      mkdirSync(dir, { recursive: true })
      const metadata = path.join(dir, 'session.json')
      if (!existsSync(metadata))
        writeFileSync(metadata, JSON.stringify(session, null, 2), { flag: 'wx', mode: 0o600 })
      writer = createWriteStream(path.join(dir, 'messages.ndjson'), { flags: 'a', mode: 0o600 })
      const closing = this.closing.get(dir)
      if (closing) {
        writer.cork()
        const nextWriter = writer
        void closing.then(() => nextWriter.uncork())
      }
      writer.on('error', error => {
        this.writeFailures.set(dir, error)
        this.onError(error)
        onFailure?.(error)
      })
      this.writers.set(dir, writer)
    }
    writer.write(
      `${JSON.stringify({
        ...comment,
        account_id: session.accountId,
        account_name: accountName,
        platform: session.platform,
        session_id: session.id,
        broadcast_id: session.broadcastId,
        source,
      })}\n`,
    )
  }

  close(session: CommentSessionInfo) {
    const dir = this.sessionDir(session.accountId, session)
    const writer = this.writers.get(dir)
    if (writer) this.endWriter(dir, writer)
  }

  private endWriter(dir: string, writer: WriteStream) {
    this.writers.delete(dir)
    const previous = this.closing.get(dir)
    const done = Promise.all([previous, finished(writer).catch(error => this.onError(error))]).then(
      () => {
        if (this.closing.get(dir) === done) this.closing.delete(dir)
      },
    )
    this.closing.set(dir, done)
    if (previous) void previous.then(() => writer.end())
    else writer.end()
  }

  async releaseAccount(accountId: string) {
    const prefix = this.accountDir(accountId) + path.sep
    for (const [dir, writer] of this.writers) {
      if (dir.startsWith(prefix)) this.endWriter(dir, writer)
    }
    const pending = Array.from(this.closing).filter(([dir]) => dir.startsWith(prefix))
    await Promise.all(pending.map(([, done]) => done))
    this.lastSessions.delete(accountId)
  }

  async closeAll() {
    for (const [dir, writer] of this.writers) this.endWriter(dir, writer)
    await Promise.all(this.closing.values())
  }

  async listFiles(accountId: string): Promise<ExportFileInfo[]> {
    const account = this.accountDir(accountId)
    if (!existsSync(account)) return []
    const files: ExportFileInfo[] = []
    for (const platform of await readdir(account, { withFileTypes: true })) {
      if (!platform.isDirectory()) continue
      const platformDir = path.join(account, platform.name)
      for (const session of await readdir(platformDir, { withFileTypes: true })) {
        if (!session.isDirectory()) continue
        const dir = path.join(platformDir, session.name)
        try {
          const meta = JSON.parse(
            await readFile(path.join(dir, 'session.json'), 'utf8'),
          ) as CommentSessionInfo
          if (this.sessionDir(accountId, meta) !== dir || meta.accountId !== accountId) continue
          const info = await stat(path.join(dir, 'messages.ndjson'))
          files.push({ ...meta, size: info.size, modifiedAt: info.mtimeMs })
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.onError(error as Error)
        }
      }
    }
    return files.sort((a, b) => b.startedAt - a.startedAt)
  }

  /** Both passes read the same complete byte range even while the broadcast continues. */
  async exportCsv(accountId: string, selection: Selection) {
    const dir = this.sessionDir(accountId, selection)
    await this.closing.get(dir)
    const writer = this.writers.get(dir)
    if (writer)
      await new Promise<void>((resolve, reject) =>
        writer.write('', e => (e ? reject(e) : resolve())),
      )
    if (this.writeFailures.has(dir)) throw this.writeFailures.get(dir)
    if (!existsSync(path.join(dir, 'messages.ndjson')))
      throw new Error('本场暂无已保存的评论。请确认本直播间已开启场次记录。')
    const session = this.load(accountId, selection)
    const file = path.join(dir, 'messages.ndjson')
    const snapshot = await open(file, 'r')
    let size = 0
    try {
      let end = (await snapshot.stat()).size
      const tail = Buffer.alloc(4096)
      while (end > 0) {
        const start = Math.max(0, end - tail.length)
        const { bytesRead } = await snapshot.read(tail, 0, end - start, start)
        const newline = tail.subarray(0, bytesRead).lastIndexOf(10)
        if (newline >= 0) {
          size = start + newline + 1
          break
        }
        end = start
      }
    } finally {
      await snapshot.close()
    }
    if (!size) throw new Error('本场暂无已记录的数据')
    async function* records() {
      const stream = createReadStream(file, { end: size - 1, encoding: 'utf8' })
      const lines = createInterface({ input: stream, crlfDelay: Number.POSITIVE_INFINITY })
      try {
        for await (const line of lines) {
          if (!line) continue
          const record = JSON.parse(line) as Record<string, unknown>
          if (record.account_id !== accountId || record.session_id !== session.id)
            throw new Error('数据文件中的场次不匹配')
          yield record
        }
      } finally {
        lines.close()
        stream.destroy()
      }
    }

    const extra = new Set<string>()
    let count = 0
    for await (const record of records()) {
      count++
      for (const key of Object.keys(record)) {
        if (!(CSV_CORE_COLUMNS as readonly string[]).includes(key)) extra.add(key)
      }
    }
    const columns = [...CSV_CORE_COLUMNS, ...[...extra].sort()]
    async function* csvLines() {
      yield `\uFEFF${columns.join(',')}`
      for await (const record of records()) {
        yield `\r\n${columns.map(key => csvCell(key === 'time_text' ? formatTimeText(Number(record.time)) : record[key])).join(',')}`
      }
    }
    const stamp = new Date(session.startedAt).toISOString().replace(/[:.]/g, '-')
    const label = session.unconfirmed ? '场号确认前片段' : '直播评论'
    const fileName = `${label}_${stamp}_${session.id.slice(0, 8)}.csv`
    const filePath = path.join(dir, fileName)
    const temporary = path.join(dir, `.${randomUUID()}.tmp`)
    try {
      await pipeline(
        Readable.from(csvLines()),
        createWriteStream(temporary, { flags: 'wx', mode: 0o600 }),
      )
      await rename(temporary, filePath)
    } finally {
      await unlink(temporary).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
    }
    return { filePath, fileName, count }
  }
}
