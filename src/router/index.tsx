import { lazy } from 'react'
import { createHashRouter } from 'react-router'
import App from '@/App'
import AutoMessage from '@/pages/AutoMessage'
import AutoPopUp from '@/pages/AutoPopUp'
import AutoReply from '@/pages/AutoReply'
import LiveControl from '@/pages/LiveControl'
import RedPacket from '@/pages/RedPacket'
import { RoomRedirect, RoomWorkspace } from './RoomWorkspace'

const AIChat = lazy(() => import('@/pages/AIChat'))
const AutoReplySettings = lazy(() => import('@/pages/AutoReply/AutoReplySettings'))
const Settings = lazy(() => import('@/pages/SettingsPage'))
const RoomSettings = lazy(() =>
  import('@/pages/SettingsPage').then(m => ({ default: m.RoomSettings })),
)

export const router = createHashRouter([
  {
    path: '/',
    element: <App />,
    children: [
      { index: true, element: <RoomRedirect /> },
      { path: 'settings', element: <Settings /> },
      { path: 'ai-chat', element: <AIChat /> },
      {
        path: 'rooms/:roomId',
        element: <RoomWorkspace />,
        children: [
          { index: true, element: <LiveControl /> },
          { path: 'auto-message', element: <AutoMessage /> },
          { path: 'auto-popup', element: <AutoPopUp /> },
          { path: 'auto-reply', element: <AutoReply /> },
          { path: 'auto-reply/settings', element: <AutoReplySettings /> },
          { path: 'red-packet', element: <RedPacket /> },
          { path: 'settings', element: <RoomSettings /> },
        ],
      },
      ...['auto-message', 'auto-popup', 'auto-reply', 'auto-reply/settings', 'red-packet'].map(
        page => ({ path: page, element: <RoomRedirect page={page} /> }),
      ),
    ],
  },
])
