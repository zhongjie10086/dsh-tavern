import path from 'node:path'
import { openZipFile } from '../vendor/card-archive/zip-file.js'
import { pngWithTextChunks } from '../vendor/card-archive/card-cover.js'
import { ARCHIVE_BYTES, inspectArchiveFile } from './card-media-archive.js'
import { writeZip } from './zip-writer.js'

export async function exportCardArchive({card,archive,cover,script,style,metadata}) {
  const files = new Map()
  let manifest = {format:'dshcard',formatVersion:1}
  if (archive) {
    const zip = await openZipFile(archive)
    try {
      for (const [name,entry] of zip.entries) {
        if (name === 'card.json' || name.startsWith('assets/x_dsh_text/')) continue
        const bytes = await zip.readBuffer(entry,60*1024*1024)
        if (name === 'dsh.json') manifest = JSON.parse(bytes.toString('utf8'))
        else files.set(name,bytes)
      }
    } finally { await zip.close() }
  }
  const assets=card.data.assets || []
  if (cover && !assets.some(asset=>asset.type==='icon' && asset.name==='main' && asset.uri!=='ccdefault:')) {
    const name='assets/icon/images/dsh-cover.png'
    files.set(name,pngWithTextChunks(cover,[]))
    card.data.assets=[...assets.filter(asset=>asset.type!=='icon' || asset.uri!=='ccdefault:'),{type:'icon',name:'main',ext:'png',uri:'embeded://'+name}]
  }
  manifest.card={...manifest.card,title:card.data.name,author:card.data.creator||'',version:card.data.character_version||''}
  const textAssets={}
  if (script) {
    const name='assets/x_dsh_text/script.txt'
    textAssets.script={path:name,title:path.posix.basename(script.path)}
    files.set(name,script.text)
  } else if (Object.hasOwn(metadata || {},'scriptTarget')) textAssets.script=null
  if (style) {
    const name='assets/x_dsh_text/style-reference.txt'
    textAssets.styleReference={path:name,title:metadata.assets.find(asset=>asset.role==='styleReference').name}
    files.set(name,style)
  } else if (Object.hasOwn(metadata || {},'styleReference')) textAssets.styleReference=metadata.styleReference
  manifest.textAssets=textAssets
  files.set('dsh.json',JSON.stringify(manifest))
  files.set('card.json',JSON.stringify(card))
  const bytes=writeZip([...files].map(([path,content])=>({path,content})),{maxBytes:ARCHIVE_BYTES,oversize:'导出卡包超过约 24 MiB',compress:true})
  if (bytes.length > ARCHIVE_BYTES) throw Error('导出卡包超过约 24 MiB')
  await inspectArchiveFile(bytes,'.dshcard')
  return bytes
}
