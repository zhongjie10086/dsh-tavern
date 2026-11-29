import { createHash } from 'node:crypto'
import { openZipFile } from '../vendor/card-archive/zip-file.js'
import { verifyContentHash, verifyPackFiles } from '../vendor/card-archive/asset-packs/hash.js'
import { validateUuid } from '../vendor/card-archive/asset-packs/common.js'
import { safeResourceName } from './file-resources.js'
import { inspectCardMedia } from './card-archive-media.js'
import { inspectCardArchiveStage } from './card-archive-stage.js'

export const ARCHIVE_BYTES = (32 * 1024 * 1024 - 4096) * 3 / 4
const MEDIA_BYTES = ARCHIVE_BYTES
const mimeTypes = { png:'image/png', jpeg:'image/jpeg', webp:'image/webp', mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', flac:'audio/flac', m4a:'audio/mp4' }
const imageKinds = ['backgrounds','cg','props','items']
const audioKinds = ['music','sfx','ambience']
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
function requireValue(condition, message) { if (!condition) throw Error(message) }
function keys(value, allowed, label) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), label + ' 格式无效')
  for (const key of Object.keys(value)) requireValue(allowed.includes(key), label + ' 含尚不支持的字段 ' + key)
}
const metadataKeys = ['description','category','aliases','author','license','credits','extensions']
function empty(value) { return value === undefined || (value !== null && typeof value === 'object' && !Object.keys(value).length) }

const textRoles = {
  script: {entry:'assets/x_dsh_text/script.txt', label:'剧本'},
  styleReference: {entry:'assets/x_dsh_text/style-reference.txt', label:'文风参考'}
}

async function readTextAssets(value, bytes, assets, notices) {
  if (value === undefined) return {}
  keys(value,Object.keys(textRoles),'文本素材')
  const result={}
  for (const [role,{entry,label}] of Object.entries(textRoles)) {
    if (!Object.hasOwn(value,role)) continue
    const ref=value[role]
    if (ref===null || (role==='styleReference' && ref===false)) {
      result[role]=ref
      notices.push(role==='script' ? '此包要求解除本卡剧本绑定。' :
        ref===false ? '作者关闭了本卡文风参考。此宿主保存该声明。' : '作者清除了本卡文风参考绑定，要求使用默认设置。此宿主保存该声明。')
      continue
    }
    keys(ref,['path','title'],label)
    requireValue(typeof ref.title==='string' && ref.title && safeResourceName(ref.title)===ref.title && ref.path===entry,label+'的文本素材声明无效')
    const data=await bytes(entry,60*1024*1024)
    let text
    try { text=new TextDecoder('utf-8',{fatal:true}).decode(data) }
    catch { throw Error(label+'必须使用 UTF-8 文本') }
    requireValue(text.trim(),label+'正文为空')
    result[role]=role==='script' ? {title:ref.title,text} : {data}
    assets.push({id:String(assets.length),name:ref.title,type:'text',role,mime:'text/plain',entry,hash:digest(data)})
    notices.push(role==='script' ? '剧本「'+ref.title+'」将绑定到本卡，可在游玩时读取。' :
      '文风参考「'+ref.title+'」已随原包保留，可在卡片素材中阅读。在本局设置中可选择片段用于正文，默认关闭。')
  }
  return result
}

