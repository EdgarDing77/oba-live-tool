import { globalShortcut } from 'electron'

const registrations = new Map<string, Set<string>>()

export function unregisterRoomShortcuts(accountId: string) {
  for (const key of registrations.get(accountId) ?? []) globalShortcut.unregister(key)
  registrations.delete(accountId)
}

export function registerRoomShortcuts(
  accountId: string,
  shortcuts: { accelerator: string; goodsIds: number[] }[],
  onShortcut: (goodsIds: number[]) => void,
) {
  unregisterRoomShortcuts(accountId)
  const keys = new Set<string>()
  const unavailable: string[] = []
  for (const { accelerator, goodsIds } of shortcuts) {
    try {
      if (
        !globalShortcut.isRegistered(accelerator) &&
        globalShortcut.register(accelerator, () => onShortcut(goodsIds))
      ) {
        keys.add(accelerator)
        continue
      }
    } catch {
      // Electron rejects combinations that are invalid on the current OS.
    }
    unavailable.push(accelerator)
  }
  if (keys.size) registrations.set(accountId, keys)
  return unavailable
}
