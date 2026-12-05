import { type IpcMainEvent, type IpcMainInvokeEvent, ipcMain } from 'electron'
import type { IpcChannels } from 'shared/electron-api'
import windowManager from '#/windowManager'

export function typedIpcMainHandle<Channel extends keyof IpcChannels>(
  channel: Channel,
  listener: (
    event: IpcMainInvokeEvent,
    ...args: Parameters<IpcChannels[Channel]>
  ) => ReturnType<IpcChannels[Channel]> | Promise<ReturnType<IpcChannels[Channel]>>,
): void {
  ipcMain.handle(channel, (event, ...args: Parameters<IpcChannels[Channel]>) => {
    if (!windowManager.isMainFrame(event)) throw new Error('仅允许主工作台调用此操作')
    return listener(event, ...args)
  })
}

export function typedIpcMainOn<Channel extends keyof IpcChannels>(
  channel: Channel,
  listener: (event: IpcMainEvent, ...args: Parameters<IpcChannels[Channel]>) => void,
): void {
  ipcMain.on(channel, (event, ...args: Parameters<IpcChannels[Channel]>) => {
    if (windowManager.isMainFrame(event)) listener(event, ...args)
  })
}
