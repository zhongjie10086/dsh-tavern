// Runs in the existing script-owned frame. Original imports are real ESM live
// bindings; host authority still comes from the frame transport, never manifest data.
function installTavernGithubExtensionHost(win, {call, context, createCocktailChatView}) {
  let sync = () => {};
  // ST connection profiles expose a selection, never the host connection or its credentials.
  const hostProfile = Object.freeze({id:'dsh-current-chat',name:'DSH 当前会话连接',api:'openai',mode:'cc'});
  const connectionManager = Object.freeze({
    getSupportedProfiles: () => [{...hostProfile}],
    getProfile(id) {
      if (id !== hostProfile.id) throw Error('未知的会话连接配置');
      return {...hostProfile};
    },
    async sendRequest(id,messages,maxTokens,options={},overrides={}) {
      if (id !== hostProfile.id) throw Error('未知的会话连接配置');
      const body = {messages:typeof messages==='string'?[{role:'user',content:messages}]:messages,stream:options.stream===true};
      if(maxTokens!==undefined && maxTokens!==null)body.max_tokens=maxTokens;
      for(const [key,value] of Object.entries(overrides)) {
        if(!['temperature','max_tokens','top_p','top_k','frequency_penalty','presence_penalty','reasoning_effort'].includes(key))throw Error('当前会话连接不支持覆盖参数：'+key);
        body[key]=value;
      }
      const response=await win.__dshStGenerateRequest(body,options.signal,{main:true});
      if(!body.stream){
        const result=await response.json();
        if (options.extractData === false) return result;
        return {content:result.choices[0].message.content,reasoning:''};
      }
      return async function* () {
        const reader=response.body.getReader(), decoder=new win.TextDecoder();
        let pending='',text='',complete=false;
        try {
          while(!complete) {
            const {done,value}=await reader.read();
            pending+=decoder.decode(value,{stream:!done});
            const events=pending.split('\n');
            pending=events.pop();
            if(done && pending)events.push(pending);
            for(const line of events) {
              if(!line.startsWith('data:'))continue;
              const data=line.slice(5).trim();
              if(data==='[DONE]')continue;
              const addition=JSON.parse(data).choices?.[0]?.delta?.content;
              if(typeof addition==='string' && addition){text+=addition;yield {text};}
            }
            if(done)complete=true;
          }
        } finally {
          if(!complete)await reader.cancel();
          reader.releaseLock();
        }
      };
    }
  });
  win.__dshSyncGithubExtension = () => sync();
  win.__dshInstallGithubExtension = async function (input) {
    const owner = win.getScriptId(), doc = win.document, st = win.SillyTavern.getContext();
    await win.__dshTavernComposerReady;
    const graph=input.graph;
    const assetUrl=path=>{const row=graph?.assets[path];if(!row)throw Error('扩展资源未打包：'+path);return 'data:'+row.type+';base64,'+row.base64};
    function cssText(path,parents=new Set()){
      if(parents.has(path))return '';const row=graph.styles[path];if(!row)throw Error('扩展样式未打包：'+path);
      const stack=new Set(parents).add(path);let text=row.source;
      for(const ref of row.refs.slice().reverse()){const url=ref.kind==='css'?'data:text/css;charset=utf-8,'+encodeURIComponent(cssText(ref.path,stack)):assetUrl(ref.path);text=text.slice(0,ref.start)+(ref.form==='import'?'@import '+JSON.stringify(url):'url('+JSON.stringify(url)+')')+text.slice(ref.end)}
      return text;
    }
    await win.__dshInstallExtensionHost({...input,style:graph?.css?cssText(graph.css):input.style});
    const copy = value => JSON.parse(JSON.stringify(value));
    const report = error => { win.toastr.error(error.message); throw error; };
    // ST extensions write extra.choice. Host-owned extra also contains history
    // semantics, so persist extension extras in the normal plugin-data namespace.
    const messageViews = new WeakMap();
    function messageView(message) {
      if(messageViews.has(message))return messageViews.get(message);
      const ownExtra=()=>message.dshFrontendExtensions?.[owner] || {};
      const extras=new Proxy(Object.create(null),{
        get:(_,key)=>Object.hasOwn(ownExtra(),key)?ownExtra()[key]:message.extra?.[key],
        set:(_,key,value)=>{message.dshFrontendExtensions ||= {};message.dshFrontendExtensions[owner] ||= {};Object.defineProperty(ownExtra(),key,{value,enumerable:true,configurable:true,writable:true});return true;},
        ownKeys:()=>[...new Set([...Object.keys(message.extra || {}),...Object.keys(ownExtra())])],
        getOwnPropertyDescriptor:(_,key)=>Object.hasOwn(ownExtra(),key)||Object.hasOwn(message.extra || {},key)?{value:extras[key],enumerable:true,configurable:true,writable:true}:undefined
      });
      let agentDisplay;
      const agent = input.rubyAgent && message.extra?.ruby_agent === true;
      const view=new Proxy(message,{get:(target,key)=>key==='extra'?extras:agent&&key==='mes'&&agentDisplay!==undefined?agentDisplay:agent&&key==='is_user'?message.extra.ruby_agent_role==='user':target[key],set:(target,key,value)=>{if(agent&&key==='mes'){agentDisplay=value;return true}if(key==='extra'){for(const [k,v]of Object.entries(value || {}))extras[k]=v;}else target[key]=value;return true;}});
      messageViews.set(message,view);return view;
    }
    const settings = () => st.extensionSettings[owner] || {};
    const regexes = scope => (context().regexScripts?.[scope] || []).map(row=>({...copy(row),scriptName:row.scriptName || row.name || '',disabled:row.disabled === true || row.enabled === false}));
    const extension_settings = new Proxy(Object.create(null), {
      get: (_, key) => key === owner ? settings() : key === 'regex' ? regexes('global') : settings()[key],
      set: (_, key, value) => { if(key===owner){st.extensionSettings[owner]=value;return true}if (!Object.hasOwn(st.extensionSettings,owner)) st.extensionSettings[owner] = {}; Object.defineProperty(settings(),key,{value,enumerable:true,configurable:true,writable:true}); return true; },
      ownKeys: () => Reflect.ownKeys(settings()),
      getOwnPropertyDescriptor: (_, key) => Object.hasOwn(settings(),key) ? {value:settings()[key],enumerable:true,configurable:true,writable:true} : undefined,
      deleteProperty: (_, key) => { delete settings()[key]; return true; }
    });
    const agentChat = [];
    let pendingAgentRow = null, savingAgentRow = null;
    function chatView() {
      const rows = st.chat.map(messageView);
      if (!input.rubyAgent) return rows;
      if (pendingAgentRow && rows.length === pendingAgentRow.request.floor) rows.push(pendingAgentRow.message);
      if (rows.length !== agentChat.length || rows.some((row,i) => row !== agentChat[i])) agentChat.splice(0,agentChat.length,...rows);
      return agentChat;
    }
    if (input.rubyAgent) Object.defineProperty(agentChat,'push',{value(message){addAgentMessage(message);return Array.prototype.push.call(this,message)}});
    function addAgentMessage(message) {
      if (pendingAgentRow?.message === message) return;
      if (pendingAgentRow || st.chatMetadata.extensions?.RubyAnalyzer?.agent?.mode !== 'agent' || !message.is_system || message.extra?.ruby_agent !== true) throw Error('无法接收本条写卡消息');
      pendingAgentRow = {message,request:{id:win.crypto.randomUUID(),chatId:context().chatId,floor:st.chat.length,
        role:message.extra.ruby_agent_role,text:message.extra.ruby_agent_source,name:message.extra.ruby_agent_name}};
    }
    async function saveAgentChat() {
      if (pendingAgentRow && !savingAgentRow) {
        const item = pendingAgentRow;
        savingAgentRow = win.createChatMessages([],{refresh:'none',rubyAgentMessage:item.request})
          .then(()=>{if (pendingAgentRow === item) pendingAgentRow=null;sync()})
          .finally(()=>{savingAgentRow=null});
      }
      if (savingAgentRow) await savingAgentRow;
      return st.saveChat();
    }
    const extensionContext=Object.create(st);
    let cocktailChat;
    if (graph?.cocktail==='cocktail') Object.defineProperties(extensionContext,{
      powerUserSettings:{value:{...st.powerUserSettings}},
      reloadCurrentChat:{value:()=>cocktailChat.render(true)},
      addOneMessage:{value:(message,options)=>cocktailChat.addOneMessage(message,options)}
    });
    if (graph?.cocktail==='cocktail-plus') {
      Object.defineProperties(extensionContext,{
        readDshCharacterCatalog:{value:(operation,sync)=>call('tavernFrontendCharacterCatalog',typeof operation==='string'?{operation,syncNative:sync===true}:{syncNative:operation===true})},
        syncDshCharacterCatalog:{value:rows=>{
          const active=st.characters[0];
          const others=rows.filter(row=>!active||!row.current).map(row=>({name:row.name,avatar:row.avatar,shallow:true}));
          characters.splice(0,characters.length,...(active?[active]:[]),...others);
        }}
      });
    }
    Object.defineProperties(extensionContext,{
      getContext:{value:()=>extensionContext,enumerable:true},
      getWorldInfoPrompt:{value:getWorldInfoPrompt,enumerable:true},ConnectionManagerRequestService:{value:connectionManager,enumerable:true},extensionSettings:{value:extension_settings,enumerable:true},
      characters:{get:()=>characters,enumerable:true},chat:{get:chatView,enumerable:true},
      ...(input.rubyAgent?{addOneMessage:{value:addAgentMessage},saveChat:{value:saveAgentChat}}:{}),
      getCharacterCardFields:{value:()=>copy(ch?.data||{}),enumerable:true},
      writeExtensionField:{value:async(id,field,value)=>{await st.writeExtensionField(id,field,value);if(ch){if(value===null)delete ch.data.extensions[field];else Object.defineProperty(ch.data.extensions,field,{value:copy(value),enumerable:true,writable:true,configurable:true})}return true},enumerable:true}
    });
    win.SillyTavern=Object.freeze(extensionContext);win.getContext=()=>extensionContext;
    // Expose the current character and its per-chat extension overlay. Automatic
    // bindings never rewrite the shared source card.
    const characters = st.characters;
    const ch = characters[0];
    if (ch) {
      ch.data ||= copy(ch);
      ch.data.extensions ||= {};
      ch.data.extensions.regex_scripts = regexes('character');
      if (!ch.data.extensions.choice && context().characterVariables?.[owner]?.choice) ch.data.extensions.choice = copy(context().characterVariables[owner].choice);
      ch.json_data = JSON.stringify({spec:'chara_card_v2',spec_version:'2.0',data:ch.data});
    }
    async function saveCharacter(data = ch?.data, avatar = ch?.avatar) {
      if (!ch || avatar !== ch.avatar || !data) throw Error('只能保存当前角色的扩展绑定');
      const strip=value=>{const result=copy(value);delete result.extensions;return result};
      const base=context().character?.data||context().character||{};
      if(JSON.stringify(strip(data))!==JSON.stringify(strip(base)))throw Error('自动角色保存仅修改本局扩展字段；正文等卡片字段请在角色编辑器修改');
      const before=st.characters[0]?.data?.extensions||{},next=data.extensions||{};
      for(const field of new Set([...Object.keys(before),...Object.keys(next)]))if(field!=='regex_scripts'&&JSON.stringify(before[field])!==JSON.stringify(next[field]))await extensionContext.writeExtensionField(0,field,Object.hasOwn(next,field)?next[field]:null);
      return {ok:true};
    }
    const worldInfoCache = new Map(), selected_world_info = win.getGlobalWorldbookNames();
    const charBooks = win.getCharWorldbookNames();
    for (const name of charBooks.additional || []) if (!selected_world_info.includes(name)) selected_world_info.push(name);
    if (ch && charBooks.primary) ch.data.extensions.world = charBooks.primary;
    async function loadWorldInfo(name) {
      if (!worldInfoCache.has(name)) worldInfoCache.set(name, await st.loadWorldInfo(name));
      return copy(worldInfoCache.get(name));
    }
    async function getWorldInfoPrompt(messages, maxContext) {
      const names = [...new Set([...selected_world_info,ch?.data.extensions.world,st.chatMetadata.world_info || win.getChatWorldbookName()].filter(Boolean))];
      const documents = [];
      for (const name of names) { await loadWorldInfo(name); documents.push(copy(worldInfoCache.get(name))); }
      return call('selectTavernFrontendWorldInfo',{input:{documents,messages,maxContext}});
    }
    if (input.rubyAgent) {
      const reads = new Map(), receiptField = '_dshRead_' + win.crypto.randomUUID();
      win.__dshRubyWorldInfo = async function(path, body) {
        const name = body?.name, bound = win.getCharWorldbookNames('current');
        if (!name || ![bound.primary,...bound.additional,...win.getGlobalWorldbookNames(),win.getChatWorldbookName('current')].includes(name)) throw Error('世界书不在当前角色和聊天的授权范围内');
        if (path === '/api/worldinfo/get') {
          const data = await st.loadWorldInfo(name), receipt = win.crypto.randomUUID();
          if (reads.size >= 16) reads.delete(reads.keys().next().value);
          reads.set(receipt,{name,data});
          return {...data,[receiptField]:receipt};
        }
        const document = body.data, receipt = document?.[receiptField], prior = reads.get(receipt);
        if (!prior || prior.name !== name) throw Error('保存前请重新读取当前世界书');
        delete document[receiptField];
        // Keep the object identity of the original read so the existing sparse
        // transport performs its per-entry CAS against that read.
        for (const key of Object.keys(prior.data)) if (!Object.hasOwn(document,key)) delete prior.data[key];
        for (const [key,value] of Object.entries(document)) Object.defineProperty(prior.data,key,{value,writable:true,enumerable:true,configurable:true});
        await st.saveWorldInfo(name,prior.data);
        reads.delete(receipt);
        worldInfoCache.delete(name);
        return {ok:true};
      };
    }
    const regex_placement = Object.freeze({MD_DISPLAY:0,USER_INPUT:1,AI_OUTPUT:2,SLASH_COMMAND:3,WORLD_INFO:5,REASONING:6});
    const t = (strings,...values) => Array.isArray(strings) ? strings.reduce((text,part,i)=>text+part+(i<values.length?values[i]:''),'') : String(strings);
    const moduleImports=Object.values(graph?.files||{}).flatMap(file=>file.imports||[]);
    const readsCompletionPresets=moduleImports.some(ref=>ref.kind==='builtin'&&ref.path==='scripts/openai.js')&&moduleImports.some(ref=>ref.kind==='builtin'&&ref.path==='scripts/preset-manager.js');
    let presetDocuments=new Map(),selectedPreset='';
    async function refreshCompletionPresets(){
      const result=await call('tavernHelperPresets',{command:{kind:'native-read-all',omitConnection:true}});
      presetDocuments=new Map(result.presets.map(p=>[p.name,p.document]));selectedPreset=result.catalog.loadedName;
    }
    if(readsCompletionPresets){
      await refreshCompletionPresets();
      if(st.eventTypes.OAI_PRESET_CHANGED_AFTER)st.eventSource.makeFirst(st.eventTypes.OAI_PRESET_CHANGED_AFTER,refreshCompletionPresets);
    }
    function setExtensionPrompt(key,value,position,depth,scan=false,role=0,filter=null){
      const id=owner+':'+key;
      if(!value){win.uninjectPrompts([id]);return}
      const placement=({'-1':'none',0:'after_prompt',1:'in_chat',2:'before_prompt'})[position],speaker=['system','user','assistant'][role];
      if(!placement||!speaker||filter!=null)throw Error('扩展提示词位置、角色或过滤器暂不支持');
      win.injectPrompts([{id,content:String(value),position:placement,depth,role:speaker,should_scan:scan}]);
    }
    const readyLibraries=new Map(), compiledTemplates=new Map();
    function library(name, file){
      if(readyLibraries.has(name))return readyLibraries.get(name);
      const pending=new Promise((resolve,reject)=>{
        const script=doc.createElement('script'),path='/api/dsh-tavern/vendor/runtime-assets/'+file;
        script.src=win.__dshTavernPackagedUrl?.(path)||path;
        script.onload=()=>{script.remove();win[name]?resolve(win[name]):reject(Error('扩展模板依赖未初始化：'+name))};
        script.onerror=()=>{script.remove();reject(Error('扩展模板依赖加载失败：'+name))};
        doc.head.appendChild(script);
      });
      readyLibraries.set(name,pending);
      pending.catch(()=>readyLibraries.delete(name));
      return pending;
    }
    const purifier=()=>library('DOMPurify','dompurify/purify.min.js');
    const handlebars=()=>library('Handlebars','handlebars/handlebars.min.js');
    if(moduleImports.some(ref=>ref.kind==='builtin'&&ref.path==='lib.js'))await Promise.all([purifier(),handlebars()]);
    async function renderExtensionTemplateAsync(_extension,name,data={},sanitize=true){
      const asset=graph?.assets?.[name+'.html'];
      if(!/^[\w-]+$/.test(name)||asset?.type!=='text/html')throw Error('扩展模板未打包：'+name);
      if(!compiledTemplates.has(name)){
        const html=new TextDecoder().decode(Uint8Array.from(win.atob(asset.base64),char=>char.charCodeAt(0)));
        compiledTemplates.set(name,html.includes('{{')?(await handlebars()).compile(html):()=>html);
      }
      const html=compiledTemplates.get(name)(data);
      return sanitize?(await purifier()).sanitize(html):html;
    }
    const shared = {
      get DOMPurify(){return win.DOMPurify},get Handlebars(){return win.Handlebars},
      characters, get chat_metadata(){return st.chatMetadata;}, get chat(){return chatView();}, this_chid:st.characterId,
      saveSettingsDebounced:() => st.saveSettingsDebounced().catch(report),
      saveCharacterDebounced:() => saveCharacter().catch(report),
      saveMetadataDebounced:() => st.saveMetadataDebounced().catch(report),
      saveChatDebounced:() => st.saveChat().catch(report),
      substituteParams:value=>win.substitudeMacros(String(value)),
      sendTextareaMessage:async()=>{await win.__dshTavernComposerReady;doc.getElementById('send_but').click();},
      eventSource:st.eventSource,event_types:st.eventTypes,extension_settings,getContext:()=>extensionContext,renderExtensionTemplateAsync,
      SlashCommand:win.SlashCommand,SlashCommandArgument:win.SlashCommandArgument,SlashCommandNamedArgument:win.SlashCommandNamedArgument,SlashCommandParser:win.SlashCommandParser,ARGUMENT_TYPE:win.ARGUMENT_TYPE,
      isTrueBoolean:value=>['on','true','1'].includes(String(value).trim().toLowerCase()),
      setExtensionPrompt,extension_prompt_roles:Object.freeze({SYSTEM:0,USER:1,ASSISTANT:2}),extension_prompt_types:Object.freeze({NONE:-1,IN_PROMPT:0,IN_CHAT:1,BEFORE_PROMPT:2}),
      promptManager:{configuration:{promptOrder:{strategy:'global'}}},
      world_names:win.getWorldbookNames(),selected_world_info,METADATA_KEY:'world_info',worldInfoCache,loadWorldInfo,getWorldInfoPrompt,
      regex_placement,getRegexedString:(text,placement,options={})=>win.formatAsTavernRegexedString(text,({1:'user_input',2:'ai_output',3:'slash_command',5:'world_info',6:'reasoning'})[placement] || 'ai_output',options.isMarkdown?'display':'prompt',options),
      uuidv4:()=>win.crypto.randomUUID(),power_user:{...st.powerUserSettings,persona_description:context().personaDescription || ''},t,
      getPresetManager:()=>({getAllPresets:()=>[...presetDocuments.keys()],getSelectedPresetName:()=>selectedPreset,
        getCompletionPresetByName:name=>presetDocuments.has(name)?copy(presetDocuments.get(name)):undefined,
        readPresetExtensionField:({path})=>{if(path!=='regex_scripts')throw Error('此扩展接口仅支持当前预设正则');return regexes('preset');}})
    };
    // A visible copy of the authenticated composer uses the same controls and CAS.
    const chatRoot = doc.createElement('div');chatRoot.id='chat';doc.body.appendChild(chatRoot);
    const controls = doc.querySelector('[data-dsh-script-composer]');
    if (controls) { controls.id='send_form';controls.hidden=false;const area=doc.getElementById('send_textarea');area.placeholder='当前会话输入框';area.setAttribute('aria-label','当前会话输入框');const right=doc.createElement('div');right.id='rightSendForm';right.appendChild(doc.getElementById('send_but'));controls.appendChild(right);right.firstChild.textContent='发送到当前会话'; }
    const style=doc.createElement('style');style.textContent='#chat{padding:12px}#send_form{padding:12px;display:flex;gap:8px}#send_textarea{flex:1;min-height:70px;background:#171d21;color:inherit}#chat>.dsh-choice-context{white-space:pre-wrap;opacity:.75;margin-bottom:10px}';doc.head.appendChild(style);
    const last = doc.createElement('div');last.className='mes last_mes dsh-choice-context';chatRoot.appendChild(last);
    const agentRows = new Map();
    function renderAgentMessages(){
      if (!input.rubyAgent) return;
      const visible = new Set();
      st.chat.forEach((message,i)=>{
        if (!message.extra?.ruby_agent) return;
        visible.add(i);
        let row = agentRows.get(i);
        if (!row) {
          row = doc.createElement('div');row.className='mes';row.setAttribute('mesid',String(i));
          const label=doc.createElement('strong');label.className='name_text';row.appendChild(label);
          const text=doc.createElement('div');text.className='mes_text';row.appendChild(text);chatRoot.appendChild(row);agentRows.set(i,row);
        }
        const source=String(message.extra.ruby_agent_source||'');
        if (row._rubySource!==source) {row.lastChild.textContent=source;row._rubySource=source}
        row.firstChild.textContent=message.extra.ruby_agent_name||'Ruby Agent';
      });
      for (const [i,row] of agentRows) if (!visible.has(i)) {row.remove();agentRows.delete(i)}
    }
    const updaters=[];
    sync = () => { renderAgentMessages();for (const update of updaters) update();const message=st.chat.findLast(m=>!m.is_user&&!m.is_system);last.textContent=String(message?.mes || '').slice(-2000); };
    if(graph?.cocktail){
      style.textContent+='\n#send_form,#world_info_sort_order{display:none}';
      if(graph.cocktail==='cocktail-plus')chatRoot.hidden=true;
      const headerSelector='#cocktail_drawer > .inline-drawer-toggle,#cocktail-plus-drawer > .inline-drawer-toggle';
      // The original base optimizer handles enabled drawers in capture phase.
      // Its disabled state and the Plus drawer use the ordinary ST toggle.
      doc.addEventListener('click',event=>{
        const header=event.target.closest?.(headerSelector);
        if(!header||event.defaultPrevented)return;
        const body=header.nextElementSibling;
        const expand=win.getComputedStyle(body).display==='none';
        body.style.display=expand?'block':'none';
        header.setAttribute('aria-expanded',String(expand));
      });
      doc.addEventListener('keydown',event=>{
        if(event.target.matches?.(headerSelector)&&['Enter',' '].includes(event.key)){
          event.preventDefault();event.target.click();
        }
      });
    }
    if(graph?.cocktail==='cocktail'){
      last.remove();
      const description=doc.createElement('p');
      description.textContent='首屏条数、加载批量和代码块折叠会应用到当前游玩正文。正文分页保留完整的一轮对话；在本窗口可点“应用并重载聊天”查看分页。抽屉动画只作用于本窗口。';
      doc.getElementById('extensions_settings2').prepend(description);
      style.textContent+='\n#chat{max-height:55vh;overflow:auto}.cocktail-panel-desc,#cocktail_settings_root .cocktail-help{display:none}';
      for(const id of ['st_cro_disableCodeHighlight','st_cro_swipeGuardEnabled','st_cro_swipeGuardMinDxPx','st_cro_swipeGuardDxDyRatio','st_uao_enableWorldInfoContentVisibility','st_uao_optimizeTopDrawers']){
        style.textContent+='#cocktail_settings_root label:has(#'+id+'){display:none}';
      }
      cocktailChat=createCocktailChatView(chatRoot,()=>st.chat,extensionContext.powerUserSettings);
      sync=()=>{for(const update of updaters)update();cocktailChat.render()};
    }
    // Build only the enumerated export names supplied by the importer; no source
    // string is evaluated while constructing the compatibility modules.
    const registry = '__dshStModules_' + win.crypto.randomUUID().replaceAll('-','');
    win[registry] = {shared,updaters};
    const urls = new Map();
    const dispose=()=>{for(const url of urls.values())URL.revokeObjectURL(url);delete win[registry]};
    win.addEventListener('pagehide',dispose,{once:true});
    try {
      for (const [path,names] of Object.entries(input.modules)) {
        if (names.some(name=>!/^\w+$/.test(name) || !(name in shared))) throw Error('未知扩展模块接口');
        const source='const bridge=window['+JSON.stringify(registry)+'];\n'+names.map(name=>'export let '+name+'=bridge.shared.'+name+';').join('\n')+'\nbridge.updaters.push(()=>{'+names.map(name=>name+'=bridge.shared.'+name+';').join('')+'});';
        urls.set(path,URL.createObjectURL(new Blob([source],{type:'text/javascript'})));
      }
      let url;
      if(graph){
        const prefix='https://dsh-extension.invalid/'+registry+'/',canonical=path=>prefix+'repository/'+path;
        const imports={};for(const [path,value]of urls)imports[prefix+'host/'+path]=value;
        win[registry].importModule=async(specifier,from)=>{
          const target=new URL(String(specifier),canonical(from)),path=target.href.startsWith(prefix+'repository/')?target.href.slice((prefix+'repository/').length):'';
          if(!Object.hasOwn(graph.files,path))throw Error('扩展动态模块未预加载：'+String(specifier)+'（来源 '+from+'，提交 '+input.commit+'）。请在脚本管理重新导入以重试；若仍失败，导出诊断。');
          return import(canonical(path));
        };
        for(const [path,row]of Object.entries(graph.files)){
          let source=row.source;
          for(const edit of row.edits.slice().reverse()){
            const value=edit.kind==='module'?JSON.stringify(canonical(edit.path)):edit.kind==='builtin'?JSON.stringify(prefix+'host/'+edit.path):edit.kind==='base'?JSON.stringify(new URL(path,input.base).href):edit.kind==='asset'?JSON.stringify(assetUrl(edit.path)):'window['+JSON.stringify(registry)+'].importModule('+edit.expression+','+JSON.stringify(path)+')';
            source=source.slice(0,edit.start)+value+source.slice(edit.end);
          }
          if(row.type!=='json')source+='\n//# sourceURL='+new URL(path,input.base).href;
          const objectUrl=URL.createObjectURL(new Blob([source],{type:row.type==='json'?'application/json':'text/javascript'}));urls.set('repository:'+path,objectUrl);imports[canonical(path)]=objectUrl;
        }
        const map=doc.createElement('script');map.type='importmap';map.textContent=JSON.stringify({imports});doc.head.appendChild(map);url=canonical(graph.entry);
      }else{
        let source=input.source;for(const item of input.imports.slice().reverse()){if(!urls.has(item.path))throw Error('扩展模块未登记');source=source.slice(0,item.start)+JSON.stringify(urls.get(item.path))+source.slice(item.end)}
        url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));urls.set('entry',url);
      }
      const oldFetch=win.fetch.bind(win);
      win.fetch=async function(resource,init={}) {
        const url=new URL(typeof resource==='string'?resource:resource.url,doc.baseURI);
        if(url.origin===new URL(doc.baseURI).origin&&url.pathname==='/api/characters/edit'&&init.body instanceof win.FormData) {
          try { const result=await saveCharacter(JSON.parse(init.body.get('json_data')).data,init.body.get('avatar_url'));return new win.Response(JSON.stringify(result),{headers:{'content-type':'application/json'}}); }
          catch(error){return new win.Response(JSON.stringify({error:error.message}),{status:409});}
        }
        return oldFetch(resource,init);
      };
      // Upstream auto-imports the tagged translator as a global in Vue templates.
      win.t=t;
      sync();await import(url);
      await new Promise(resolve=>win.$(resolve));
      if(cocktailChat)cocktailChat.render(true);
      if(graph?.cocktail){
        const header=doc.querySelector('#cocktail_drawer > .inline-drawer-toggle,#cocktail-plus-drawer > .inline-drawer-toggle');
        if(header){header.tabIndex=0;header.setAttribute('role','button');header.setAttribute('aria-label',input.name)}
      }
      // Choice 1.4.0 initializes chat_metadata.choice without requesting a save.
      // ST's shared metadata can ride another extension's save; this isolated
      // realm must acknowledge its own initialization before becoming ready.
      // The retained import predates base in the payload; only its verified
      // commit may use that legacy shape, and an explicit base must still match.
      if(owner==='github-888fb00e33c22f474d28924b'&&input.id===owner&&input.name==='Choice'&&input.version==='1.4.0'&&input.commit==='d0b472528beb8d70855965fe4778da44268c9ac4'&&(input.base===undefined||input.base==='https://raw.githubusercontent.com/Junwu-Git/choice/'+input.commit+'/'))await st.saveMetadata();
      if(!win.__dshOriginalExtensionState.retired)win.__dshOriginalExtensionState.ready=true;
    } catch(error) {dispose();win.__dshOriginalExtensionState.error=String(error.message||error);win.__dshOriginalExtensionState.phase='module-load';throw error;}
    // Keep module URLs alive for delayed import() and lazy UI code; the frame
    // owns them and releases them on pagehide, including normal script reloads.
  };
}
