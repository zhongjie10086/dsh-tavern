import { parse } from 'acorn'
import { validateShortId, validateUuid } from '../vendor/card-archive/asset-packs/common.js'

const entry = 'assets/x_dsh_stage/scene.js'
const scriptLimit = 32 * 1024
const mediaLimit = 8 * 1024 * 1024
const check = (ok, message) => { if (!ok) throw Error('互动舞台：' + message) }
function record(value, allowed) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key))
}
const label = (value, max) => typeof value === 'string' && value.trim() && value.length <= max

// Validate the complete program without evaluating author code on the host.
// Every branch returns a literal scene. Conditions can use only the two private
// strings supplied by the player, so there are no host calls or unbounded loops.
function validateProgram(source, media) {
  const program = parse(source, { ecmaVersion: 2022 })
  const fn = program.body[0]
  check(program.body.length === 1 && fn?.type === 'FunctionDeclaration' && fn.id?.name === 'scene' &&
    !fn.async && !fn.generator && fn.params.length === 2 &&
    fn.params.every((p, i) => p.type === 'Identifier' && p.name === ['state', 'action'][i]), '需要 function scene(state, action)')

  function condition(node, depth) {
    check(node && depth <= 16, '条件过深')
    if (node.type === 'LogicalExpression' && ['&&', '||'].includes(node.operator)) {
      condition(node.left, depth + 1)
      condition(node.right, depth + 1)
      return
    }
    check(node.type === 'BinaryExpression' && ['===', '!=='].includes(node.operator) &&
      node.left.type === 'Identifier' && ['state', 'action'].includes(node.left.name) &&
      node.right.type === 'Literal' && typeof node.right.value === 'string' && node.right.value.length <= 64,
    '条件只允许用 state 或 action 比较短字符串')
  }
  function literal(node, depth) {
    check(node && depth <= 4, '场景必须由文本、按钮和媒体标识组成')
    if (node.type === 'Literal' && typeof node.value === 'string') return node.value
    if (node.type === 'ArrayExpression') return node.elements.map(item => literal(item, depth + 1))
    check(node.type === 'ObjectExpression', '场景必须是对象字面量')
    const values = Object.create(null)
    for (const prop of node.properties) {
      check(prop.type === 'Property' && prop.kind === 'init' && !prop.method && !prop.computed && !prop.shorthand, '场景属性必须直接声明')
      const key = prop.key.type === 'Identifier' ? prop.key.name : prop.key.value
      check(typeof key === 'string' && !Object.hasOwn(values, key), '重复或无效的属性')
      values[key] = literal(prop.value, depth + 1)
    }
    return values
  }
  function validateScene(node) {
    const scene = literal(node, 0)
    check(record(scene, ['state', 'caption', 'actions', 'image', 'sound']) && label(scene.caption, 2000), '每个场景需要正文')
    validateShortId(scene.state)
    check(Array.isArray(scene.actions) && scene.actions.length <= 8, '每个场景最多有八个按钮')
    const ids = new Set()
    for (const choice of scene.actions) {
      check(record(choice, ['id', 'label']) && label(choice.label, 80), '按钮需要名称')
      validateShortId(choice.id)
      check(!ids.has(choice.id), '按钮标识重复')
      ids.add(choice.id)
    }
    for (const [field, type] of [['image', 'image'], ['sound', 'audio']]) {
      if (Object.hasOwn(scene, field)) check(media.get(scene[field])?.type === type, '未绑定场景媒体 ' + scene[field])
    }
  }
  function statement(node, depth) {
    check(depth <= 16, '分支过深')
    if (node.type === 'ReturnStatement') { validateScene(node.argument); return true }
    if (node.type === 'IfStatement') {
      condition(node.test, 0)
      const yes = statement(node.consequent, depth + 1)
      const no = node.alternate && statement(node.alternate, depth + 1)
      return yes && no
    }
    check(node.type === 'BlockStatement', '只支持 if 分支和 return 场景')
    let returned = false
    for (const item of node.body) {
      check(!returned, '无效的分支顺序')
      returned = statement(item, depth + 1)
    }
    return returned
  }
  check(statement(fn.body, 0), '每条路径都需要返回场景')
}

export async function inspectCardArchiveStage(stage, bytes, mediaByRef, assets, notices, hash) {
  check(record(stage, ['format', 'title', 'version', 'entry', 'media', 'author', 'license']) &&
    stage.format === 'dsh.stage/1' && stage.entry === entry && label(stage.title, 100) &&
    label(stage.version, 40), '舞台版本、标题或脚本入口无效')
  const bindings = stage.media
  check(bindings && typeof bindings === 'object' && !Array.isArray(bindings) && Object.keys(bindings).length <= 16, '媒体绑定无效')
  const media = new Map(), sizes = new Map()
  for (const [name, ref] of Object.entries(bindings)) {
    validateShortId(name)
    check(record(ref, ['packId', 'kind', 'assetId']), '舞台需要本卡的媒体引用')
    validateUuid(ref.packId)
    validateShortId(ref.assetId)
    const asset = mediaByRef.get(JSON.stringify([ref.packId, ref.kind, ref.assetId]))
    check(asset, '未启用或缺少媒体 ' + name)
    media.set(name, asset)
    sizes.set(asset.id, asset.size)
  }
  check([...sizes.values()].reduce((sum, n) => sum + n, 0) <= mediaLimit, '所用媒体超过 8 MiB')
  const data = await bytes(entry, scriptLimit)
  validateProgram(new TextDecoder('utf-8', {fatal:true}).decode(data), media)
  for (const key of ['author', 'license']) if (stage[key] !== undefined) check(label(stage[key], 240), '署名或许可证无效')
  assets.push({id:String(assets.length), name:stage.title, type:'stage', mime:'text/javascript', entry, hash:hash(data),
    version:stage.version, media:Object.fromEntries([...media].map(([key, asset]) => [key, asset.id])),
    attribution:[stage.author, stage.license].filter(Boolean).join(' · ')})
  notices.push('互动舞台「' + stage.title + '」' + stage.version + ' 可手动运行，已信任的卡沿用资源授权。')
}
