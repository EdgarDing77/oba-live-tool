import { useEffect } from 'react'
import { useLocation } from 'react-router'
import AIModelInfo from '@/components/ai-chat/AIModelInfo'
import { APIKeyDialog } from '@/components/ai-chat/APIKeyDialog'
import { Title } from '@/components/common/Title'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useAccounts } from '@/hooks/useAccounts'
import { AccountSetting } from '@/pages/SettingsPage/components/AccountSetting'
import { BrowserSetting } from '@/pages/SettingsPage/components/BrowserSetting'
import { DevSetting } from '@/pages/SettingsPage/components/DevSetting'
import { OtherSetting } from '@/pages/SettingsPage/components/OtherSetting'
import { UpdateSetting } from '@/pages/SettingsPage/components/UpdateSetting'

export default function Settings() {
  const location = useLocation()

  // 处理锚点定位（因为是路由是 Hash 模式，无法自动处理锚点定位）
  useEffect(() => {
    const hash = location.hash
    if (hash) {
      const el = document.getElementById(hash.slice(1))
      if (el) {
        el.scrollIntoView({ behavior: 'smooth' })
      }
    }
  }, [location.hash])
  return (
    <div className="container py-8">
      <div className="mb-6">
        <Title title="全局设置" description="管理所有直播间共用的浏览器默认路径和应用偏好" />
      </div>

      <div className="space-y-8">
        <BrowserSetting global />
        <Card id="auto-reply-model">
          <CardHeader>
            <CardTitle>自动回复模型</CardTitle>
            <CardDescription>
              所有直播间共用模型和 API 密钥。每个直播间单独设置提示词和发送规则。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <APIKeyDialog type="autoReply" />
            <AIModelInfo type="autoReply" />
          </CardContent>
        </Card>
        <UpdateSetting />
        <DevSetting />
        <OtherSetting />
      </div>
    </div>
  )
}

export function RoomSettings() {
  const account = useAccounts(s => s.getCurrentAccount())
  return (
    <div className="container space-y-8 py-8">
      <Title title="直播间设置" description={`管理「${account?.name}」的浏览器、登录信息和名称`} />
      <BrowserSetting />
      <AccountSetting />
    </div>
  )
}
