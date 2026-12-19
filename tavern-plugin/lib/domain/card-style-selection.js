import { randomUUID } from 'node:crypto'

export function selectCardStyle(reference, args) {
  const text = typeof args.excerpt === 'string' ? args.excerpt.trim() : ''
  if (text.length > 6000) throw Error('文风片段最多 6000 字')
  if (!text || !reference || args.hash !== reference.hash || args.page !== reference.page
      || !reference.text.includes(text)) throw Error('文风片段或来源已变化，请重新选择原文')
  return { name: reference.name, hash: reference.hash, page: reference.page, text }
}

export function applyCardStyle(request, selection) {
  if (typeof selection?.text !== 'string' || !selection.text || selection.text.length > 6000) return request
  const content = '【本局文风参考】仅借鉴以下片段的叙事语气与节奏。\n' + selection.text
  const message = { id: randomUUID(), role: 'system', content: [{ type: 'text', text: content }] }
  return { ...request, messages: [message, ...request.messages] }
}
