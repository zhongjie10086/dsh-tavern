import {createHash} from 'node:crypto'
import {parse} from 'acorn'
import {cocktailCatalogVersion} from './cocktail-catalog-service.js'

// Both importers hash the original files for provenance. Only the two exact
// known entries get a projection. No upstream program is shipped here.
const baseHash = '82bc2c958371acf3a89439c176c57bca7c87130cba8dac458ef4e6df7da0b7e8'
const plusHash = '6889f17b854d6811778b7984d983c24ac24089e8d2dccb8312f449818f66fb33'

// Serialized into the installed module. Only the original drawer's six fixed
// requests are translated to the owner-checked native catalog service.
function createCocktailTransport(readCatalog, applyCharacters) {
  const prefix = '/api/plugins/cocktail-plus'
  const routes = new Map([
    ['POST '+prefix+'/probe','probe'], ['POST '+prefix+'/status','status'],
    ['POST '+prefix+'/warm','warm'], ['POST '+prefix+'/cache/clear','clear'],
    ['POST '+prefix+'/fast/characters-all','characters'], ['GET '+prefix+'/fast/version','version']
  ])
  return async function fetchCocktail(path, init) {
    try {
      const operation = routes.get(init.method+' '+path)
      if (!operation) throw Error('鸡尾酒+ 未接入该接口')
      const syncNative = operation === 'warm' && getCtx().extensionSettings['cocktail-plus'].autoRefreshCharactersAfterAsyncMiss === true
      const result = await readCatalog(operation, syncNative)
      if (syncNative) applyCharacters(result.cards)
      return Response.json(operation === 'characters' ? result.cards : operation === 'version' ? result.hostVersion : result)
    } catch (error) { return Response.json({error:String(error.message || error)}, {status:400}) }
  }
}

// Adapt the original drawer and its controls. Reuse the installed version's
// save, probe, warm, clear and cache table implementations; omit operations
// that require ST's server installer, shared settings files or Service Worker.
function plusEntry(source) {
  const ast=parse(source,{ecmaVersion:'latest',sourceType:'module'})
  const keep = new Set(('EXTENSION_NAME DISPLAY_NAME API_PREFIX ROOT_ID DRAWER_ID getCtx saveSettings getRequestHeaders DEFAULT_LOCAL_SETTINGS '+
    'ensureLocalSettings updateLocalBool postJson warm clearCache getHost ensurePanelShell checkbox fmtAge renderCacheTable').split(' '))
  const pieces = []
  for (const node of ast.body) {
    const name=node.id?.name || node.declarations?.[0]?.id?.name
    if (keep.delete(name)) pieces.push(source.slice(node.start,node.end))
    if (name === 'renderPanel') {
      const original=source.slice(node.start,node.end)
      const lines=original.split('\n')
      const controls=lines.filter(line=>/id="cp_(refresh|warm_wait|clear)"/.test(line)).map(line=>line.replace(/ \$\{.*?\}/,''))
      const settings=lines.filter(line=>/checkbox\("cp_(auto_warm|auto_refresh_chars)"/.test(line))
      if (controls.length!==3 || settings.length!==2) throw Error('鸡尾酒+ 面板接口发生变化')
      pieces.push(`function renderPanel() {
        const root=ensurePanelShell(), s=ensureLocalSettings();
        if (!root) throw Error("扩展设置面板不可用");
        root.innerHTML=\`<p>DSH 角色库 · 当前扩展的服务端缓存 · 兼容接口 ${cocktailCatalogVersion}</p>
          <div class="cp-actions">${controls.join('\n')}
          <button id="cp_characters" class="menu_button">查看角色列表</button></div>
          <div class="cp-grid">${settings.join('\n').replace('ASYNC-MISS 后缓存就绪自动刷新角色列表','预热后同步游玩选卡器和人物卡库')}</div>
          <p role="status"></p><div class="cp-section"><b>缓存状态</b>\${renderCacheTable()}</div><ul></ul>\`;
        root.querySelector('[role=status]').textContent=notice;
        for (const character of displayed) {
          const li=document.createElement('li');
          li.textContent=character.name+(character.current?'（当前角色）':'');
          root.querySelector('ul').appendChild(li);
        }
        bindPanelEvents(root);
        if(busy)for(const button of root.querySelectorAll('button'))button.disabled=true;
      }`)
    }
  }
  if (keep.size) throw Error('鸡尾酒+ 缺少面板所需接口')
  pieces.push(`
    const state={backend:null,localSettings:{...DEFAULT_LOCAL_SETTINGS}};
    let notice='',displayed=[],busy=false;
    const fetch=(${createCocktailTransport.toString()})((op,sync)=>getCtx().readDshCharacterCatalog(op,sync),rows=>getCtx().syncDshCharacterCatalog(rows));
    async function refreshStatus(){state.backend=await postJson(API_PREFIX+'/status')}
    async function run(action) {
      if(busy)return;
      busy=true;renderPanel();
      try { await action() } catch(error){notice=String(error.message||error)}
      finally {busy=false; renderPanel()}
    }
    function bindPanelEvents(root) {
      const on=(id,action)=>root.querySelector('#'+id).addEventListener('click',()=>run(action));
      on('cp_refresh',async()=>{await refreshStatus();notice='已刷新缓存状态'});
      on('cp_warm_wait',async()=>{
        await warm(true);
        const response=await fetch(API_PREFIX+'/fast/version',{method:'GET'});
        const version=await response.json();
        if(!response.ok)throw Error(version.error);
        await refreshStatus();displayed=[];notice='角色库预热完成 · '+version.agent+' '+version.pkgVersion;
      });
      on('cp_clear',async()=>{await clearCache();displayed=[];notice='已清空当前扩展的服务端缓存'});
      on('cp_characters',async()=>{
        const rows=await postJson(API_PREFIX+'/fast/characters-all');
        getCtx().syncDshCharacterCatalog(rows);
        displayed=rows;notice='角色库共 '+rows.length+' 张卡';await refreshStatus();
      });
      for (const [id,key] of [['cp_auto_warm','autoWarm'],['cp_auto_refresh_chars','autoRefreshCharactersAfterAsyncMiss']]) {
        const input=root.querySelector('#'+id);
        input.addEventListener('change',()=>updateLocalBool(key,input.checked));
      }
    }
    ensureLocalSettings();
    await run(async()=>{state.backend=await postJson(API_PREFIX+'/probe')});
    if(state.backend?.ok && state.localSettings.autoWarm)void run(()=>warm(false));
  `)
  return pieces.join('\n')
}

export function projectCocktailEntry(source) {
  if (!source.includes('cocktail-plus')) return null
  const normalized=source.replaceAll('\r\n','\n')
  const hash=createHash('sha256').update(normalized).digest('hex')
  if (hash===baseHash) {
    const imports=normalized.split('\n').filter(line=>/^import '\.\/(core\/panel|modules\/(chat-render-optimizer|ui-animation-optimizer))\.js';$/.test(line))
    if(imports.length!==3)throw Error('鸡尾酒缺少原版面板或界面模块')
    return {kind:'cocktail',source:imports.join('\n'),message:'鸡尾酒支持游玩正文分页与代码块折叠，以及本窗口的动画设置。原酒馆启动、全局拖拽与系统安装需要原版环境。'}
  }
  if (hash===plusHash) return {kind:'cocktail-plus',source:plusEntry(normalized),message:'鸡尾酒+ 支持角色库预热、读取、同步原生选卡器与卡库、清除当前扩展的服务端缓存。系统安装、全站缓存、日志及源文件补丁需要原版服务。'}
  return null
}
