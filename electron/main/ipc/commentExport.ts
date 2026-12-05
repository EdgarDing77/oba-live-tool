import { IPC_CHANNELS } from 'shared/ipcChannels'
import { commentExportService } from '#/services/CommentExportService'
import { typedIpcMainHandle } from '#/utils'

function setupIpcHandlers() {
  // 列出导出目录下的数据文件
  typedIpcMainHandle(IPC_CHANNELS.commentExport.listFiles, async (_, accountId) => {
    return await commentExportService.listFiles(accountId)
  })

  // 只读取指定直播间选中的场次
  typedIpcMainHandle(IPC_CHANNELS.commentExport.exportCsv, async (_, accountId, session) => {
    try {
      const { filePath, fileName, count } = await commentExportService.exportCsv(accountId, session)
      return { ok: true, filePath, fileName, count }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, error: message }
    }
  })

  // 在文件管理器中打开导出目录
  typedIpcMainHandle(IPC_CHANNELS.commentExport.openFolder, async (_, accountId) => {
    return await commentExportService.openFolder(accountId)
  })
}

export function setupCommentExportIpcHandlers() {
  setupIpcHandlers()
}
