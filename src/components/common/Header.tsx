import { Package } from 'lucide-react'
import { RoomTabs } from './RoomTabs'

export function Header() {
  return (
    <header className="shrink-0 bg-background">
      <div className="flex h-12 items-center gap-3 border-b px-6">
        <Package className="size-5 text-primary" />
        <h1 className="text-lg font-semibold tracking-tight">直播工作台</h1>
      </div>
      <RoomTabs />
    </header>
  )
}
