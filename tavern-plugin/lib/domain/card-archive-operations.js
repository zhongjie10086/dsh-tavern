import path from 'node:path'
import { exportCardArchive } from './card-archive-export.js'
import { randomUUID } from 'node:crypto'
import { ARCHIVE_BYTES, digest, inspectArchiveFile, readArchiveEntry, readArchiveEntries } from './card-media-archive.js'
import { pngWithCard } from '../vendor/card-archive/card-cover.js'
import { cardPermissionDocument, cardPermissionKey, COMPATIBILITY_CAPABILITIES } from './card-permissions.js'
import { safeResourceName } from './file-resources.js'

const publicAssets = assets => assets.map(({id,name,type,mime,role,attribution,version})=>({id,name,type,mime,...(role?{role}:{}),...(attribution?{attribution}:{}),...(version?{version}:{})}))
const jsonBytes = data => Buffer.from(JSON.stringify(data,null,2))
const parse = bytes => bytes === null ? null : JSON.parse(bytes.toString('utf8'))
const signature = value => digest(JSON.stringify(value))
const encode = bytes => bytes?.toString('base64') ?? null
const decode = value => value === null ? null : Buffer.from(value,'base64')
function requireValue(condition,message) { if (!condition) throw Error(message) }

export function createCardArchiveOperations({dataRoot,fileResources,cardPreparation,cardWorkspaceIdentity,assertRemovable,assertScriptRemovable,characterBookForCard}) {
  const optional = async file => await fileResources.readDurableFile(file) ?? null
  const previews = new Map(), permissionsPath=path.join(dataRoot,'card-permissions.json')
  function paths(cardPath) {
    const dir=fileResources.archiveDirectory(cardPath)
    return {dir,style:path.join(dir,'style-reference.txt'),priorStyle:path.join(dir,'previous-style-reference.txt'),archive:path.join(dir,'current.zip'), info:path.join(dir,'current.json'),
      prior:path.join(dir,'previous.zip'), undo:path.join(dir,'undo.json'), working:fileResources.absolute(cardPath),
      json:fileResources.absolute(cardPath,true), png:fileResources.absolute(cardPath.replace(/\.json$/i,'.png'),true)}
  }
  async function target(value) {
    const cardPath = await fileResources.canonicalPath(value,'card')
    requireValue(/^cards\/[^/]+\.json$/i.test(cardPath),'需要有效的人物卡工作区路径')
    return cardPath
  }
  async function components(cardPath) {
    const p=paths(cardPath)
    const [working,json,png,info,archive,undo,document,style] = await Promise.all(
      [p.working,p.json,p.png,p.info,p.archive,p.undo,permissionsPath,p.style].map(optional))
    requireValue(!(json && png),'人物卡有多个原版，请先处理冲突')
    requireValue(Boolean(info) === Boolean(archive),'素材归档状态不完整')
    const meta=parse(info), grantDoc=cardPermissionDocument(parse(document)), grant=grantDoc.cards?.[cardPermissionKey(cardPath)] ?? null
    if (archive) requireValue(digest(archive) === meta.hash,'已安装的素材包内容发生变化')
    const styleAsset=meta?.assets.find(asset=>asset.role==='styleReference')
    requireValue(styleAsset ? style && digest(style)===styleAsset.hash : style===null,'已安装的文风参考内容发生变化')
    const hashes=[working,json,png,info].map(value=>value===null?null:digest(value))
    const baseRevision=signature([cardPath,...hashes,grant])
    const script=meta && Object.hasOwn(meta,'scriptTarget') ? await fileResources.archiveScriptState(cardPath,meta.scriptTarget) : null
    const revision=script?signature([baseRevision,script]):baseRevision
    return {p,working,json,png,info,archive,style,script,meta,undo:parse(undo),grantDoc,grant,revision}
  }
  function snapshotRevision(cardPath,working,json,png,info,grant) {
    return signature([cardPath,...[working,json,png,info].map(v=>v===null?null:digest(v)),grant])
  }
  function stageTrusted(cardPath, grant) {
    return grant?.cardPath === cardPath && Array.isArray(grant.capabilities) && grant.capabilities.includes('same-origin')
  }
  async function setFile(plan,file,data) {
    if (data === null) await plan.remove(file)
    else await plan.write(file,data)
  }
  async function writeGrant(plan,state,cardPath,grant) {
    if (JSON.stringify(grant) === JSON.stringify(state.grant)) return
    const cards={...state.grantDoc.cards}, key=cardPermissionKey(cardPath)
    if (grant===null) delete cards[key]
    else cards[key]=grant
    await plan.write(permissionsPath,jsonBytes({...state.grantDoc,version:2,cards}))
  }
  function forget(id) {
    const preview=previews.get(id)
    if (preview) { clearTimeout(preview.timer); previews.delete(id) }
  }
  async function inspectCardArchive({name,fileB64,cardPath:requested}) {
    requireValue(typeof name === 'string' && path.basename(name)===name,'归档文件名无效')
    const ext=path.extname(name).toLowerCase()
    requireValue(['.charx','.dshcard'].includes(ext),'请选择 CHARX 或 DSHCARD')
    requireValue(typeof fileB64==='string' && fileB64.length>0 && fileB64.length<=Math.ceil(ARCHIVE_BYTES/3)*4 &&
      fileB64.length%4===0 && !/[^A-Za-z0-9+/=]/.test(fileB64),'归档编码无效或超过约 24 MiB 上传上限')
    const source=Buffer.from(fileB64,'base64')
    requireValue(source.toString('base64')===fileB64,'归档编码无效')
    const parsed=await inspectArchiveFile(source,ext)
    const cover=parsed.assets.find(row=>row.cover && row.mime==='image/png')
    const text=JSON.stringify(parsed.card,null,2)
    const original={kind:cover?'png':'json',data:cover?pngWithCard(await readArchiveEntry(source,cover),text):Buffer.from(text)}
    await fileResources.ensure()
    const cardPath=await target(requested || 'cards/'+safeResourceName(path.parse(name).name+'.json'))
    const state=await components(cardPath)
    if (requested) requireValue(state.working,'要更新的人物卡不存在')
    else requireValue(!state.working && !state.json && !state.png && !state.meta,'同名人物卡或原版已存在，请明确选择更新目标')
    const workspace=cardPreparation.create({kind:'import',payload:{text:JSON.stringify(parsed.card)}})
    const script=parsed.textAssets.script
    const scriptTitle=script ? script.title.replace(/\.(epub|jsonl)$/i,'.txt') : null
    const title=scriptTitle && (/\.(txt|md)$/i.test(scriptTitle) ? scriptTitle : scriptTitle+'.txt')
    let beforeScript=null
    if (script!==undefined) {
      let relative=title?'materials/'+title:null
      beforeScript=await fileResources.archiveScriptState(cardPath,relative)
      // Never replace a material with the same title, including another card's
      // binding or an edited copy of an earlier import. Library items stay usable.
      const hash=script ? digest(script.text) : null
      const stem=title && path.posix.parse(title).name, ext=title && path.posix.extname(title)
      for (let n=2; relative && (beforeScript.working!==null || beforeScript.original!==null); n++) {
        if (beforeScript.binding[0]===relative && beforeScript.working===hash && beforeScript.original===hash) break
        relative='materials/'+stem+' ('+n+')'+ext
        beforeScript=await fileResources.archiveScriptState(cardPath,relative)
      }
      if (!state.working) requireValue(!beforeScript.binding.length && !beforeScript.legacy,'同名卡目录已有剧本，请先处理冲突')
    }
    if (script===undefined && state.working && await fileResources.scriptForCard(cardPath)) parsed.notices.push('此包未声明剧本，保留本卡现有剧本绑定。')
    let styleReference=parsed.textAssets.styleReference
    let style=styleReference?.data ?? null
    if (styleReference===undefined && state.meta && Object.hasOwn(state.meta,'styleReference')) {
      styleReference=state.meta.styleReference
      if (styleReference===true) {
        const previous=state.meta.assets.find(row=>row.role==='styleReference')
        requireValue(previous,'已保存的文风参考不完整')
        style=state.style
        parsed.assets.push({...previous,id:String(parsed.assets.length)})
        parsed.notices.push('此包沿用本卡文风参考「'+previous.name+'」。原文可在卡片素材中阅读，可在本局设置中选择片段用于正文。')
      } else {
        parsed.notices.push(styleReference===false ? '沿用本卡设置：作者关闭了文风参考。' : '沿用本卡设置：文风参考使用默认设置。')
      }
    } else if (styleReference && typeof styleReference==='object') styleReference=true
    const inspectionId=randomUUID()
    // A preview is local, short-lived and single-use. Bound retained buffers across tabs.
    if (previews.size >= 2) forget(previews.keys().next().value)
    const timer=setTimeout(()=>forget(inspectionId),5*60*1000)
    timer.unref?.()
    previews.set(inspectionId,{timer,source,original,workspace,cardPath,revision:state.revision,beforeScript,script,style,
      meta:{hash:digest(source),packIds:parsed.packIds,assets:parsed.assets,notices:parsed.notices,...(styleReference===undefined?{}:{styleReference}),...(beforeScript?{scriptTarget:beforeScript.target}:{})}})
    return {inspectionId,cardPath,notices:parsed.notices,preserveTrust:Boolean(state.working && state.grant),trusted:stageTrusted(cardPath,state.grant),name:parsed.card.data.name,assets:publicAssets(parsed.assets),canUndo:state.undo?.published===state.revision}
  }
  async function applyCardArchive({inspectionId,trustResource}) {
    const preview=previews.get(inspectionId)
    requireValue(preview,'素材包预览已过期，请重新选择文件')
    forget(inspectionId)
    const {cardPath,workspace,original,source,meta}=preview
    return fileResources.withEditLock(cardPath,async()=>{
      const state=await components(cardPath)
      requireValue(state.revision===preview.revision,'人物卡、权限或素材包已变化，请重新预览')
      const previous=parse(state.working)
      await fileResources.assertEmbeddedSourceRetained(cardPath,previous,workspace)
      if (previous?.meta?.id) workspace.meta.id=previous.meta.id
      const before={working:encode(state.working),json:encode(state.json),png:encode(state.png),info:encode(state.info),grant:state.grant}
      if (state.style) before.styleHash=digest(state.style)
      let afterScript=null
      if (preview.beforeScript) {
        const current=await fileResources.archiveScriptState(cardPath,meta.scriptTarget)
        requireValue(signature(current)===signature(preview.beforeScript),'剧本绑定或正文已变化，请重新预览')
        before.script=current
        const hash=preview.script ? digest(preview.script.text) : null
        const binding=current.target ? [current.target] : current.legacy ? [null] : []
        afterScript={...current,binding,working:hash,original:hash}
      }
      const working=jsonBytes(workspace),info=jsonBytes({...meta,undoDigest:signature(before)}),json=original.kind==='json'?original.data:null,png=original.kind==='png'?original.data:null
      const grant=state.working && state.grant ? state.grant : {...cardWorkspaceIdentity(cardPath,workspace),capabilities:trustResource===true?[...COMPATIBILITY_CAPABILITIES]:[],grantedAt:Date.now()}
      const baseRevision=snapshotRevision(cardPath,working,json,png,info,grant)
      const published=afterScript ? signature([baseRevision,afterScript]) : baseRevision
      const undo={published,before}
      await fileResources.runResourceMutation('apply-card-archive:'+cardPath,async plan=>{
        if (afterScript) await fileResources.writeArchiveScript(plan,cardPath,before.script,afterScript,preview.script?.text)
        await setFile(plan,state.p.priorStyle,state.style)
        await setFile(plan,state.p.style,preview.style)
        await setFile(plan,state.p.prior,state.archive)
        await plan.write(state.p.undo,jsonBytes(undo))
        await plan.write(state.p.archive,source)
        await plan.write(state.p.info,info)
        await setFile(plan,state.p.json,json)
        await setFile(plan,state.p.png,png)
        await writeGrant(plan,state,cardPath,grant)
        await plan.write(state.p.working,working)
      })
      return {card:{path:cardPath,name:cardPreparation.project(workspace).name}}
    })
  }
  async function undoCardArchive({cardPath:input,revision}) {
    const cardPath=await target(input)
    await fileResources.ensure()
    return fileResources.withEditLock(cardPath,async()=>{
      const state=await components(cardPath), receipt=state.undo, prior=receipt?.before
      requireValue(prior && receipt.published===revision && state.revision===revision,'人物卡、权限或素材已修改，无法撤销此次导入')
      requireValue(signature(prior)===state.meta.undoDigest,'撤销备份内容已变化')
      if (prior.script?.target && prior.script.working===null) {
        const bound=await fileResources.cardsForMaterial(prior.script.target)
        requireValue(bound.every(owner=>owner===cardPath),'剧本已被其他人物卡绑定')
        await assertScriptRemovable(prior.script.target)
      }
      if (prior.working===null) await assertRemovable(cardPath,state.script?.target)
      else await fileResources.assertEmbeddedSourceRetained(cardPath,parse(state.working),parse(decode(prior.working)))
      const archive=await optional(state.p.prior), info=decode(prior.info)
      requireValue(info ? archive && digest(archive)===parse(info).hash : archive===null,'撤销备份不完整')
      const style=await optional(state.p.priorStyle)
      requireValue(prior.styleHash ? style && digest(style)===prior.styleHash : style===null,'文风参考撤销备份不完整')
      await fileResources.runResourceMutation('undo-card-archive:'+cardPath,async plan=>{
        if (prior.script) await fileResources.writeArchiveScript(plan,cardPath,state.script,prior.script)
        await setFile(plan,state.p.working,decode(prior.working))
        await setFile(plan,state.p.json,decode(prior.json))
        await setFile(plan,state.p.png,decode(prior.png))
        await setFile(plan,state.p.archive,archive)
        await setFile(plan,state.p.style,style)
        await plan.remove(state.p.priorStyle)
        await setFile(plan,state.p.info,info)
        await writeGrant(plan,state,cardPath,prior.grant)
        await plan.remove(state.p.prior)
        await plan.remove(state.p.undo)
      })
      return {removed:prior.working===null,card:{path:cardPath,name:prior.working===null?'':cardPreparation.project(parse(decode(prior.working))).name}}
    })
  }
  async function getCardArchiveMaterials({cardPath:input}) {
    const cardPath=await target(input)
    await fileResources.ensure()
    if (!await optional(paths(cardPath).info)) return {assets:[],revision:null,canUndo:false}
    const state=await components(cardPath)
    return {assets:publicAssets(state.meta?.assets || []),notices:(state.meta?.notices || []).map(notice => notice.replace('当前宿主没有本卡文风参考绑定入口，游玩时不会自动使用。','在本局设置中可选择片段用于正文，默认关闭。')),stageTrusted:stageTrusted(cardPath,state.grant),revision:state.revision,canUndo:!!state.undo && state.undo.published===state.revision}
  }
  async function trustCardArchiveStage({cardPath:input,id,revision}) {
    const cardPath=await target(input)
    await fileResources.ensure()
    return fileResources.withEditLock(cardPath,async()=>{
      const state=await components(cardPath)
      requireValue(state.working && state.revision===revision && state.meta?.assets.some(asset=>asset.type==='stage' && asset.id===id),'人物卡、舞台或权限已变化，请重新确认')
      const canUndo=state.undo?.published===revision
      if (stageTrusted(cardPath,state.grant)) return {revision,stageTrusted:true,canUndo}
      const grant={...cardWorkspaceIdentity(cardPath,parse(state.working)),capabilities:[...COMPATIBILITY_CAPABILITIES],grantedAt:Date.now()}
      let info=state.info, before
      if (canUndo) {
        requireValue(signature(state.undo.before)===state.meta.undoDigest,'撤销备份内容已变化')
        // Keep this deliberate same-card grant when undoing an update. Undo of a
        // first import still removes the card and its grant together.
        before={...state.undo.before,grant:state.undo.before.working===null ? state.undo.before.grant : grant}
        info=jsonBytes({...state.meta,undoDigest:signature(before)})
      }
      const base=snapshotRevision(cardPath,state.working,state.json,state.png,info,grant)
      const published=state.script ? signature([base,state.script]) : base
      await fileResources.runResourceMutation('trust-card-archive-stage:'+cardPath,async plan=>{
        await writeGrant(plan,state,cardPath,grant)
        if (canUndo) {
          await plan.write(state.p.info,info)
          await plan.write(state.p.undo,jsonBytes({published,before}))
        }
      })
      return {revision:published,stageTrusted:true,canUndo}
    })
  }
  async function downloadCardArchive({cardPath:input, revision}) {
    const cardPath = await target(input)
    const state = await components(cardPath)
    requireValue(state.working && (revision == null ? !state.meta : state.revision === revision),'素材包已变化，请刷新后下载')
    const sourcePath = await fileResources.scriptForCard(cardPath)
    const script = sourcePath && {path:sourcePath,text:await fileResources.readText(sourcePath)}
    if (sourcePath && !script.text) throw Error('绑定的剧本没有可导出的正文')
    const card = cardPreparation.present({card:parse(state.working),as:'sillytavern-v3',
      ...(characterBookForCard ? {characterBook:await characterBookForCard(cardPath)} : {})})
    const bytes = await exportCardArchive({card,archive:state.archive,cover:state.png,script,style:state.style,metadata:state.meta})
    return { name:path.parse(cardPath).name+'.dshcard', data:bytes.toString('base64') }
  }
  async function readCardArchiveMaterial({cardPath:input,id,revision,runStageOnce}) {
    const cardPath=await target(input)
    await fileResources.ensure()
    const state=await components(cardPath)
    requireValue(state.working && state.meta && state.revision===revision,'素材版本已变化，请刷新')
    const asset=state.meta.assets.find(row=>row.id===id)
    requireValue(asset,'素材未绑定到这张人物卡')
    if (asset.type==='stage') {
      requireValue(stageTrusted(cardPath,state.grant) || runStageOnce===true,'请先确认运行此次舞台')
      const mediaIds=[...new Set(Object.values(asset.media))]
      const media=mediaIds.map(id=>state.meta.assets.find(row=>row.id===id && ['image','audio'].includes(row.type)))
      requireValue(media.every(Boolean),'舞台媒体缺失')
      const [script,...bytes]=await readArchiveEntries(state.archive,[asset,...media])
      return {script:script.toString('base64'),bindings:asset.media,media:Object.fromEntries(media.map((row,i)=>[row.id,
        {name:row.name,src:'data:'+row.mime+';base64,'+bytes[i].toString('base64')}]))}
    }
    const data=asset.role==='styleReference' ? state.style : await readArchiveEntry(state.archive,asset)
    if (asset.type==='text') return {mime:asset.mime,text:new TextDecoder('utf-8',{fatal:true}).decode(data)}
    return {mime:asset.mime,data:data.toString('base64')}
  }
  async function readStyleReference(card, page = 0) {
    const cardPath = await target(card)
    if (!Number.isSafeInteger(page) || page < 0) throw Error('文风页码无效')
    return fileResources.withEditLock(cardPath, async () => {
      const p = paths(cardPath), meta = parse(await optional(p.info))
      const asset = meta?.assets.find(item => item.role === 'styleReference')
      if (!asset) return null
      const data = await optional(p.style)
      requireValue(data && digest(data) === asset.hash, '随卡文风已变化，请重新导入或恢复素材')
      const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
      const pages = Math.ceil(text.length / 6000)
      if (page >= pages) throw Error('文风页码已变化，请刷新')
      const edge = index => /[\uDC00-\uDFFF]/.test(text.charAt(index)) ? index - 1 : index
      return { name: asset.name, hash: asset.hash, page, pages, text: text.slice(edge(page * 6000), edge((page + 1) * 6000)) }
    })
  }
  return {inspectCardArchive,applyCardArchive,getCardArchiveMaterials,downloadCardArchive,readCardArchiveMaterial,trustCardArchiveStage,undoCardArchive,readStyleReference}
}
