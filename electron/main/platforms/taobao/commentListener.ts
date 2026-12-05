import type { Frame, Page, Request, Response } from 'playwright'

const API_PREFIX = 'https://h5api.m.taobao.com/h5/mtop.taobao.iliad.comment.query.anchorlatest/3.0'

interface TaobaoV3Response {
  api: string
  data: {
    comments: TaobaoComment[]
    delay: string
    /** JSON 字符串 */
    paginationContext: string
  }
  /** ["SUCCESS::调用成功"] */
  ret: string[]
  traceId: string
  v: string
}

interface TaobaoComment {
  commentId: string
  /** 可能是商品信息，需要详细数据 */
  commodities: []
  content: string
  publisherId: string
  /** 显示在评论中的昵称（和淘宝昵称区分） */
  publisherNick: string

  renders: {
    render_anchor: 'true' | 'false'
    /** “已加购”标签 */
    isAddCart: '0' | '1'
    /** “已下单”标签 */
    isOrder: '0' | '1'

    liveId: string
    /** 似乎主播是 '0'，观众从 '1' 开始 */
    fanLevel: string
    /** 观众才会有的 */
    userToken?: string

    tbUserIdEncode: string
    /** 可能可以区分普通评论和下单/加购的评论？ */
    showMod: 'COMMON' | string
    /** 'normal' */
    commentType: string
    /** JSON  字符串，只有回复的时候才会出现，转化为 ReplyJSON */
    reply?: string
    medalIcon: string
  }
  /** 涉及回复的评论ID（0表示未回复） */
  replyToCommentId: string
  /** 涉及回复的用户ID（0表示未回复） */
  replyToUserId: string
  // 这是淘宝昵称（也是获取的 AccountName）
  tbNick: string
  timestamp: string
}

interface ReplyJSON {
  /** 回复的内容 */
  content: string
  /** 主播回复@xxx */
  headerline: string
  /** 引用的内容 */
  quote: string
  /** 回复评论 id，对应 TaobaoComment['commentId']，但这里竟然是 number? */
  replyToCommentId: number
  /** 用户的淘宝昵称 */
  replyToUserNick: string
  /** 'manual_reply' | ... */
  targetType: string
  /** 'simple' */
  type: string
}

interface RequestScope {
  pageVersion: number
  frame: Frame
  frameVersion: number
  broadcastVersion: number
  liveId?: string
}

export class TaobaoCommentListener {
  private requests = new WeakMap<Request, RequestScope>()
  private frames = new WeakMap<Frame, number>()
  private pageVersion = 0
  private broadcastVersion = 0
  private broadcastPage = 0
  private running = false

  constructor(
    private page: Page,
    private handleComment: CommentCallback,
    private broadcastId?: string,
  ) {}

  private onNavigation = (frame: Frame) => {
    if (frame === this.page.mainFrame()) this.pageVersion++
    this.frames.set(frame, (this.frames.get(frame) ?? 0) + 1)
  }

  private captureRequest = (request: Request) => {
    if (!request.url().startsWith(API_PREFIX)) return
    try {
      const frame = request.frame()
      this.requests.set(request, {
        pageVersion: this.pageVersion,
        frame,
        frameVersion: this.frames.get(frame) ?? 0,
        broadcastVersion: this.broadcastVersion,
        liveId: new URL(frame.url()).searchParams.get('liveId') ?? undefined,
      })
    } catch {
      // A response without an originating document needs a per-message platform ID.
    }
  }

  start() {
    this.running = true
    this.page.on('framenavigated', this.onNavigation)
    this.page.on('request', this.captureRequest)
    this.page.on('response', this.handleResponse)
  }

  private handleResponse = async (resp: Response) => {
    if (!resp.url().startsWith(API_PREFIX)) return
    const scope = this.requests.get(resp.request())
    const body = await resp.text().catch(() => '')
    if (!this.running) return
    if (
      scope &&
      (scope.pageVersion !== this.pageVersion ||
        scope.frame.isDetached() ||
        scope.frameVersion !== (this.frames.get(scope.frame) ?? 0))
    )
      return
    const match = body.match(/^[^(]+\((.*)\);?\s*$/s)
    if (!match) return
    const json = JSON.parse(match[1]) as TaobaoV3Response
    for (const comment of json.data?.comments ?? []) {
      const liveId = comment.renders?.liveId || scope?.liveId
      if (liveId) {
        if (
          scope &&
          scope.broadcastVersion !== this.broadcastVersion &&
          liveId !== this.broadcastId
        )
          continue
        if (liveId !== this.broadcastId) this.broadcastVersion++
        this.broadcastId = liveId
        this.broadcastPage = this.pageVersion
      } else if (
        !scope ||
        scope.broadcastVersion !== this.broadcastVersion ||
        (this.broadcastId && this.broadcastPage !== this.pageVersion)
      ) {
        // This request cannot be attributed to the active manual session or confirmed liveId.
        continue
      }
      this.handleComment(
        {
          msg_type: 'taobao_comment',
          msg_id: comment.commentId,
          nick_name: comment.tbNick,
          user_id: comment.publisherId,
          time: Number(comment.timestamp),
          content: comment.content,
        },
        liveId ?? this.broadcastId,
      )
    }
  }

  stop() {
    this.running = false
    this.page.off('framenavigated', this.onNavigation)
    this.page.off('request', this.captureRequest)
    this.page.off('response', this.handleResponse)
  }

  getPage() {
    return this.page
  }
}
