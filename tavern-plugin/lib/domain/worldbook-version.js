import { createHash } from 'node:crypto'
import { readonlyDraftField } from './json-draft.js'

/** Resource version, independent of later game-local worldbook edits. */
export function worldbookContentDigest(record) {
  const read = key => record == null ? undefined : readonlyDraftField(record,key)
  if(read('mergedRecords'))return createHash('sha256').update(JSON.stringify(read('mergedRecords').map(worldbookContentDigest))).digest('hex')
  const source = read('source') ?? null
  const document = read('baseDocument') ?? read('document') ?? record?.view?.raw ?? null
  return createHash('sha256').update(JSON.stringify({ source, document })).digest('hex')
}
