/** 按累计次数定位商品，大循环和单次弹窗使用相同数量的商品记录。 */
export function buildPopupSequence(config: AutoPopupConfig) {
  const defaultInterval = config.scheduler.interval
  const items: NonNullable<AutoPopupConfig['goodsItems']> = config.goodsItems?.length
    ? config.goodsItems
    : config.goodsIds.map(id => ({ id }))
  let length = 0
  const groups = items.map(item => {
    const count = Math.max(1, Math.min(Math.ceil(item.repeatCount || 1), 10000))
    length += count
    const interval = item.itemInterval?.every(value => value > 0)
      ? item.itemInterval
      : defaultInterval
    return { end: length, id: item.id, interval }
  })
  return {
    length,
    at(index: number) {
      let low = 0
      let high = groups.length - 1
      while (low < high) {
        const mid = Math.floor((low + high) / 2)
        if (index < groups[mid].end) high = mid
        else low = mid + 1
      }
      return groups[low]
    },
  }
}
