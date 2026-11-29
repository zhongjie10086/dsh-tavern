import {crc32} from 'node:zlib'
import {imageKind} from './pack-v2/media.js'
const isPng = bytes => imageKind(bytes) === 'png'
const PNG_TEXT_TYPES = ['tEXt', 'zTXt', 'iTXt']

/** A `tEXt` chunk holding `text` base64-encoded under `keyword`, the way card PNGs store cards. */
export function pngCardTextChunk(keyword, text) {
  const body = Buffer.concat([Buffer.from('tEXt'), Buffer.from(keyword + '\u0000', 'latin1'), Buffer.from(Buffer.from(text, 'utf8').toString('base64'), 'latin1')])
  const chunk = Buffer.alloc(body.length + 8)
  chunk.writeUInt32BE(body.length - 4, 0); body.copy(chunk, 4); chunk.writeUInt32BE(crc32(body), body.length + 4)
  return chunk
}

/** The raw text chunks (tEXt/zTXt/iTXt, length and CRC included) of a PNG, in order. */
export function pngRawTextChunks(png) {
  const found = []
  if (!isPng(png)) return found
  let offset = 8
  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset), type = png.toString('ascii', offset + 4, offset + 8), end = offset + 12 + length
    if (end > png.length || type === 'IEND') break
    if (PNG_TEXT_TYPES.includes(type)) found.push(png.subarray(offset, end))
    offset = end
  }
  return found
}

/** `png`'s pixels with its own text chunks dropped and `chunks` (raw chunk buffers) put before IEND. */
export function pngWithTextChunks(png, chunks) {
  if (!isPng(png)) throw new Error('卡面不是有效的 PNG')
  const parts = [png.subarray(0, 8)]
  let offset = 8
  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset), type = png.toString('ascii', offset + 4, offset + 8), end = offset + 12 + length
    if (end > png.length) throw new Error('卡面 PNG 损坏')
    if (type === 'IEND') return Buffer.concat([...parts, ...chunks, png.subarray(offset, end)])
    if (!PNG_TEXT_TYPES.includes(type)) parts.push(png.subarray(offset, end))
    offset = end
  }
  throw new Error('卡面 PNG 缺少结束块')
}

/** A PNG cover carrying the card as a `ccv3` text chunk, its other text chunks dropped. */
export function pngWithCard(png, cardText) {
  return pngWithTextChunks(png, [pngCardTextChunk('ccv3', cardText)])
}
