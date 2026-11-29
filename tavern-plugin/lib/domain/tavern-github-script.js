import {createHash} from 'node:crypto'
import {inspectFrontendModule,collectFrontendGraph} from './frontend-module-graph.js'
import {safeOutboundFetch, readBoundedResponse} from './outbound-network-policy.js'
import {createGithubLookup} from './github-public-dns.js'
import {supportsRubyGenerationInterceptor} from './st-generation-interceptor.js'

// Browser extensions only. Server plugins and unknown ST APIs remain separate.
export const ST_FRONTEND_MODULES = Object.freeze({
  'lib.js': ['DOMPurify','Handlebars'],
  'script.js': ['characters','chat_metadata','this_chid','saveSettingsDebounced','saveCharacterDebounced','substituteParams','chat','saveChatDebounced','sendTextareaMessage','eventSource','event_types','setExtensionPrompt','extension_prompt_types','extension_prompt_roles'],
  'scripts/world-info.js': ['world_names','selected_world_info','METADATA_KEY','loadWorldInfo','worldInfoCache','getWorldInfoPrompt'],
  'scripts/extensions/regex/engine.js': ['regex_placement','getRegexedString'],
  'scripts/utils.js': ['uuidv4','isTrueBoolean'],
  'scripts/power-user.js': ['power_user'],
  'scripts/extensions.js': ['saveMetadataDebounced','extension_settings','getContext','renderExtensionTemplateAsync'],
  'scripts/slash-commands/SlashCommand.js': ['SlashCommand'],
  'scripts/slash-commands/SlashCommandArgument.js': ['ARGUMENT_TYPE','SlashCommandNamedArgument','SlashCommandArgument'],
  'scripts/slash-commands/SlashCommandParser.js': ['SlashCommandParser'],
  'scripts/openai.js': ['promptManager'],
  'scripts/events.js': ['eventSource','event_types'],
  'scripts/i18n.js': ['t'],
  'scripts/preset-manager.js': ['getPresetManager']
})
const hash = text => createHash('sha256').update(text).digest('hex')
export function githubScriptSource(value, ref = '') {
  const match = /^https:\/\/github\.com\/([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(String(value).trim())
  if (!match || ['.','..'].includes(match[2])) throw Error('请填写完整的 GitHub 仓库地址：https://github.com/作者/仓库')
  if (typeof ref !== 'string' || ref.length > 200 || ref && (!/^[-\w./]+$/.test(ref) || ref.includes('..'))) throw Error('仓库分支或提交号无效')
  return {repository:`https://github.com/${match[1]}/${match[2]}`, owner:match[1], repo:match[2], ref}
}
export function frontendEntryPath(value) {
  if (typeof value !== 'string' || !value || value.length > 240 || /[\u0000-\u001f\\:]/.test(value) || value.startsWith('/') || value.split('/').some(p => !p || p === '.' || p === '..')) throw Error('扩展文件路径无效')
  return value.split('/').map(encodeURIComponent).join('/')
}
export function inspectFrontendImports(source,from='index.js') {return inspectFrontendModule(source,from,ST_FRONTEND_MODULES).imports}
export async function fetchGithubScript(repository, ref = '', {request,lookup} = {}) {
  lookup ||= createGithubLookup()
  const source = githubScriptSource(repository,ref), fetcher = request
  const hashes={},get = async (url,limit,binary=false) => {
    const response = await safeOutboundFetch(url,{headers:{'User-Agent':'dsh-tavern-frontend-import','Accept':'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(60000)},{fetcher,lookup})
    if (!response.ok) throw Error('读取 GitHub 仓库失败：HTTP ' + response.status)
    const body=await readBoundedResponse(response,limit);return binary?body:body.toString('utf8')
  }
  const api = `https://api.github.com/repos/${source.owner}/${source.repo}`
  const selected = ref || JSON.parse(await get(api,200000)).default_branch
  if (typeof selected !== 'string' || !selected) throw Error('仓库未提供默认分支')
  const commit = JSON.parse(await get(api+'/commits/'+encodeURIComponent(selected),2000000)).sha
  if (!/^[0-9a-f]{40}$/.test(commit || '')) throw Error('仓库未返回有效提交号')
  const base = `https://raw.githubusercontent.com/${source.owner}/${source.repo}/${commit}/`
  const manifestText = await get(base+'manifest.json',200000), manifest = JSON.parse(manifestText)
  if (!manifest || typeof manifest.display_name !== 'string' || typeof manifest.version !== 'string') throw Error('需要 SillyTavern 浏览器扩展 manifest.json')
  if (manifest.requires?.length) throw Error('此扩展依赖其他扩展，暂不支持自动安装依赖：' + manifest.requires.join(', '))
  const js = frontendEntryPath(manifest.js), css = manifest.css ? frontendEntryPath(manifest.css) : null
  const graph=await collectFrontendGraph({entry:js,css,known:ST_FRONTEND_MODULES,read:async(name,limit)=>{const body=await get(base+name.split(/[?#]/)[0],limit,true);hashes[name]=hash(body);return body}})
  if(manifest.generate_interceptor&&!supportsRubyGenerationInterceptor(manifest.generate_interceptor,manifest.version,hashes))throw Error('此扩展需要独立宿主适配：'+manifest.generate_interceptor)
  const code=graph.files[js].source,style=css?graph.styles[css].source:'',imports=graph.files[js].imports||[]
  // Stable repository identity allows normal library updates to preserve settings.
  const id = 'github-' + hash(source.repository.toLowerCase()).slice(0,24)
  const provenance = {...source,ref:selected,commit,version:manifest.version,files:{'manifest.json':hash(manifestText),...hashes},warnings:graph.warnings,...(manifest.generate_interceptor?{generateInterceptor:manifest.generate_interceptor}:{})}
  const payload = {id,name:manifest.display_name,version:manifest.version,commit,source:code,style,imports,modules:ST_FRONTEND_MODULES,graph,base,...(manifest.generate_interceptor==='rubyAgentGenerationInterceptor'?{rubyAgent:true}:{})}
  const content = frontendScriptContent(payload)
  return {script:{type:'script',id,name:manifest.display_name,enabled:true,extension:true,content,data:{},github:provenance,info:`${source.repository}\n${manifest.version} · ${commit}`},provenance,modules:[...new Set(Object.values(graph.files).flatMap(row=>(row.imports||[]).map(i=>i.path)))],warnings:graph.warnings}
}
export function frontendScriptContent(payload){
  const graph=payload.graph;
  const importsLib=Object.values(graph?.files||{}).some(file=>file.imports?.some(item=>item.kind==='builtin'&&item.path==='lib.js'));
  const templates=Object.values(graph?.assets||{}).filter(asset=>asset.type==='text/html');
  const libs={};
  if(importsLib||templates.length)libs.DOMPurify='/api/dsh-tavern/vendor/runtime-assets/dompurify/purify.min.js';
  if(importsLib||templates.some(asset=>Buffer.from(asset.base64,'base64').includes('{{')))libs.Handlebars='/api/dsh-tavern/vendor/runtime-assets/handlebars/handlebars.min.js';
  const profile=payload.graph?.cocktail==='cocktail'?' cocktail-chat':''
  return '/* tavernOriginalUi: extension-github'+profile+' */\nawait globalThis.__dshInstallGithubExtension('+JSON.stringify(Object.keys(libs).length?{...payload,templateLibraries:libs}:payload)+');'
}
