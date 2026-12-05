import { NavLink } from 'react-router'
import { autoReplyPlatforms } from '@/abilities'
import { useAccounts } from '@/hooks/useAccounts'
import { useCurrentAutoMessage } from '@/hooks/useAutoMessage'
import { useCurrentAutoPopUp } from '@/hooks/useAutoPopUp'
import { useAutoReplyStore } from '@/hooks/useAutoReply'
import { useCurrentLiveControl } from '@/hooks/useLiveControl'
import { cn } from '@/lib/utils'
import { roomPath } from '@/router/RoomWorkspace'
import {
  CarbonBlockStorage,
  CarbonChat,
  CarbonContentDeliveryNetwork,
  CarbonGift,
  CarbonIbmEventAutomation,
  CarbonIbmWatsonTextToSpeech,
  CarbonSettings,
} from '../icons/carbon'

interface SidebarLink {
  path: string
  name: string
  running?: boolean
  icon: React.ReactNode
  end?: boolean
}

function NavigationGroup({ label, links }: { label: string; links: SidebarLink[] }) {
  return (
    <nav aria-label={label} className="space-y-1">
      <h2 className="px-3 pb-2 text-xs font-medium text-muted-foreground">{label}</h2>
      {links.map(link => (
        <NavLink
          key={link.path}
          to={link.path}
          end={link.end}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium',
              isActive ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted',
            )
          }
        >
          <span aria-hidden="true">{link.icon}</span>
          {link.name}
          {link.running && (
            <span className="ml-auto size-2 rounded-full bg-emerald-500">
              <span className="sr-only">运行中</span>
            </span>
          )}
        </NavLink>
      ))}
    </nav>
  )
}

function RoomNavigation({ accountId }: { accountId: string }) {
  const platform = useCurrentLiveControl(context => context.platform)
  const message = useCurrentAutoMessage(context => context.isRunning)
  const popup = useCurrentAutoPopUp(context => context.isRunning)
  const reply = useAutoReplyStore(s => s.contexts[accountId]?.isRunning)
  const links: SidebarLink[] = [
    {
      path: roomPath(accountId),
      name: '直播控制台',
      icon: <CarbonContentDeliveryNetwork />,
      end: true,
    },
    {
      path: roomPath(accountId, 'auto-message'),
      name: '自动发言',
      icon: <CarbonChat />,
      running: message,
    },
    {
      path: roomPath(accountId, 'auto-popup'),
      name: '自动弹窗',
      icon: <CarbonBlockStorage />,
      running: popup,
    },
  ]
  if (autoReplyPlatforms.includes(platform)) {
    links.push({
      path: roomPath(accountId, 'auto-reply'),
      name: '自动回复',
      icon: <CarbonIbmEventAutomation />,
      running: reply,
    })
  }
  if (platform === 'douyin' || platform === 'buyin') {
    links.push({
      path: roomPath(accountId, 'red-packet'),
      name: '一键发红包',
      icon: <CarbonGift />,
    })
  }
  links.push({
    path: roomPath(accountId, 'settings'),
    name: '直播间设置',
    icon: <CarbonSettings />,
  })

  return <NavigationGroup label="直播间功能" links={links} />
}

export default function Sidebar() {
  const accountId = useAccounts(s => s.currentAccountId)
  return (
    <aside className="w-44 shrink-0 space-y-6 overflow-y-auto border-r bg-background px-3 py-5 [&_svg]:size-5">
      {accountId && <RoomNavigation accountId={accountId} />}
      <NavigationGroup
        label="全局功能"
        links={[
          { path: '/ai-chat', name: 'AI 助手', icon: <CarbonIbmWatsonTextToSpeech /> },
          { path: '/settings', name: '全局设置', icon: <CarbonSettings /> },
        ]}
      />
    </aside>
  )
}
