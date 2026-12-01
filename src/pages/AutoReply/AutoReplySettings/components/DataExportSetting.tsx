import { FolderOpen } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useAutoReplyConfig } from '@/hooks/useAutoReplyConfig'
import { useToast } from '@/hooks/useToast'

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function DataExportSetting() {
  const { config, updateDataExportConfig } = useAutoReplyConfig()
  const { toast } = useToast()
  const exportId = useId()
  const [files, setFiles] = useState<ExportFileInfo[]>([])

  // 打开设置页时刷新一次已记录的文件概况
  useEffect(() => {
    let cancelled = false
    window.ipcRenderer
      .invoke(IPC_CHANNELS.commentExport.listFiles)
      .then(result => {
        if (!cancelled) setFiles(result ?? [])
      })
      .catch(() => {
        // 读取失败不打扰用户
      })
    return () => {
      cancelled = true
    }
  }, [])

  const openExportFolder = async () => {
    try {
      await window.ipcRenderer.invoke(IPC_CHANNELS.commentExport.openFolder)
    } catch (_error) {
      toast.error('打开导出目录失败')
    }
  }

  const totalSize = files.reduce((sum, file) => sum + file.size, 0)

  return (
    <div className="flex flex-col space-y-1">
      <div className="flex justify-between items-center">
        <div className="flex items-center space-x-2">
          <Switch
            id={exportId}
            checked={!!config.dataExport?.enable}
            onCheckedChange={checked => updateDataExportConfig({ enable: checked })}
          />
          <Label htmlFor={exportId}>导出实时数据</Label>
        </div>
        <Button variant="outline" size="sm" onClick={openExportFolder}>
          <FolderOpen className="h-4 w-4" />
          打开目录
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        启用时，点击「开始监听」后会把监听到的评论、进店、点赞、下单等实时消息 以 JSON Lines
        格式写入本地文件，按「平台_账号_日期」分文件存放。
        <br />
        数据保存在应用数据目录下的 exports 文件夹，可在「自动回复」页面一键导出成 CSV。
        {files.length > 0 && (
          <>
            <br />
            已记录 {files.length} 个数据文件，共 {formatSize(totalSize)}。
          </>
        )}
      </p>
    </div>
  )
}
