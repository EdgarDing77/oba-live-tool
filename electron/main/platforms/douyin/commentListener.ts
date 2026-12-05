import type { Page, Request, Response } from 'playwright'
import type { ICommentListener } from '../IPlatform'
import { SELECTORS, URLS } from './constant'

/** 罗盘场次号可能超出 JS 安全整数范围，读取原始 JSON 中的十进制字符串。 */
async function promotionRoom(response: Response): Promise<string | undefined> {
  const text = await response.text()
  const data = JSON.parse(text.replace(/("room_id"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"'))
  const room = data?.data?.room_id
  return typeof room === 'string' && room !== '0' && room ? room : undefined
}

type IdentityObservation = {
  fresh: () => string | undefined
  pending?: Promise<string | undefined>
  subscribe: (listener: (id: string) => void) => () => void
}
const observations = new WeakMap<Page, IdentityObservation>()

/** Reuse only the live identity seen on this connected control page. No additional platform requests. */
export function observeBroadcast(page: Page): IdentityObservation {
  const existing = observations.get(page)
  if (existing) return existing
  const listeners = new Set<(id: string) => void>()
  let current: string | undefined
  let seenAt = 0
  let latestRequest = 0
  let applied = 0
  let closed = false
  const lookups = new WeakMap<Request, { order: number; resolve: (id?: string) => void }>()
  const observation: IdentityObservation = {
    fresh: () => (Date.now() - seenAt < 3000 ? current : undefined),
    subscribe(listener) {
      listeners.add(listener)
      const fresh = observation.fresh()
      if (fresh) listener(fresh)
      return () => listeners.delete(listener)
    },
  }
  const onRequest = (request: Request) => {
    if (!request.url().includes('promotions_v2?')) return
    const order = ++latestRequest
    // Comments can briefly wait on an identity request already in progress when they were requested.
    observation.pending = new Promise(resolve => {
      const timer = setTimeout(() => resolve(undefined), 1500)
      lookups.set(request, {
        order,
        resolve: id => {
          clearTimeout(timer)
          resolve(id)
        },
      })
    })
  }
  const onResponse = async (response: Response) => {
    const lookup = lookups.get(response.request())
    if (!lookup) return
    const id = await promotionRoom(response).catch(() => undefined)
    if (id && !closed && lookup.order >= applied) {
      applied = lookup.order
      current = id
      seenAt = Date.now()
      for (const listener of listeners) listener(id)
    }
    lookup.resolve(id)
    if (latestRequest === lookup.order) observation.pending = undefined
  }
  page.on('request', onRequest)
  page.on('response', onResponse)
  page.once('close', () => {
    closed = true
    page.off('request', onRequest)
    page.off('response', onResponse)
    listeners.clear()
    observations.delete(page)
  })
  observations.set(page, observation)
  return observation
}

export class ControlListener implements ICommentListener {
  readonly _isCommentListener = true
  private room?: string
  private handleComment: CommentCallback<DouyinLiveMessage> = () => {}
  private stopped = false
  private unsubscribe?: () => void
  private requests = new WeakMap<
    Request,
    { room?: string; pending?: Promise<string | undefined> }
  >()
  private captureRequest = (request: Request) => {
    if (request.url().includes('comment/info?')) {
      this.requests.set(request, { room: this.room, pending: observeBroadcast(this.page).pending })
    }
  }

  constructor(
    private page: Page,
    private onSession?: (id: string) => void,
  ) {}

  startCommentListener(onComment: CommentCallback<DouyinLiveMessage>) {
    this.handleComment = onComment
    this.unsubscribe = observeBroadcast(this.page).subscribe(room => {
      if (room === this.room) return
      this.room = room
      this.onSession?.(room)
    })
    this.page.on('request', this.captureRequest)
    this.page.on('response', this.handleResponse)
  }

  stopCommentListener() {
    this.stopped = true
    this.unsubscribe?.()
    this.page.off('request', this.captureRequest)
    this.page.off('response', this.handleResponse)
  }

  private handleResponse = async (response: Response) => {
    const scope = this.requests.get(response.request())
    if (!scope) return
    const requested = new URL(response.url()).searchParams.get('live_room_id')
    const [body, lookup] = await Promise.all([
      response.json().catch(() => undefined),
      scope.pending,
    ])
    const room = requested || lookup || scope.room
    if (this.stopped || (this.room && room !== this.room)) return
    for (const comment of body?.data?.comment_infos ?? []) {
      this.handleComment(
        {
          msg_id: comment.comment_id,
          nick_name: comment.nick_name,
          content: comment.content,
          msg_type: 'comment',
          time: Date.now(),
        },
        room,
      )
    }
  }

  getCommentListenerPage() {
    return this.page
  }
}

interface CompassMessageResponse {
  data: {
    messages: {
      // 评论
      comment: CommentMessage[] | null
      // 进入直播间
      room_enter?: RoomEnterMessage[]
      // 点赞
      room_like?: RoomLikeMessage[]
      // 加入品牌会员
      subscribe_merchant_brand_vip?: SubscribeMerchantBrandVipMessage[]
      // 关注
      room_follow?: RoomFollowMessage[]
      // 加入粉丝团
      ecom_fansclub_participate?: EcomFansclubParticipateMessage[]
    }
  }
}

interface LiveOrderResponse {
  data: {
    item_num: number
    nick_name: string
    order_id: string
    order_status: number // 已知： 3 -> 已支付          0 -> 已下单
    order_ts: number
    product_id: string
    product_title: string
  }[]
  msg: string
}

export class CompassListener implements ICommentListener {
  readonly _isCommentListener = true

  protected compassPage: Page | undefined
  private handleComment: CommentCallback<DouyinLiveMessage> = () => {}
  private room?: string
  private stopped = false
  private navigation = Promise.resolve()
  private initialRoom?: (id: string) => void
  private cancelWait?: () => void
  private unsubscribe?: () => void
  private requestRooms = new WeakMap<Request, string>()
  constructor(
    private platform: 'buyin' | 'douyin',
    protected page: Page,
    private onSession?: (id: string) => void,
    private onError?: (error: unknown) => void,
  ) {}

  private switchRoom = (id: string) => {
    if (this.stopped || id === this.room) return
    this.room = id
    this.onSession?.(id)
    if (this.initialRoom) {
      this.initialRoom(id)
      this.initialRoom = undefined
    } else if (this.compassPage) {
      this.navigation = this.navigation
        .then(() => this.openRoom(id))
        .catch(error => {
          if (!this.stopped) this.onError?.(error)
        })
    }
  }

  private async openRoom(id: string) {
    if (this.stopped || this.room !== id || !this.compassPage) return
    const base =
      this.platform === 'douyin'
        ? URLS.DOUYIN_COMPASS_SCREEN_WITH_LIVE_ROOM_ID
        : URLS.BUYIN_COMPASS_SCREEN_WITH_LIVE_ROOM_ID
    await this.compassPage.goto(base + encodeURIComponent(id))
    // 罗盘图表只需要评论与订单，释放视频解码资源。
    void this.compassPage
      .locator('video')
      .first()
      .evaluate(
        el => {
          if (!(el instanceof HTMLVideoElement)) return
          el.pause()
          el.removeAttribute('src')
          el.load()
          el.remove()
        },
        undefined,
        { timeout: 3500 },
      )
      .catch(() => {})
  }

  private handleRequest = (request: Request) => {
    if (
      !this.room ||
      (!request.url().includes('message?') && !request.url().includes('live_order_stream?'))
    )
      return
    // Bind to the originating document before asynchronous bodies or a new navigation can change it.
    const referrer = request.headers().referer
    let id =
      referrer && URL.canParse(referrer) ? new URL(referrer).searchParams.get('live_room_id') : null
    if (!id) {
      try {
        id = new URL(request.frame().url()).searchParams.get('live_room_id')
      } catch {
        return
      }
    }
    if (id === this.room) this.requestRooms.set(request, this.room)
  }

  private handleResponse = async (response: Response) => {
    const room = this.requestRooms.get(response.request())
    if (!room || room !== this.room) return
    const url = response.url()
    if (!url.includes('message?') && !url.includes('live_order_stream?')) return
    const data = await response.json().catch(() => undefined)
    if (!data || this.stopped || this.room !== room) return
    if (url.includes('message?') && data.data?.messages) this.handleMessageResponse(data)
    else if (Array.isArray(data.data)) this.handleLiveOrderResponse(data)
  }

  private handleMessageResponse(data: CompassMessageResponse) {
    for (const messages of Object.values(data.data.messages)) {
      if (!messages) continue
      for (const message of messages) {
        const comment = { ...message, time: Date.now() }
        this.handleComment(comment, this.room)
      }
    }
  }

  private handleLiveOrderResponse(data: LiveOrderResponse) {
    const messages: LiveOrderMessage[] = data.data.map(item => {
      let order_status: LiveOrderMessage['order_status'] = '未知状态'
      // TODO: 不确定已下单对应的是多少！
      if (item.order_status <= 1) {
        order_status = '已下单'
      } else if (item.order_status === 3) {
        order_status = '已付款'
      }
      return {
        msg_type: 'live_order',
        msg_id: `${item.order_id}#${item.order_status}`,
        nick_name: item.nick_name,
        order_status,
        order_ts: item.order_ts,
        product_id: item.product_id,
        product_title: item.product_title,
      }
    })
    for (const message of messages) {
      const comment = {
        ...message,
        time: Date.now(),
      }
      this.handleComment(comment, this.room)
    }
  }

  async startCommentListener(onComment: CommentCallback<DouyinLiveMessage>) {
    this.handleComment = onComment
    await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('找不到直播场次，可能已下播')), 10000)
      this.initialRoom = id => {
        clearTimeout(timer)
        resolve(id)
      }
      this.unsubscribe = observeBroadcast(this.page).subscribe(this.switchRoom)
      this.cancelWait = () => {
        clearTimeout(timer)
        reject(new Error('已停止监听'))
      }
    })
    if (this.stopped) return
    const page = await this.page.context().newPage()
    if (this.stopped) {
      await page.close()
      return
    }
    this.compassPage = page
    this.navigation = (async () => {
      await page.goto(
        this.platform === 'douyin'
          ? URLS.DOUYIN_COMPASS_INDEX_PREFIX
          : URLS.BUYIN_COMPASS_INDEX_PREFIX,
      )
      await page.waitForSelector(SELECTORS.COMPASS_LOGGED_IN)
      page.on('request', this.handleRequest)
      page.on('response', this.handleResponse)
      if (this.room) await this.openRoom(this.room)
    })()
    await this.navigation
  }

  stopCommentListener() {
    this.stopped = true
    this.cancelWait?.()
    this.unsubscribe?.()
    this.compassPage?.off('request', this.handleRequest)
    this.compassPage?.off('response', this.handleResponse)
    void this.compassPage?.close().catch(() => {})
  }

  getCommentListenerPage(): Page {
    return this.compassPage ?? this.page
  }
}
