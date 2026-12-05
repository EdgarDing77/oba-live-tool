import { useCallback, useEffect, useState } from 'react'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import { Title } from '@/components/common/Title'
import { CarbonPlayFilledAlt } from '@/components/icons/carbon'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useAccounts } from '@/hooks/useAccounts'
import { useCurrentLiveControl } from '@/hooks/useLiveControl'
import { defaultRedPacketSettings, useRedPacketStore } from '@/hooks/useRedPacket'
import { useToast } from '@/hooks/useToast'

const DURATION_OPTIONS = [
  { value: '1分钟', label: '1分钟' },
  { value: '2分钟', label: '2分钟' },
  { value: '10分钟', label: '10分钟' },
  { value: '30分钟', label: '30分钟' },
  { value: '1小时', label: '1小时' },
  { value: '3小时', label: '3小时' },
  { value: '6小时', label: '6小时' },
] as const

function formatRemaining(seconds: number): string {
  if (seconds <= 0) return ''
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const parts: string[] = []
  if (h > 0) parts.push(`${h}时`)
  if (m > 0) parts.push(`${m}分`)
  parts.push(`${s}秒`)
  return parts.join('')
}

export default function RedPacket() {
  const { toast } = useToast()
  const accountId = useAccounts(store => store.currentAccountId)
  const isConnected = useCurrentLiveControl(context => context.isConnected)
  const settings = useRedPacketStore(s => s.contexts[accountId] ?? defaultRedPacketSettings)
  const { cooldownSeconds, duration, lastSendTime } = settings
  const isSending = useRedPacketStore(s => Boolean(s.sending[accountId]))
  const updateSettings = useRedPacketStore(s => s.updateSettings)
  const setSending = useRedPacketStore(s => s.setSending)
  const [now, setNow] = useState(Date.now)
  const deadline = lastSendTime + cooldownSeconds * 1000
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000))
  const isCoolingDown = remaining > 0

  useEffect(() => {
    const start = Date.now()
    setNow(start)
    if (deadline <= start) return
    const timer = setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time >= deadline) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [deadline])

  const handleSend = useCallback(async () => {
    if (useRedPacketStore.getState().sending[accountId] || Date.now() < deadline) return
    setSending(accountId, true)
    try {
      const result = await window.ipcRenderer.invoke(
        IPC_CHANNELS.tasks.redPacket.send,
        accountId,
        duration,
      )
      if (result) {
        toast.success('红包投放成功')
        const time = Date.now()
        setNow(time)
        updateSettings(accountId, { lastSendTime: time })
      } else {
        toast.error('红包投放失败，请查看日志')
      }
    } catch {
      toast.error('红包投放出错')
    } finally {
      setSending(accountId, false)
    }
  }, [deadline, accountId, duration, toast, updateSettings, setSending])

  const handleCooldownChange = useCallback(
    (value: string) => {
      const num = Number(value)
      if (!Number.isNaN(num) && num >= 0) {
        updateSettings(accountId, { cooldownSeconds: Math.min(86400, Math.floor(num)) })
      }
    },
    [accountId, updateSettings],
  )

  const buttonLabel = isSending
    ? '正在发放红包...'
    : isCoolingDown
      ? `冷却中 ${formatRemaining(remaining)}`
      : '一键发红包'

  return (
    <div className="container py-8 space-y-4">
      <div className="flex items-center justify-between">
        <Title title="一键发红包" description="自动在中控台发放店铺红包" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>投放设置</CardTitle>
          <CardDescription>
            点击按钮后将自动执行：作废生效中的红包 &rarr; 选择未生效红包点击"投放" &rarr;
            选择限时领取时长 &rarr; 确定
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <Label>限时领取时长</Label>
            <Select
              value={duration}
              onValueChange={duration => updateSettings(accountId, { duration })}
            >
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DURATION_OPTIONS.map(opt => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">投放红包时自动选择的限时领取时长</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="packet-cooldown">冷却时间（秒）</Label>
            <div className="flex items-center space-x-2">
              <Input
                id="packet-cooldown"
                type="number"
                value={cooldownSeconds}
                onChange={e => handleCooldownChange(e.target.value)}
                className="w-32"
                min="0"
                max="86400"
                step="1"
              />
              <span className="text-sm text-muted-foreground">
                秒（0 = 无冷却，最大 86400 = 24小时）
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              每次发放红包后需等待冷却时间结束才能再次发放，防止误操作
            </p>
          </div>

          <div className="flex items-center gap-4">
            <Button
              onClick={handleSend}
              disabled={isConnected !== 'connected' || isSending || isCoolingDown}
              size="lg"
            >
              <CarbonPlayFilledAlt className="mr-2 h-4 w-4" />
              {buttonLabel}
            </Button>
          </div>
          {isConnected !== 'connected' && (
            <p className="text-sm text-muted-foreground">请先连接直播控制台</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
