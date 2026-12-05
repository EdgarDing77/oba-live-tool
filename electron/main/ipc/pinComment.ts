import { Result } from '@praha/byethrow'
import { IPC_CHANNELS } from 'shared/ipcChannels'
import { accountManager } from '#/managers/AccountManager'
import { isCurrentCommentSession } from '#/tasks/CommentListenerTask'
import { typedIpcMainHandle } from '#/utils/ipc'

const TASK_TYPE = 'pin-comment'

export function setupPinCommentIpcHandler() {
  typedIpcMainHandle(
    IPC_CHANNELS.tasks.pinComment,
    async (_, { accountId, content, sessionId }) => {
      if (!isCurrentCommentSession(accountId, sessionId)) return
      const accountSession = accountManager.getSession(accountId)
      if (Result.isFailure(accountSession)) {
        return
      }
      accountSession.value.startTask({
        type: TASK_TYPE,
        config: {
          comment: content,
          sessionId,
        },
      })
    },
  )
}
