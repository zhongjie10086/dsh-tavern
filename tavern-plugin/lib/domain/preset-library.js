import { inspectPresetCompatibility } from './st-preset-compatibility.js'
import {inspectImportedVariables} from './import-variable-review.js'
import { createHash } from 'node:crypto'
import { normalizeResourcePath } from './file-resources.js'
import { inspectPreset, nativeRegexScriptsOf, regexScriptsOf } from './preset-reading.js'
import { regexImportWarnings } from './regex-safety.js'
import { previewPresetConversion } from './preset-conversion-preview.js'
import { createPresetEditor } from './preset-editor.js'
import { createRuntimePresetModule } from './runtime-presets.js'
import { createBypassPlanModule } from './bypass-plans.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

/** Own the preset library's reads, source mappings, selection and legacy migrations.
 * Editors/compilers still own their existing formats; raw documents are never rewritten here.
 */
export function createPresetLibrary({ resources: fileResources, state: profileData, prepareImport: prepareTextImport, decorateSnapshot, logger = console }) {
  const normalizePath = fileResources.canonicalPath || normalizeResourcePath
  const readJson = function (path) { return profileData.readJson(path) }
  const sourceCache=new Map();let sourceBytes=0
  async function sourceVersion(path) {
    const version = await fileResources.version?.(path, { details: true })
    // Durable files include ctime and flag the timestamp resolution window.
    // In that window only a comparison with the actual text may reuse a row.
    return typeof version === 'object' && version !== null
      ? (version.reusable ? version.stamp : undefined) : version
  }
  async function source(normalized){
    const fingerprint=await sourceVersion(normalized),cached=sourceCache.get(normalized)
    if(cached && fingerprint!==undefined && cached.fingerprint===fingerprint)return cached
    const text=await fileResources.readText(normalized)
    if(cached && cached.text===text){
      if(fingerprint===undefined || await sourceVersion(normalized)===fingerprint)cached.fingerprint=fingerprint
      return cached
    }
    let document;try{document=JSON.parse(text)}catch{}
    const row={text,document,fingerprint,bytes:text===undefined?0:Buffer.byteLength(text)*4}
    if(row.bytes<=16*1024*1024 && (fingerprint===undefined || await sourceVersion(normalized)===fingerprint)){
      const previous=sourceCache.get(normalized)
      if(previous){sourceBytes-=previous.bytes;sourceCache.delete(normalized)}
      while(sourceCache.size && (sourceBytes+row.bytes>32*1024*1024 || sourceCache.size>=64)){const key=sourceCache.keys().next().value;sourceBytes-=sourceCache.get(key).bytes;sourceCache.delete(key)}
      sourceCache.set(normalized,row);sourceBytes+=row.bytes
    }
    return row
  }
  // The inspection belongs to the source cache. Only return copies to callers.
  async function inspectedPreset(presetPath, followedRevision) {
    const normalized = await normalizePath(presetPath, 'preset')
    const row=await source(normalized),{text,document}=row
    if (text === undefined) return undefined
    if(row.inspected)return row.inspected
    row.revision ??= createHash('sha256').update(text).digest('hex')
    const revision = row.revision
    // A follow check with an unchanged source keeps the game's own snapshot.
    // Never publish an abbreviated inspection to detail, runtime or catalog.
    if (revision === followedRevision && row.metadata) return row.metadata
    const inspected = inspectPreset(text, normalized)
    if (revision === followedRevision) {
      row.metadata = { valid: inspected.valid, recognized: inspected.recognized, revision }
      return row.metadata
    }
    const conversion = previewPresetConversion(text, normalized)
    let compatibility = null
    if (inspected.valid) compatibility = inspectPresetCompatibility(document, inspected)
    row.inspected=Object.assign({
      revision,
      path: normalized,
      compatibility,
      previewPath: fileResources.absolute(normalized),
      dshPreset: conversion && conversion.dshPreset || null,
      conversionStatus: conversion && conversion.status || 'unrecognized',
      conversionDiagnostics: conversion && conversion.diagnostics || []
    }, inspected)
    return row.inspected
  }
  async function readPreset(presetPath) {
    const preset = await inspectedPreset(presetPath)
    return preset && structuredClone(preset)
  }
  async function readMetadata(presetPath, followedRevision) {
    const preset = await inspectedPreset(presetPath, followedRevision)
    if (!preset) return undefined
    const { valid, recognized, revision } = preset
    return { valid, recognized, revision }
  }
  async function sourceDocument(presetPath) {
    const normalized = await normalizePath(presetPath, 'preset')
    return (await source(normalized)).document
  }
  async function readPresetDocument(presetPath) {
    return structuredClone(await sourceDocument(presetPath))
  }
  function runtimeRegexScriptsOf(preset, document) {
    const nativeScripts = nativeRegexScriptsOf(document)
    const nativeSource = document && document.extensions && Array.isArray(document.extensions.regex_scripts) ? document.extensions.regex_scripts : []
    const bindingSource = document && document.extensions && document.extensions.SPreset && document.extensions.SPreset.RegexBinding && Array.isArray(document.extensions.SPreset.RegexBinding.regexes) ? document.extensions.SPreset.RegexBinding.regexes : []
    const usingNative = nativeScripts.length > 0
    const source = usingNative ? nativeScripts : (Array.isArray(preset && preset.regexScripts) ? preset.regexScripts : [])
    const sourceIndexes = (usingNative ? nativeSource : bindingSource).map(function (script, index) {
      return script !== null && typeof script === 'object' && !Array.isArray(script) ? index : null
    }).filter(function (index) { return index !== null })
    const sourceBase = usingNative ? '/extensions/regex_scripts/' : '/extensions/SPreset/RegexBinding/regexes/'
    const occurrences = new Map()
    return source.map(function (script, index) {
      const identifier = str(script.id) || 'regex-' + (index + 1)
      const occurrence = (occurrences.get(identifier) || 0) + 1
      occurrences.set(identifier, occurrence)
      const editBase = sourceBase + sourceIndexes[index]
      return Object.assign({}, script, { regexKey: identifier + '#' + occurrence, edit: {
        scriptNamePath: editBase + '/scriptName',
        findRegexPath: editBase + '/findRegex',
        replaceStringPath: editBase + '/replaceString',
        disabledPath: editBase + '/disabled'
      } })
    })
  }
  async function previewPreset(presetPath, orderGroupIndex) {
    const normalized = await normalizePath(presetPath, 'preset')
    const text = await fileResources.readText(normalized)
    if (text === undefined) return undefined
    return Object.assign({ path: normalized }, previewPresetConversion(text, normalized, { orderGroupIndex }))
  }
  const presetEditor = createPresetEditor({
    normalizePath: fileResources.canonicalPath || normalizeResourcePath,
    withLock: fileResources.withEditLock,
    readText: async function (path) { return await fileResources.readText(path) },
    writeText: async function (path, text, expectedText) { return await fileResources.writeWorking(path, text, {expectedText}) },
    inspectRegexScripts: runtimeRegexScriptsOf
  })
  const runtimePresets = createRuntimePresetModule({
    listPaths: async function () { return await fileResources.list('preset') },
    readPreset,
    readPresetDocument,
    runtimeRegexScripts: runtimeRegexScriptsOf,
    decorateSnapshot,
    readState: async function () { return await readJson('runtime-presets.json') },
    updateState: async function (updater) { return await profileData.updateJson('runtime-presets.json', updater) },
    now: Date.now
  })
  const bypassPlans = createBypassPlanModule({
    readPreset,
    readPresetDocument,
    runtimeRegexScripts: runtimeRegexScriptsOf,
    readState: async function () { return await readJson('bypass-plans.json') },
    updateState: async function (updater) { return await profileData.updateJson('bypass-plans.json', updater) },
    now: Date.now
  })
  async function migrateLegacyPresetPlans() {
    const target = await bypassPlans.state()
    if (target.plans.length > 0) return
    const legacy = await runtimePresets.state()
    const candidates = (legacy.plans || []).map(function (plan) {
      return { name: plan.name, path: plan.presetPath, entryKeys: plan.entryKeys || [], regexKeys: plan.regexKeys || [] }
    })
    if (legacy.activePreset && !candidates.some(function (item) { return item.path === legacy.activePreset })) {
      candidates.push({
        name: (legacy.activePreset.split('/').pop() || '外部预设').replace(/\.json$/i, '') + ' · 迁移方案',
        path: legacy.activePreset,
        entryKeys: Object.keys(legacy.entries[legacy.activePreset] || {}),
        regexKeys: Object.keys(legacy.regexes[legacy.activePreset] || {})
      })
    }
    for (const candidate of candidates) {
      try {
        const preset = await readPreset(candidate.path)
        const document = await readPresetDocument(candidate.path)
        if (!preset || !document) continue
        const availableRegexes = new Set(runtimeRegexScriptsOf(preset, document).map(function (script) { return script.regexKey }))
        const regexKeys = candidate.regexKeys.filter(function (key) { return availableRegexes.has(key) })
        await bypassPlans.extract({
          name: candidate.name,
          sourcePresetPath: candidate.path,
          entryKeys: candidate.entryKeys,
          regexKeys
        })
      } catch (error) {
        logger.warn('dsh-tavern: 旧预设方案迁移失败', candidate.path, error)
      }
    }
  }
  async function migrateActivePresetSelection() {
    const legacy = await bypassPlans.state()
    const activePlan = legacy.plans.find(function (plan) { return plan.id === legacy.activePlanId })
    if (!activePlan) return
    const path = str(activePlan.source && activePlan.source.presetPath)
    if (path !== '' && await readPreset(path)) await runtimePresets.select(path)
    await bypassPlans.activate('')
  }

  async function migrateLegacyChatPreset(chat) {
    if (!chat || str(chat.bypassPlanId) !== '') return false
    const path = str(chat.runtimePresetPath) || str(chat.runtimePresetSnapshot && chat.runtimePresetSnapshot.presetPath)
    if (path === '') return false
    const snapshot = chat.runtimePresetSnapshot && typeof chat.runtimePresetSnapshot === 'object' ? chat.runtimePresetSnapshot : {}
    // Full preset snapshots already own their opening configuration, including disabled
    // entries and native adapters. Only the older, selected-entry format needs conversion.
    if (snapshot.snapshotFormat === 'dsh-full-preset-v1' || snapshot.compatibilityPresetDocument || snapshot.compatibilityPreset) return false
    const selectedKeys = Array.from(new Set((snapshot.sources || []).map(function (source) { return str(source && source.entryKey) }).filter(Boolean)))
    let plan = null
    const existingPlans = await bypassPlans.list()
    plan = existingPlans.find(function (item) {
      if (str(item.source && item.source.presetPath) !== path) return false
      const keys = item.entries.filter(function (entry) { return entry.enabled && !entry.systemManaged }).map(function (entry) { return entry.entryKey })
      return JSON.stringify(keys.slice().sort()) === JSON.stringify(selectedKeys.slice().sort())
    }) || null
    if (plan === null) {
      const name = '旧对话 · ' + (str(chat.cardName) || '未命名') + ' · ' + str(chat.id).slice(-6)
      const preset = await readPreset(path)
      const document = await readPresetDocument(path)
      if (preset && document) {
        const selectedRegexKeys = Array.from(new Set((snapshot.regexSources || []).map(function (source) { return str(source && source.regexKey) }).filter(Boolean)))
        plan = await bypassPlans.extract({ name, sourcePresetPath: path, entryKeys: selectedKeys, regexKeys: selectedRegexKeys })
      } else {
        const entries = []
        for (const phase of ['front', 'middle', 'back']) {
          for (const entry of (snapshot[phase] && snapshot[phase].entries || [])) {
            entries.push(Object.assign({}, entry, {
              entryKey: str(entry.id || entry.entryKey), identifier: str(entry.source && entry.source.identifier),
              enabled: true, injectable: str(entry.content).trim() !== '', phase
            }))
          }
        }
        plan = await bypassPlans.importPlan({
          name,
          source: { presetName: (path.split('/').pop() || path).replace(/\.json$/i, ''), presetPath: path, presetDigest: '' },
          entries,
          regexScripts: snapshot.regexScripts || [],
          compatibilitySettings: {}
        })
      }
    }
    chat.bypassPlanId = plan.id
    chat.runtimePresetPath = ''
    chat.runtimePresetSnapshot = await bypassPlans.snapshot(plan.id)
    return true
  }
  async function listPresets() {
    const result = []
    const inspectedPresets = []
    for (const presetPath of await fileResources.list('preset')) {
      const inspected = await readPreset(presetPath)
      inspectedPresets.push({ path: presetPath, inspected })
    }
    for (const record of inspectedPresets) {
      const presetPath = record.path
      const inspected = record.inspected
      const preset = inspected
      const extractableRegexScripts = runtimeRegexScriptsOf(preset, await readPresetDocument(preset.path))
      const phaseCounts = Object.fromEntries(['front', 'middle', 'back'].map(function (phase) {
        return [phase, Array.isArray(preset.dshPreset && preset.dshPreset[phase]) ? preset.dshPreset[phase].length : 0]
      }))
      const phasedEntryKeys = new Set(['front', 'middle', 'back'].flatMap(function (phase) {
        return (Array.isArray(preset.dshPreset && preset.dshPreset[phase]) ? preset.dshPreset[phase] : []).map(function (entry) { return str(entry && entry.id) })
      }))
      result.push({
        path: preset.path,
        previewPath: preset.previewPath,
        title: preset.title,
        valid: preset.valid,
        recognized: preset.recognized,
        promptCount: preset.promptCount,
        phaseCounts,
        unassignedPromptCount: (preset.entries || []).filter(function (entry) { return !phasedEntryKeys.has(str(entry && entry.entryKey)) }).length,
        enabledCount: preset.enabledCount || 0,
        regexCount: extractableRegexScripts.length,
        enabledRegexCount: extractableRegexScripts.filter(function (script) { return script.enabled !== false }).length,
        warning: preset.warning,
        compatibility: preset.compatibility ? { counts: preset.compatibility.counts, nativeFeatures: preset.compatibility.nativeFeatures } : null,
        error: preset.error
      })
    }
    return result
  }
  async function importPreset(payload) {
    const prepared = prepareTextImport(payload, '预设文件为空')
    const inspected = inspectPreset(prepared.text, prepared.name)
    if (!inspected.valid) throw new Error(inspected.error)
    const document = JSON.parse(prepared.text)
    const nativeScripts = nativeRegexScriptsOf(document)
    const importWarnings = regexImportWarnings(nativeScripts.length ? nativeScripts : regexScriptsOf(document))
    const presetPath = await fileResources.importText('preset', prepared)
    return {...await readPreset(presetPath), importWarnings,variableReview:inspectImportedVariables(document,'预设')}
  }

  // Listing still checks each source. Only callers consuming the document
  // receive a private, writable copy of the parsed JSON.
  async function nativeCatalog({ includeDocuments = true } = {}) {
    const presets = []
    for (const path of await fileResources.list('preset')) {
      const document = await sourceDocument(path)
      if (!Array.isArray(document?.prompts)) continue
      const item = { path, valid: true, recognized: true }
      if (includeDocuments) item.document = structuredClone(document)
      presets.push(item)
    }
    return { presets }
  }
  async function catalog() {
    const presets = await listPresets()
    const state = await runtimePresets.state()
    const active = presets.find(function (preset) { return preset.path === state.activePreset }) || null
    return { presets, activePresetPath: state.activePreset || '', activePresetTitle: active && active.title || '' }
  }
  async function select(value) {
    const path = str(value)
    if (path !== '') {
      const preset = await readPreset(path)
      if (!preset || preset.valid !== true || preset.recognized !== true) throw new Error('该文件不是可运行的 SillyTavern 预设：' + path)
    }
    await runtimePresets.select(path)
    await bypassPlans.activate('')
    return { activePresetPath: path }
  }
  async function detail(path) {
    const inspected = await readPreset(path)
    if (inspected === undefined) throw new Error('预设不存在: ' + path)
    return Object.assign({}, inspected, { extractableRegexScripts: runtimeRegexScriptsOf(inspected, await readPresetDocument(inspected.path)) })
  }
  async function exportPreset(path) {
    const presetPath = await normalizePath(path, 'preset')
    const text = await fileResources.readText(presetPath)
    if (text === undefined) throw new Error('预设不存在: ' + presetPath)
    return { name: presetPath.split('/').pop() || 'preset.json', text }
  }
  async function updateEntry(path, key, patch) {
    await presetEditor.updateEntry(path, key, patch)
    return await readPreset(path)
  }
  async function moveEntry(path, key, phase, beforeKey, revision) {
    await presetEditor.moveEntry(path, key, phase, beforeKey, revision)
    return await detail(path)
  }
  async function updateRegex(path, key, patch) {
    const normalized = await normalizePath(path, 'preset')
    await presetEditor.updateRegex(normalized, key, patch)
    const next = await readPreset(normalized)
    return Object.assign({}, next, { extractableRegexScripts: runtimeRegexScriptsOf(next, await readPresetDocument(normalized)) })
  }
  async function snapshotDocument(path,document) {
    const text=JSON.stringify(document), inspected=inspectPreset(text,path), conversion=previewPresetConversion(text,path);
    if(!inspected.valid||!inspected.recognized)throw new Error('该文件不是可用预设');
    const preset={...inspected,dshPreset:conversion?.dshPreset||null,compatibility:inspectPresetCompatibility(document,inspected)};
    return createRuntimePresetModule({listPaths:async()=>[path],readPreset:async()=>preset,readPresetDocument:async()=>document,runtimeRegexScripts:runtimeRegexScriptsOf,readState:async()=>({}),updateState:async fn=>fn({}),decorateSnapshot}).fullSnapshot(path);
  }
  async function replaceDocument(path,document,expected) {
    const normalized=normalizeResourcePath(path,'preset');
    const original=await fileResources.readText(normalized), previous=original===undefined?undefined:JSON.parse(original);
    if(expected!==undefined&&JSON.stringify(previous)!==JSON.stringify(expected))throw new Error('预设文件已被其他操作修改，请刷新');
    const inspected=inspectPreset(JSON.stringify(document),normalized);if(!inspected.valid||!inspected.recognized)throw new Error('无效预设');
    await fileResources.writeWorking(normalized,JSON.stringify(document,null,2),{expectedText:original});return readPreset(normalized);
  }
  async function migrate() {
    await migrateLegacyPresetPlans()
    await migrateActivePresetSelection()
  }
  return Object.freeze({ read: readPreset, readMetadata, readDocument: readPresetDocument, detail, snapshotDocument, replaceDocument,
    catalog, nativeCatalog, select, import: importPreset, export: exportPreset, preview: previewPreset,
    updateEntry, updateRegex, moveEntry, migrate, migrateChat: migrateLegacyChatPreset,
    editor: presetEditor, runtime: runtimePresets, plans: bypassPlans })
}
