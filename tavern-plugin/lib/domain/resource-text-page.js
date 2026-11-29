// Read three preceding bytes and one lookahead byte to align both boundaries.
export async function resourceTextPage(readWindow, page = 0, expectedRevision) {
  const size = 12000
  if (!Number.isSafeInteger(page) || page < 0 || page > Math.floor(Number.MAX_SAFE_INTEGER / size)) throw Error('剧本页码无效')
  const prefix = page === 0 ? 0 : 3
  const result = await readWindow(page * size - prefix,size + prefix + 1)
  if (!result) throw Error('剧本不存在')
  const { bytes, total, revision } = result
  if (expectedRevision && expectedRevision !== revision) throw Error('剧本已修改，请返回剧本库重新打开')
  const pages = Math.max(1, Math.ceil(total / size))
  if (page >= pages) throw Error('剧本页码无效')
  function boundary(at) {
    if (at >= bytes.length) return bytes.length
    while (at > 0 && (bytes[at] & 0xc0) === 0x80) at--
    return at
  }
  return { page, pages, revision, text:bytes.subarray(boundary(prefix), boundary(prefix+size)).toString('utf8') }
}
