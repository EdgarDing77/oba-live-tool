import { useLayoutEffect } from 'react'
import { Navigate, Outlet, useLocation, useParams } from 'react-router'
import { useAccounts } from '@/hooks/useAccounts'

export function roomPath(id: string, page = '') {
  const base = `/rooms/${encodeURIComponent(id)}`
  return page ? `${base}/${page}` : base
}

export function RoomRedirect({ page }: { page?: string }) {
  const id = useAccounts(s => s.currentAccountId)
  const savedPage = useAccounts(s => s.roomPages[id])
  if (!id)
    return (
      <div className="space-y-2 py-10">
        <h1 className="text-xl font-semibold">暂无直播间</h1>
        <p className="text-sm text-muted-foreground">
          点击上方「添加直播间」开始使用。已保存的评论归档可在全局设置中查看。
        </p>
      </div>
    )
  return <Navigate replace to={roomPath(id, page ?? savedPage)} />
}

export function RoomWorkspace() {
  const { roomId = '' } = useParams()
  const { pathname } = useLocation()
  const currentId = useAccounts(s => s.currentAccountId)
  const exists = useAccounts(s => s.accounts.some(a => a.id === roomId))
  const pendingRemoval = useAccounts(s => s.pendingRemovals.includes(roomId))
  const openRoomPage = useAccounts(s => s.openRoomPage)
  const page = pathname.slice(roomPath(roomId).length).replace(/^\//, '')

  useLayoutEffect(() => {
    if (exists) openRoomPage(roomId, page)
  }, [exists, roomId, page, openRoomPage])

  if (!exists) return <Navigate replace to="/" />
  // Bind the room before mounting its editors, including on history navigation.
  if (roomId !== currentId) return null
  return (
    <div key={roomId}>
      {pendingRemoval && (
        <p role="status" className="mb-2 rounded border p-3 text-sm">
          此直播间有一项已确认的删除请求。清理失败时，可用顶部「删除直播间」重试。
        </p>
      )}
      <div inert={pendingRemoval}>
        <Outlet />
      </div>
    </div>
  )
}
