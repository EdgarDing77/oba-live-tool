import { fileURLToPath } from 'node:url'
import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import type { IpcChannels } from 'shared/electron-api'

class WindowManager {
  private mainWindow?: BrowserWindow

  private rendererUrl?: URL

  setMainWindow(win: BrowserWindow, rendererUrl: string) {
    this.rendererUrl = new URL(rendererUrl)
    this.rendererUrl.hash = ''
    this.mainWindow = win

    // 自动清理引用
    win.on('closed', () => {
      this.mainWindow = undefined
    })
  }

  isRendererUrl(url: string) {
    const expected = this.rendererUrl
    if (!expected) return false
    try {
      const candidate = new URL(url)
      candidate.hash = ''
      // Electron and Node encode the same local path differently (e.g. iCloud's ~).
      if (candidate.protocol === 'file:' && expected.protocol === 'file:') {
        return (
          candidate.host === expected.host &&
          candidate.search === expected.search &&
          fileURLToPath(candidate) === fileURLToPath(expected)
        )
      }
      return candidate.href === expected.href
    } catch {
      return false
    }
  }

  isMainFrame(event: IpcMainEvent | IpcMainInvokeEvent) {
    const contents = this.mainWindow?.webContents
    const frame = event.senderFrame
    return (
      !!contents &&
      event.sender === contents &&
      frame === contents.mainFrame &&
      this.isRendererUrl(frame.url)
    )
  }

  send<Channel extends keyof IpcChannels>(
    channel: Channel,
    ...args: Parameters<IpcChannels[Channel]>
  ): boolean {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(channel, ...args)
      return true
    }
    return false
  }
}

export default new WindowManager()
