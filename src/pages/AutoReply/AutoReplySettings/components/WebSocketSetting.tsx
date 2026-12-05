import { useId } from 'react'
import ValidatedNumberInput from '@/components/common/ValidateNumberInput'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useAutoReplyConfig } from '@/hooks/useAutoReplyConfig'

export function WebSocketSetting() {
  const { config, updateWSConfig } = useAutoReplyConfig()
  const websocketId = useId()
  return (
    <div className="flex flex-col space-y-1">
      <div className="flex justify-between">
        <div className="flex items-center space-x-2">
          <Switch
            id={websocketId}
            checked={!!config.ws?.enable}
            onCheckedChange={checked => updateWSConfig({ enable: checked })}
          />
          <Label htmlFor={websocketId}>启用 WebSocket 服务</Label>
        </div>
        <div className="flex space-x-1 items-center">
          <Label>端口号：</Label>
          <ValidatedNumberInput
            disabled={!config.ws?.enable}
            className="w-24"
            type="number"
            placeholder="12354"
            min={2000}
            max={65535}
            value={config.ws?.port ?? 12354}
            onCommit={value => updateWSConfig({ port: value })}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        开始监听后，仅向本机客户端广播这个直播间的评论。多个直播间同时使用时，请分别设置不同的端口。
        <br />
        可以通过 WebSocket 客户端连接
        <span className="border p-0.5 px-1 rounded-md mx-1">
          ws://127.0.0.1:{config.ws?.port ?? 12354}
        </span>
      </p>
    </div>
  )
}
