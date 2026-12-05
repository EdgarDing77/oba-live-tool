import { FolderOpen } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useAccounts } from '@/hooks/useAccounts'
import { useAutoReplyConfig } from '@/hooks/useAutoReplyConfig'
import { useToast } from '@/hooks/useToast'

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function DataExportSetting() {
  const { config, updateDataExportConfig } = useAutoReplyConfig()
  const accountId = useAccounts(s => s.currentAccountId)
  const { toast } = useToast()
  const exportId = useId()
  const [files, setFiles] = useState<ExportFileInfo[]>([])

  // 打开设置页时刷新一次已记录的文件概况
  useEffect(() => {
    let cancelled = false
    window.ipcRenderer
      .invoke(IPC_CHANNELS.commentExport.listFiles, accountId)
      .then(result => {
        if (!cancelled) setFiles(result ?? [])
      })
      .catch(() => {
        // 读取失败不打扰用户
      })
    return () => {
      cancelled = true
    }
  }, [accountId])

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
          <Label htmlFor={exportId}>保存本直播间的场次记录</Label>
        </div>
        <Button variant="outline" size="sm" onClick={openExportFolder}>
          <FolderOpen className="h-4 w-4" />
          打开归档总目录
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        下次开始监听后，评论、进店、点赞和订单将按账号、平台和场次保存为 JSON Lines。每场可单独导出
        CSV。
        <br />
        旧版按日保存的文件仍可从「打开归档总目录」查看。
        {files.length > 0 && (
          <>
            <br />
            已记录 {files.length} 个场次，共 {formatSize(totalSize)}。
          </>
        )}
      </p>
    </div>
  )
}
