import { MAX_TEXT_BLOCK_CHARS } from './limits.ts'
import type { RawTextItem } from './types.ts'

/**
 * Dựng ĐOẠN VĂN từ các mẩu chữ rời của một trang PDF. Hàm thuần (không đụng PDF.js), tọa độ gốc trên-trái, y tăng xuống.
 *
 * Nguyên tắc giữ thứ tự: dùng THỨ TỰ TRONG TỆP (PDF.js trả theo luồng nội dung, thường đúng thứ tự đọc) và chỉ gộp các mẩu
 * nằm trên cùng một dòng. KHÔNG sắp xếp lại theo tọa độ vì sẽ phá bố cục nhiều cột. Hạn chế đã biết: PDF có thứ tự luồng
 * lộn xộn thì đoạn văn cũng lộn xộn; admin chỉnh trong Preview Editor.
 */

export interface TextParagraph {
  text: string
  /** Mép trên ước lượng của đoạn (để xen kẽ đúng chỗ với ảnh). */
  top: number
}

export interface PageLayout {
  paragraphs: TextParagraph[]
  /** Số ký tự không phải khoảng trắng trong các đoạn giữ lại. */
  chars: number
  /** Số dòng chỉ có "số trang" ở mép trên/dưới trang đã bị bỏ. */
  droppedPageNumbers: number
  /** Số mẩu chữ in chồng (cùng nội dung, cùng vị trí) đã bị bỏ để giọng đọc không đọc hai lần. */
  droppedOverprinted: number
}

interface Line {
  y: number
  fontSize: number
  x0: number
  xEnd: number
  text: string
  endsWithEOL: boolean
}

const PAGE_NUMBER_LINE = /^[-–—\s]*\d{1,3}[-–—\s]*$/
const EDGE_RATIO = 0.07
const TERMINAL = /[.!?…。”"»)]$/u
const LIGATURES: Record<string, string> = {
  '\ufb00': 'ff',
  '\ufb01': 'fi',
  '\ufb02': 'fl',
  '\ufb03': 'ffi',
  '\ufb04': 'ffl',
  '\ufb05': 'st',
  '\ufb06': 'st',
}

/** Chuẩn hóa chữ: NFC (tiếng Việt có dấu tổ hợp), bỏ ký tự điều khiển, gộp khoảng trắng lạ, tách ligature. */
export function cleanText(input: string): string {
  return input
    // eslint-disable-next-line no-control-regex -- cố ý: bỏ ký tự điều khiển lẫn trong chữ trích từ PDF
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[\ufb00-\ufb06]/g, (c) => LIGATURES[c] ?? c)
    .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
    .replace(/[ \t\r\n]+/g, ' ')
    .normalize('NFC')
    .trim()
}

/**
 * Bỏ chữ IN CHỒNG: một số PDF vẽ cùng một chữ hai lần lệch vài phần mười điểm để giả "in đậm" (hoặc đổ bóng), nên PDF.js trả về hai mẩu y hệt
 * và giọng đọc sẽ đọc hai lần. Chỉ coi là in chồng khi CÙNG nội dung VÀ vị trí lệch rất nhỏ so với cỡ chữ (dưới ~12% cỡ chữ, ít nhất 0,75 pt).
 * Hai mẩu giống nhau ở hai vị trí thật sự khác nhau (điệp khúc, hai cột, "no no") được giữ nguyên. Bản đầu tiên được giữ; thứ tự không đổi.
 * Hàm này chỉ tác động tới chữ cho giọng đọc, không đụng tới ảnh trang.
 */
export function dropOverprinted(items: RawTextItem[]): { items: RawTextItem[]; dropped: number } {
  const seen = new Map<string, RawTextItem[]>()
  const kept: RawTextItem[] = []
  let dropped = 0
  for (const item of items) {
    const key = item.str
    if (key.trim() === '' || !Number.isFinite(item.x) || !Number.isFinite(item.y)) {
      kept.push(item)
      continue
    }
    const tolerance = Math.max(0.75, 0.12 * Math.max(item.fontSize || 0, 1))
    const earlier = seen.get(key)
    if (earlier?.some((other) => Math.abs(other.x - item.x) <= tolerance && Math.abs(other.y - item.y) <= tolerance)) {
      dropped++
      continue
    }
    if (earlier) earlier.push(item)
    else seen.set(key, [item])
    kept.push(item)
  }
  return { items: kept, dropped }
}