// Keep the original ZIP as the card's material source. Only indexed, decoded local media
// is exposed by the host. No author path is ever used as a filesystem destination.
export async function inspectArchiveFile(file, extension) {
  const zip = await openZipFile(file, {label:'人物卡素材包'})
  try {
    const files = zip.entries
    requireValue([...files.values()].reduce((n,e)=>n+e.size,0) <= 60*1024*1024, '素材包条目或解压容量超过限制')
    const used = new Set(), assets = [], packIds = [], notices=[], checkedMedia=new Map()
    async function bytes(name, limit) {
      requireValue(files.has(name), '素材包缺少 ' + name)
      used.add(name)
      return zip.readBuffer(files.get(name), limit)
    }
    async function json(name) {
      return JSON.parse((await bytes(name, 8*1024*1024)).toString('utf8'))
    }
    async function material(name, entry, declared, data, requiredType, {loose=false,enabled=true,attribution='',pointer,cover}={}) {
      requireValue(typeof name === 'string' && name.length > 0, '素材缺少名称')
      data ||= await bytes(entry, MEDIA_BYTES)
      const hash=digest(data), key=hash+'|'+declared+'|'+loose
      if (!checkedMedia.has(key)) checkedMedia.set(key, await inspectCardMedia(data,declared,loose))
      const {type,mime}=checkedMedia.get(key)
      requireValue(!requiredType || type === requiredType, '资源种类与媒体不符：' + name)
      if (enabled) assets.push({id:String(assets.length),name,type,mime,entry,hash,attribution,...(pointer?{pointer}:{}),...(cover?{cover:true}:{})})
    }
    const card = await json('card.json')
    requireValue(card.spec === 'chara_card_v3' && card.data && typeof card.data.name === 'string' && card.data.name.trim(), '需要有效的 CCv3 人物卡')
    const declaredBindings=card.data.extensions?.dsh_tavern?.assetBindings?.boundPackIds
    requireValue(declaredBindings===undefined || Array.isArray(declaredBindings), '人物卡素材绑定无效')
    let textAssets={}
    const dsh = files.has('dsh.json')
    requireValue(dsh === (extension === '.dshcard'), '文件扩展名与归档格式不符')
    if (dsh) {
      const manifest = await json('dsh.json')
      keys(manifest,['format','formatVersion','card','packs','plugins','dependencies','defaults','textAssets','stage'],'DSH 人物卡')
      requireValue(manifest.format === 'dshcard' && manifest.formatVersion === 1,'不支持的 DSH 人物卡版本')
      requireValue(empty(manifest.plugins) && empty(manifest.dependencies),'此包需要插件或外部素材，无法作为独立素材包导入')
      textAssets=await readTextAssets(manifest.textAssets,bytes,assets,notices)
      if (manifest.defaults !== undefined) {
        keys(manifest.defaults,['stage'],'卡包默认设置')
        requireValue(manifest.defaults.stage===undefined || typeof manifest.defaults.stage==='boolean','舞台展示声明无效')
        if (manifest.defaults.stage && !manifest.stage) notices.push('作者启用了舞台展示。此宿主通过卡详情查看图片和播放音频。')
      }
      if (manifest.card) {
        for (const [field,cardField] of [['title','name'],['author','creator'],['version','character_version']])
          if (manifest.card[field] && card.data[cardField]) requireValue(manifest.card[field]===card.data[cardField],'人物卡清单与正文的身份信息不符')
      }
      const stageMedia = new Map()
      for (const binding of manifest.packs || []) {
        keys(binding,['id','path','format','title','contentHash','credits'],'素材绑定')
        validateUuid(binding.id)
        requireValue(!packIds.includes(binding.id) && /^assets\/[^/]+\/$/.test(binding.path), '重复或不支持的素材包绑定')
        const pack = await json(binding.path+'manifest.json')
        keys(pack,['format','schemaVersion','id','name','contentHash','assets','figures','sprites','bundles','blobs','files','genStyle','stageSkin',...metadataKeys],'素材包')
        requireValue(pack.format === 'dsh-asset-pack' && pack.schemaVersion === 1 && pack.id === binding.id &&
          (!binding.format || binding.format === pack.format) && (!binding.contentHash || binding.contentHash === pack.contentHash), '素材包身份或版本与卡声明不符')
        requireValue(Array.isArray(pack.assets) && empty(pack.bundles) && empty(pack.sprites) && empty(pack.figures),'此素材包包含舞台、组件或人物装置')
        await verifyContentHash(pack)
        const actual = new Map()
        for (const [hash, descriptor] of Object.entries(pack.blobs || {})) {
          requireValue(/^[a-f0-9]{64}$/.test(hash) && mimeTypes[descriptor.ext] === descriptor.mime, '素材描述无效')
          const local = 'media/'+hash+'.'+descriptor.ext, data = await bytes(binding.path+local, MEDIA_BYTES)
          requireValue(data.length === descriptor.size && digest(data) === hash,'素材完整性校验失败')
          actual.set(local,data)
        }
        const creditPaths=new Set([...(pack.credits || []),...pack.assets.flatMap(asset=>asset.credits || [])])
        for (const credit of binding.credits || []) {
          requireValue(typeof credit==='string' && credit.startsWith(binding.path),'署名文件路径与绑定不符')
          creditPaths.add(credit.slice(binding.path.length))
        }
        for (const rel of creditPaths) {
          requireValue(typeof rel==='string' && /^credits\/.+\.(?:txt|md|markdown|json|csv)$/i.test(rel), '目前仅支持文本格式的署名文件')
          actual.set(rel,await bytes(binding.path+rel,8*1024*1024))
        }
        await verifyPackFiles(pack,actual)
        const referenced = new Set(), ids = new Set()
        for (const asset of pack.assets) {
          requireValue(imageKinds.includes(asset.kind) || audioKinds.includes(asset.kind),'不支持的包内资源：'+asset.kind)
          requireValue(typeof asset.id === 'string' && !ids.has(asset.kind+'/'+asset.id) && typeof asset.enabled === 'boolean', '包内资源标识重复或无效')
          ids.add(asset.kind+'/'+asset.id)
          keys(asset,['kind','id','name','enabled','recall','directorNote','remark','skin','inventoryId','media','pendingMedia','variants',
            'tags','stageTheme','focusHints','caption','categoryDefault','usage','volume','loopStart','loopEnd','loudness','loop','durationMs','gainDb',...metadataKeys],'包内资源')
          const variants=empty(asset.variants)?null:asset.variants
          const rows=variants?.entries || [{content:asset}]
          requireValue(Array.isArray(rows) && rows.length>0 && (!variants || rows.some(row=>row.id===variants.default)), '素材变体缺少默认版本')
          const attribution=[asset.author || pack.author,asset.license || pack.license].filter(x=>typeof x==='string').join(' · ')
          for (const row of rows) {
            const media=row.content?.media, descriptor=pack.blobs[media]
            if (!media && row.content?.pendingMedia) continue
            requireValue(descriptor,'包内资源未绑定本地媒体：'+asset.name)
            const local='media/'+media+'.'+descriptor.ext
            const label=variants ? asset.name+' / '+row.name : asset.name
            const enabled=asset.enabled && (!declaredBindings || declaredBindings.includes(binding.id))
            await material(label,binding.path+local,descriptor.ext,actual.get(local),imageKinds.includes(asset.kind)?'image':'audio',{enabled,attribution})
            if (manifest.stage && enabled && (!variants || row.id === variants.default)) {
              stageMedia.set(JSON.stringify([pack.id,asset.kind,asset.id]), {...assets.at(-1),size:descriptor.size})
            }
            referenced.add(media)
          }
        }
        requireValue(referenced.size === Object.keys(pack.blobs).length, '包含未绑定的媒体')
        packIds.push(pack.id)
      }
      if (manifest.stage !== undefined) await inspectCardArchiveStage(manifest.stage, bytes, stageMedia, assets, notices, digest)
    }
    requireValue(!declaredBindings || declaredBindings.every(id=>packIds.includes(id)),'人物卡依赖未包含的素材包')
    const shown=new Set()
    async function loose(name,uri,ext,type,pointer,cover=false) {
      if (typeof uri==='string' && uri.startsWith('data:')) {
        const inline=inlineMedia(uri)
        await material(name,'card.json',ext,inline.bytes,type,{loose:true,pointer,cover})
        requireValue(assets.at(-1).mime===inline.mime,'内联媒体类型不符')
        return
      }
      requireValue(typeof uri === 'string' && uri.startsWith('embeded://'), '仅支持卡内本地素材')
      const entry=uri.slice('embeded://'.length)
      requireValue(entry.startsWith('assets/'), '不支持的人物卡素材路径')
      if(shown.has(entry+'\n'+name)) return
      requireValue(shown.size<300,'人物卡素材超过 300 个')
      await material(name,entry,ext,undefined,type,{loose:true,cover})
      shown.add(entry+'\n'+name)
    }
    for (const [index,asset] of (card.data.assets || []).entries()) {
      if (asset.uri === 'ccdefault:' && asset.type === 'icon') continue
      const type=['icon','emotion','background','user_icon'].includes(asset.type)?'image':undefined
      await loose(asset.name,asset.uri,asset.ext,type,['assets',index,'uri'],asset.type==='icon' && asset.name==='main')
    }
    for(const [i,[name,uri]] of (card.data.extensions?.risuai?.emotions || []).entries()) await loose(name,uri,undefined,'image',['extensions','risuai','emotions',i,1])
    for(const [i,character] of (card.data.extensions?.dsh_tavern?.cast?.characters || []).entries()) {
      const at=['extensions','dsh_tavern','cast','characters',i]
      if(character.avatar) await loose(character.name,character.avatar,undefined,'image',[...at,'avatar'])
      for(const [slot,uri] of Object.entries(character.sprites || {})) await loose(character.name+' / '+slot,uri,undefined,'image',[...at,'sprites',slot])
      for(const [j,clip] of (character.voiceReferences || []).entries()) await loose(character.name+' / '+(clip.text || '语音'),clip.audio,undefined,'audio',[...at,'voiceReferences',j,'audio'])
    }
    for (const entry of files.keys()) requireValue(used.has(entry),'包含未识别或未声明的条目：'+entry)
    requireValue((dsh || assets.length > 0) && assets.length <= 300, '此包没有可用的本地素材或数量超过限制')
    return {card,assets,packIds,notices,textAssets}
  } finally { await zip.close() }
}

function inlineMedia(uri) {
  const match=/^data:((?:image|audio)\/[a-z0-9.+-]+);base64,([a-z0-9+/]+={0,2})$/i.exec(uri)
  requireValue(match,'内联图片或音频编码无效')
  const bytes=Buffer.from(match[2],'base64')
  requireValue(bytes.length<=MEDIA_BYTES && bytes.toString('base64')===match[2],'内联图片或音频编码无效')
  return {bytes,mime:match[1].toLowerCase()}
}

export async function readArchiveEntry(file, asset) {
  return (await readArchiveEntries(file, [asset]))[0]
}

export async function readArchiveEntries(file, assets) {
  const zip = await openZipFile(file)
  try {
    const results = []
    for (const asset of assets) {
      let data = await zip.readBuffer(zip.entries.get(asset.entry),asset.type==='text'?60*1024*1024:MEDIA_BYTES)
      if(asset.pointer) {
        const uri=asset.pointer.reduce((value,key)=>value?.[key],JSON.parse(data.toString('utf8')).data)
        data=inlineMedia(uri).bytes
      }
      requireValue(digest(data) === asset.hash,'已安装的素材内容发生变化')
      results.push(data)
    }
    return results
  } finally { await zip.close() }
}
