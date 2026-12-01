import { IPC_CHANNELS } from 'shared/ipcChannels'
import { commentExportService } from '#/services/CommentExportService'
import { typedIpcMainHandle } from '#/utils'

function setupIpcHandlers() {
  // 列出导出目录下的数据文件
  typedIpcMainHandle(IPC_CHANNELS.commentExport.listFiles, async () => {
    return await commentExportService.listFiles()
  })

  // 导出 CSV。不传 accountId 时导出全部账号的数据
  typedIpcMainHandle(IPC_CHANNELS.commentExport.exportCsv, async (_, accountId?: string) => {
    try {
      const { filePath, fileName, count } = await commentExportService.exportCsv(accountId)
      return { ok: true, filePath, fileName, count }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, error: message }
    }
  })

  // 在文件管理器中打开导出目录
  typedIpcMainHandle(IPC_CHANNELS.commentExport.openFolder, async () => {
    return await commentExportService.openFolder()
  })
}

export function setupCommentExportIpcHandlers() {
  setupIpcHandlers()
}