function buildLines(items: RawTextItem[]): Line[] {
  const lines: Line[] = []
  let cur: Line | null = null
  for (const item of items) {
    if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue
    const fontSize = Math.max(item.fontSize || 0, 1)
    const sameLine =
      cur !== null &&
      !cur.endsWithEOL &&
      Math.abs(item.y - cur.y) <= 0.5 * Math.max(fontSize, cur.fontSize) &&
      item.x >= cur.xEnd - Math.max(fontSize, cur.fontSize) * 2 // lùi mạnh về trái = sang cột/khối khác
    if (cur && sameLine) {
      const gap = item.x - cur.xEnd
      const needsSpace = cur.text !== '' && !/\s$/.test(cur.text) && !/^\s/.test(item.str) && gap > 0.18 * fontSize
      cur.text += (needsSpace ? ' ' : '') + item.str
      cur.xEnd = Math.max(cur.xEnd, item.x + item.width)
      cur.fontSize = Math.max(cur.fontSize, fontSize)
      cur.endsWithEOL = item.hasEOL
    } else {
      cur = { y: item.y, fontSize, x0: item.x, xEnd: item.x + item.width, text: item.str, endsWithEOL: item.hasEOL }
      lines.push(cur)
    }
  }
  for (const line of lines) line.text = cleanText(line.text)
  return lines.filter((line) => line.text !== '')
}

const median = (values: number[]): number => {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/** Nối các dòng của một đoạn: nối thẳng khi dòng trước kết thúc bằng gạch nối giữa từ và dòng sau bắt đầu bằng chữ thường. */
function joinLines(lines: Line[]): string {
  let out = ''
  for (const line of lines) {
    if (out === '') {
      out = line.text
    } else if (/\p{L}-$/u.test(out) && /^\p{Ll}/u.test(line.text)) {
      out = out.slice(0, -1) + line.text
    } else {
      out += ' ' + line.text
    }
  }
  return out
}

/** Chia văn bản quá dài thành các khối ≤ max ký tự, ưu tiên ngắt sau dấu câu, rồi tới khoảng trắng. */
export function splitLongText(text: string, max = MAX_TEXT_BLOCK_CHARS): string[] {
  if (text.length <= max) return [text]
  const parts: string[] = []
  let rest = text
  while (rest.length > max) {
    const window = rest.slice(0, max)
    let cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '), window.lastIndexOf('… ')) + 1
    if (cut < max * 0.5) cut = window.lastIndexOf(' ')
    if (cut < max * 0.3) cut = max // chuỗi không có chỗ ngắt: cắt cứng
    parts.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(rest)
  return parts.filter((part) => part !== '')
}

export function layoutPageText(items: RawTextItem[], page: { width: number; height: number }): PageLayout {
  const { items: distinct, dropped: droppedOverprinted } = dropOverprinted(items)
  let lines = buildLines(distinct)

  // Bỏ "số trang": dòng chỉ gồm 1–3 chữ số nằm ở mép trên/dưới trang. Được báo lại trong báo cáo, không bỏ âm thầm.
  let droppedPageNumbers = 0
  lines = lines.filter((line) => {
    const atEdge = line.y < page.height * EDGE_RATIO || line.y > page.height * (1 - EDGE_RATIO)
    if (atEdge && PAGE_NUMBER_LINE.test(line.text)) {
      droppedPageNumbers++
      return false
    }
    return true
  })

  if (lines.length === 0) return { paragraphs: [], chars: 0, droppedPageNumbers, droppedOverprinted }

  const typicalFont = median(lines.map((line) => line.fontSize))
  const gaps = lines.slice(1).flatMap((line, i) => {
    const dy = line.y - lines[i].y
    return dy > 0 && dy < typicalFont * 3 ? [dy] : []
  })
  const typicalGap = median(gaps) || typicalFont * 1.3
  const maxWidth = Math.max(...lines.map((line) => line.xEnd - line.x0), 1)

  const groups: Line[][] = [[lines[0]]]
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1]
    const line = lines[i]
    const dy = line.y - prev.y
    const bigGap = dy > typicalGap * 1.6
    const jumpedUp = dy < -0.5 * typicalFont // sang cột/khối khác
    const prevShortSentence = prev.xEnd - prev.x0 < maxWidth * 0.6 && TERMINAL.test(prev.text)
    const indented = line.x0 - prev.x0 > Math.max(line.fontSize, 1) && TERMINAL.test(prev.text)
    if (bigGap || jumpedUp || prevShortSentence || indented) groups.push([line])
    else groups[groups.length - 1].push(line)
  }

  const paragraphs: TextParagraph[] = groups.flatMap((group) => {
    const top = group[0].y - group[0].fontSize * 0.8
    return splitLongText(cleanText(joinLines(group))).map((text) => ({ text, top }))
  })
  const chars = paragraphs.reduce((sum, p) => sum + p.text.replace(/\s/g, '').length, 0)
  return { paragraphs, chars, droppedPageNumbers, droppedOverprinted }
}
