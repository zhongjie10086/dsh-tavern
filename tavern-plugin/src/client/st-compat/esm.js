function installTavernStModules(win, catalog) {
 const getContext=()=>win.SillyTavern.getContext();
 const shared={
   getContext,
   get characters(){return getContext().characters},
   get chat_metadata(){return getContext().chatMetadata},
   get this_chid(){return getContext().characterId},
   get name1(){return getContext().name1},
   get name2(){return getContext().name2},
   get chat(){return getContext().chat},
   get eventSource(){return getContext().eventSource},
   get event_types(){return getContext().eventTypes},
   get power_user(){return getContext().powerUserSettings},
   get extension_settings(){return getContext().extensionSettings},
   get world_names(){return win.getWorldbookNames()},
   get selected_world_info(){return win.getGlobalWorldbookNames()},
   get accountStorage(){return getContext().accountStorage},
   get extension_prompt_types(){return getContext().extensionPromptTypes},
   get extension_prompt_roles(){return getContext().extensionPromptRoles},
   METADATA_KEY:'world_info',
   saveChatConditional:(...args)=>getContext().saveChat(...args),
   sendTextareaMessage:async()=>{
     await win.__dshTavernComposerReady;
     if(!win.__dshSubmitTavernComposer)throw Error('当前脚本没有可用的聊天输入框');
     return win.__dshSubmitTavernComposer();
   },
   uuidv4:()=>win.crypto.randomUUID(),
   isTrueBoolean:value=>['on','true','1'].includes(String(value).trim().toLowerCase()),
   t:(strings,...values)=>Array.isArray(strings)?strings.reduce((text,part,i)=>text+part+(i<values.length?values[i]:''),''):String(strings)
 };
 for(const name of ['saveSettingsDebounced','saveChatDebounced','saveMetadataDebounced','getRequestHeaders','getCurrentChatId','getCharacterCardFields','setExtensionPrompt','loadWorldInfo','saveWorldInfo','writeExtensionField','getPresetManager','executeSlashCommands','executeSlashCommandsWithOptions','registerMacro','unregisterMacro','substituteParams']){
   shared[name]=(...args)=>getContext()[name](...args);
 }
 for(const name of ['SlashCommandParser','SlashCommand','SlashCommandArgument','SlashCommandNamedArgument','ARGUMENT_TYPE']){
   Object.defineProperty(shared,name,{enumerable:true,get:()=>win[name]});
 }
 // Native modules provide live bindings and lexical scope. Never evaluate
 // extension-provided source text while constructing the host exports.
 const moduleUrl=(registry,names)=>{
   if(!names.every(name=>/^[a-zA-Z_$][\w$]*$/.test(name)&&Object.hasOwn(win[registry].shared,name)))throw Error('未知扩展模块接口');
   const source='const bridge=window['+JSON.stringify(registry)+'];\n'+names.map(name=>'export let '+name+'=bridge.shared.'+name+';').join('\n')+'\nbridge.updaters.push(()=>{'+names.map(name=>name+'=bridge.shared.'+name+';').join('')+'});';
   return win.URL.createObjectURL(new win.Blob([source],{type:'text/javascript'}));
 };
 win.__dshStModules={shared,moduleUrl};
 if(!catalog||!win.document?.head)return;
 const registry='__dshStImports_'+win.crypto.randomUUID().replaceAll('-',''),updaters=[],imports={};
 win[registry]={shared,updaters};
 for(const [path,names] of Object.entries(catalog)){
   const url=moduleUrl(registry,names);
   imports[path]=imports['/'+path]=url;
 }
 const map=win.document.createElement('script');
 map.type='importmap';
 map.textContent=JSON.stringify({imports});
 win.document.head.appendChild(map);
 win.__dshSyncStModules=()=>{for(const update of updaters)update()};
 win.addEventListener('pagehide',()=>{
   for(const url of new Set(Object.values(imports)))win.URL.revokeObjectURL(url);
   delete win[registry];
   map.remove();
 },{once:true});
}
