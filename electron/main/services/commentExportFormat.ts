/**
 * 实时数据导出的纯逻辑部分。
 *
 * 单独拆出来是为了不依赖 Electron 环境，方便用脚本直接跑通校验。
 */

/** CSV 的固定列顺序，其余字段会按字母序追加在后面 */
export const CSV_CORE_COLUMNS = [
  'time',
  'time_text',
  'platform',
  'account_id',
  'session_id',
  'broadcast_id',
  'account_name',
  'source',
  'msg_type',
  'nick_name',
  'content',
  'msg_id',
  'user_id',
  'product_title',
  'product_id',
  'order_status',
  'order_ts',
] as const

/** 把毫秒时间戳转成本地可读时间 */
export function formatTimeText(time: number): string {
  const date = new Date(time)
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ` +
    `${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}.${String(date.getMilliseconds()).padStart(3, '0')}`
  )
}

/** CSV 单元格转义 */
export function csvCell(value: unknown): string {
  if (value === undefined || value === null) return ''
  let text: string
  if (typeof value === 'object') {
    text = JSON.stringify(value)
  } else {
    text = String(value)
  }
  // 观众输入可能在电子表格中被当作公式。保留原始 NDJSON，只保护 CSV 文本单元格。
  if (
    typeof value === 'string' &&
    (text.charCodeAt(0) < 32 ||
      text.trimStart().charCodeAt(0) < 32 ||
      /^[=+@-]/.test(text.trimStart()))
  ) {
    text = `'${text}`
  }
  // 含分隔符/引号/换行时需要整体包在引号里，内部引号翻倍
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

/**
 * 把落盘记录转换成 CSV 文本。
 * @param records 记录数组，内部会被按 time 升序排序
 */
export function buildCsv(records: Record<string, unknown>[]): string {
  const sorted = [...records].sort((a, b) => Number(a.time ?? 0) - Number(b.time ?? 0))

  // 收集固定列之外的所有字段
  const extraColumns = new Set<string>()
  for (const record of sorted) {
    for (const key of Object.keys(record)) {
      if (!(CSV_CORE_COLUMNS as readonly string[]).includes(key)) {
        extraColumns.add(key)
      }
    }
  }
  const columns = [...CSV_CORE_COLUMNS, ...[...extraColumns].sort()]

  const lines: string[] = []
  lines.push(columns.map(csvCell).join(','))
  for (const record of sorted) {
    const row = columns.map(column => {
      if (column === 'time_text') {
        return csvCell(formatTimeText(Number(record.time ?? 0)))
      }
      if (column === 'account_name') {
        return csvCell(record.account_name ?? '')
      }
      return csvCell(record[column])
    })
    lines.push(row.join(','))
  }

  return lines.join('\r\n')
}
