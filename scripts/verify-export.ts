/**
 * 实时数据导出逻辑的自检脚本。
 *
 * 覆盖 NDJSON 落盘 -> 重新解析 -> 生成 CSV -> 解析回结构 的完整链路，
 * 重点验证中文、逗号、引号、换行、对象字段等边界情况不会破坏数据。
 *
 * 运行: pnpm tsx scripts/verify-export.ts
 */
import { buildCsv, csvCell, formatTimeText } from '../electron/main/services/commentExportFormat'

let failed = 0

function assert(name: string, condition: boolean, detail?: string) {
  if (condition) {
    console.log(`  ✅ ${name}`)
  } else {
    failed += 1
    console.error(`  ❌ ${name}${detail ? `\n     ${detail}` : ''}`)
  }
}

/** 极简 RFC4180 CSV 解析器，用于把生成的 CSV 还原成结构 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i += 2
          continue
        }
        inQuotes = false
        i += 1
        continue
      }
      cell += ch
      i += 1
      continue
    }
    if (ch === '"') {
      inQuotes = true
      i += 1
      continue
    }
    if (ch === ',') {
      row.push(cell)
      cell = ''
      i += 1
      continue
    }
    if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      i += 2
      continue
    }
    cell += ch
    i += 1
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

console.log('\n【1】单元格转义')
assert('普通文本原样输出', csvCell('你好') === '你好')
assert('含逗号时加引号', csvCell('a,b') === '"a,b"')
assert('含引号时翻倍', csvCell('他说"你好"') === '"他说""你好"""')
assert('含换行时加引号', csvCell('第一行\n第二行') === '"第一行\n第二行"')
assert('对象转 JSON 字符串', csvCell({ a: 1 }) === '"{""a"":1}"')
assert('null/undefined 输出空', csvCell(null) === '' && csvCell(undefined) === '')

console.log('\n【2】时间格式化')
const ts = new Date(2026, 11, 1, 15, 30, 45, 123).getTime()
assert('本地时间格式正确', formatTimeText(ts) === '2026-12-01 15:30:45.123', formatTimeText(ts))

console.log('\n【3】端到端：NDJSON -> CSV -> 解析回结构')
const samples: Record<string, unknown>[] = [
  {
    platform: '抖音小店',
    account_id: 'default',
    account_name: '默认账号',
    source: 'compass',
    time: 1796110361548,
    msg_type: 'comment',
    msg_id: '7714235254492553011',
    nick_name: '雄啊！',
    content: '这个价格太香了吧, 买它',
  },
  {
    platform: '抖音小店',
    account_id: 'default',
    account_name: '默认账号',
    source: 'compass',
    time: 1796110371591,
    msg_type: 'comment',
    msg_id: '7714235301728718080',
    nick_name: '✨寿光李斌特肥人✨',
    content: '他说"这个好"\n然后又问了一句',
  },
  {
    platform: '抖音小店',
    account_id: 'default',
    account_name: '默认账号',
    source: 'compass',
    time: 1796110379592,
    msg_type: 'live_order',
    msg_id: 'order#3',
    nick_name: '猪猪的咸菜',
    product_id: '123456',
    product_title: '【限量】手工现做蛋黄酥',
    order_status: '已付款',
    order_ts: 1796110379000,
  },
  {
    platform: '抖音小店',
    account_id: 'default',
    account_name: '默认账号',
    source: 'compass',
    time: 1796110380000,
    msg_type: 'room_enter',
    msg_id: '7714235335421454863',
    nick_name: '路人甲',
    club_level: 0,
    comment_tag_2_cnt: {},
  },
]

// 模拟落盘：每行一个 JSON
const ndjson = samples.map(r => JSON.stringify(r)).join('\n')
// 模拟重新读取
const records = ndjson
  .split('\n')
  .filter(l => l.trim())
  .map(l => JSON.parse(l) as Record<string, unknown>)

assert('NDJSON 往返后记录数一致', records.length === samples.length)

const csv = buildCsv(records)
const rows = parseCsv(csv)
const header = rows[0]
const idx = (name: string) => header.indexOf(name)

assert('表头包含核心字段', idx('time') >= 0 && idx('msg_type') >= 0 && idx('content') >= 0)
assert('表头包含额外字段', idx('club_level') >= 0 && idx('comment_tag_2_cnt') >= 0)
assert('数据行数正确', rows.length === samples.length + 1, `实际 ${rows.length - 1} 行`)

const dataRows = rows.slice(1)
// 按 msg_id 精确定位，避免同类型的行互相干扰
const findById = (id: string) => dataRows.find(r => r[idx('msg_id')] === id)
const findRow = (type: string) => dataRows.find(r => r[idx('msg_type')] === type)

const commaRow = findById('7714235254492553011')
assert(
  '逗号被正确转义',
  commaRow?.[idx('content')] === '这个价格太香了吧, 买它',
  commaRow?.[idx('content')],
)

const quoteRow = findById('7714235301728718080')
assert(
  '引号与换行被正确转义',
  quoteRow?.[idx('content')] === '他说"这个好"\n然后又问了一句',
  JSON.stringify(quoteRow?.[idx('content')]),
)
assert('中文昵称完整', quoteRow?.[idx('nick_name')] === '✨寿光李斌特肥人✨')
assert('emoji 昵称完整', commaRow?.[idx('nick_name')] === '雄啊！')

const orderRow = findRow('live_order')
assert('订单商品标题完整', orderRow?.[idx('product_title')] === '【限量】手工现做蛋黄酥')
assert('订单状态完整', orderRow?.[idx('order_status')] === '已付款')

const enterRow = findRow('room_enter')
assert('对象字段被 JSON 序列化', enterRow?.[idx('comment_tag_2_cnt')] === '{}')

assert(
  '按时间升序排列',
  Number(dataRows[0]?.[idx('time')]) < Number(dataRows[dataRows.length - 1]?.[idx('time')]),
)

console.log('\n【4】CSV 内容预览（前 3 行）')
for (const line of csv.split('\r\n').slice(0, 3)) {
  console.log(`  ${line}`)
}

console.log(failed === 0 ? '\n✅ 全部校验通过\n' : `\n❌ 有 ${failed} 项校验未通过\n`)
process.exit(failed === 0 ? 0 : 1)
