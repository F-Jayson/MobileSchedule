import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const __dirname = dirname(fileURLToPath(import.meta.url))
const resourcesDir = resolve(__dirname, '../resources')

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

/** 绘制高清晰度师大课程表蓝色圆角日历图标 PNG (RGBA) */
function renderCalendarPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  const cornerRadius = size * 0.22
  const pad = size * 0.06
  const innerMin = pad
  const innerMax = size - pad

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1)
    raw[rowStart] = 0 // filter none
    for (let x = 0; x < size; x += 1) {
      const idx = rowStart + 1 + x * 4
      const cx = x + 0.5
      const cy = y + 0.5

      // 圆角矩形有符号距离
      const dx = Math.max(innerMin + cornerRadius - cx, 0, cx - (innerMax - cornerRadius))
      const dy = Math.max(innerMin + cornerRadius - cy, 0, cy - (innerMax - cornerRadius))
      const dist = Math.hypot(dx, dy) - cornerRadius
      const alpha = Math.max(0, Math.min(1, 0.5 - dist))

      if (alpha <= 0) {
        raw[idx] = 0
        raw[idx + 1] = 0
        raw[idx + 2] = 0
        raw[idx + 3] = 0
        continue
      }

      // 晴空蓝渐变背景
      const t = (x + y) / (2 * size)
      let r = Math.round(37 + (29 - 37) * t)
      let g = Math.round(99 + (78 - 99) * t)
      let b = Math.round(235 + (216 - 235) * t)

      const nx = x / size
      const ny = y / size

      // 顶部装订环 + 顶栏高光条
      const inHeader = nx >= 0.2 && nx <= 0.8 && ny >= 0.23 && ny <= 0.34
      const inLeftRing = nx >= 0.3 && nx <= 0.37 && ny >= 0.16 && ny <= 0.28
      const inRightRing = nx >= 0.63 && nx <= 0.7 && ny >= 0.16 && ny <= 0.28

      // 白色课程表主体卡片
      const inCard = nx >= 0.2 && nx <= 0.8 && ny >= 0.37 && ny <= 0.8
      // 3x2 课程块格子（蓝色高亮色块）
      const col = Math.floor((nx - 0.25) / 0.175)
      const row = Math.floor((ny - 0.43) / 0.165)
      const colFrac = (nx - 0.25) / 0.175 - col
      const rowFrac = (ny - 0.43) / 0.165 - row
      const inCell =
        col >= 0 &&
        col <= 2 &&
        row >= 0 &&
        row <= 1 &&
        colFrac >= 0.12 &&
        colFrac <= 0.86 &&
        rowFrac >= 0.16 &&
        rowFrac <= 0.82

      if (inHeader || inLeftRing || inRightRing) {
        r = 255
        g = 255
        b = 255
      } else if (inCard) {
        if (inCell) {
          if (col === 1 && row === 0) {
            // 师大绛红强调课程块
            r = 225
            g = 29
            b = 72
          } else if (col === 2 && row === 1) {
            // 翠绿课程块
            r = 16
            g = 185
            b = 129
          } else {
            r = 59
            g = 130
            b = 246
          }
        } else {
          r = 248
          g = 250
          b = 252
        }
      }

      raw[idx] = r
      raw[idx + 1] = g
      raw[idx + 2] = b
      raw[idx + 3] = Math.round(alpha * 255)
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/** 将多尺寸 PNG 打包为标准 Windows ICO（Vista+ PNG-in-ICO 规范） */
function buildIcoFromPngs(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type 1 = ICO
  header.writeUInt16LE(entries.length, 4)

  const dirEntries = []
  let offset = 6 + entries.length * 16

  for (const { size, png } of entries) {
    const entry = Buffer.alloc(16)
    entry[0] = size >= 256 ? 0 : size
    entry[1] = size >= 256 ? 0 : size
    entry[2] = 0 // color palette
    entry[3] = 0 // reserved
    entry.writeUInt16LE(1, 4) // color planes
    entry.writeUInt16LE(32, 6) // bits per pixel
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    dirEntries.push(entry)
    offset += png.length
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)])
}

mkdirSync(resourcesDir, { recursive: true })
const sizes = [16, 32, 48, 64, 128, 256]
const pngEntries = sizes.map((size) => ({ size, png: renderCalendarPng(size) }))
const ico = buildIcoFromPngs(pngEntries)
const png256 = pngEntries.find((e) => e.size === 256).png

writeFileSync(resolve(resourcesDir, 'icon.ico'), ico)
writeFileSync(resolve(resourcesDir, 'icon.png'), png256)
console.log(
  `Generated resources/icon.ico (${ico.length} bytes) and resources/icon.png (${png256.length} bytes)`,
)
