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
  return <Navigate replace to={roomPath(id, page ?? savedPage)} />
}

export function RoomWorkspace() {
  const { roomId = '' } = useParams()
  const { pathname } = useLocation()
  const currentId = useAccounts(s => s.currentAccountId)
  const exists = useAccounts(s => s.accounts.some(a => a.id === roomId))
  const openRoomPage = useAccounts(s => s.openRoomPage)
  const page = pathname.slice(roomPath(roomId).length).replace(/^\//, '')

  useLayoutEffect(() => {
    if (exists) openRoomPage(roomId, page)
  }, [exists, roomId, page, openRoomPage])

  if (!exists) return <Navigate replace to={roomPath('default')} />
  // Bind the room before mounting its editors, including on history navigation.
  if (roomId !== currentId) return null
  return <Outlet key={roomId} />
}
