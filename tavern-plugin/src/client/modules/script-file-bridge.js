function installTavernFileBridge(win, call) {
  const originalFetch = win.fetch.bind(win);
  const response = value => new win.Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
  const pending = new Set();
  const request = operation => { const task = call('tavernScriptFiles', { operation }); pending.add(task); task.finally(() => pending.delete(task)).catch(() => {}); return task; };
  win.__dshTavernFilesReady = async () => { do { await Promise.allSettled([...pending]); await new Promise(resolve => win.setTimeout(resolve, 100)); } while (pending.size); };
  function filename(path) {
    // Use the existing per-script virtual file store for Helper file access.
    const name = String(path).replace(/^\/?users?\/files\//, '');
    if (!name || /[\\/]/.test(name) || name === '.' || name === '..') throw Error('脚本文件名无效');
    return name;
  }
  function filePath(name) { return '/user/files/' + encodeURIComponent(filename(name)); }
  win.getTavernFile = async name => {
    const found = await request({ kind: 'read', path: filePath(name) });
    if (found.missing) return new win.Response('文件不存在', {status:404});
    const data = Uint8Array.from(win.atob(found.data), c => c.charCodeAt(0));
    return new win.Response(data);
  };
  win.uploadTavernFile = async (path, data) => {
    const name = filename(path);
    if (typeof data !== 'string') throw TypeError('脚本文件需要 base64 字符串');
    win.atob(data);
    const saved = await request({ kind:'write', name, data });
    return saved.path.split('/').at(-1);
  };
  win.deleteTavernFile = async name => (await request({ kind:'delete', path:filePath(name), ifExists:true })).success;
  win.__dshApplyMainConnection=async(settings,secretId)=>{const prior=(await call('tavernHelperIzumiConnection',{command:{kind:'read'}})).config;return call('tavernHelperIzumiConnection',{command:{kind:'save',config:{...prior,apiUrl:settings.custom_url,model:settings.custom_model,postProcessing:settings.custom_prompt_post_processing||'',includeBody:settings.custom_include_body||'',excludeBody:settings.custom_exclude_body||'',includeHeaders:settings.custom_include_headers||'',secretId}}})};
  // Fetch is a protocol adapter within this authenticated frame. Keep native
  // world-info read identities across JSON serialization, scoped to this owner.
  const reads = new Map();
  let receiptField;
  async function worldInfo(path,body) {
    const st=win.SillyTavern.getContext(), name=body?.name, bound=win.getCharWorldbookNames('current');
    if (!name || ![bound.primary,...bound.additional,...win.getGlobalWorldbookNames(),win.getChatWorldbookName('current')].includes(name)) throw Error('世界书不在当前角色和聊天的授权范围内');
    const owner=win.getScriptId();
    if(path==='/api/worldinfo/get'){
      const data=await st.loadWorldInfo(name), receipt=win.crypto.randomUUID();
      receiptField ||= '_dshRead_'+win.crypto.randomUUID();
      if(reads.size>=16)reads.delete(reads.keys().next().value);
      reads.set(receipt,{owner,name,data});
      return {...data,[receiptField]:receipt};
    }
    const document=body.data, receipt=document?.[receiptField], prior=reads.get(receipt);
    if(!prior||prior.owner!==owner||prior.name!==name)throw Error('保存前请重新读取当前世界书');
    reads.delete(receipt);
    delete document[receiptField];
    for (const key of Object.keys(prior.data)) if (!Object.hasOwn(document,key)) delete prior.data[key];
    Object.defineProperties(prior.data,Object.getOwnPropertyDescriptors(document));
    await st.saveWorldInfo(name,prior.data);
    return {ok:true};
  }
  const failure = (error,status=400) => new win.Response(JSON.stringify({error:String(error.message)}),{status,headers:{'content-type':'application/json'}});
  win.fetch = async function (input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url || String(input), win.document.baseURI);
    const local = url.origin === new URL(win.document.baseURI).origin;
    if(local && /^\/api\/(?:worldinfo|characters|chats|groups|settings|presets|files|images|secrets|backends\/chat-completions)\//.test(url.pathname)){
      if(win.Request && input instanceof win.Request){
        const req=new win.Request(input.clone(),init);
        req.signal.throwIfAborted();
        init={...init,method:req.method,signal:req.signal,body:req.headers.get('content-type')?.includes('multipart/form-data')?await req.formData():await req.text()};
      }
      init.signal?.throwIfAborted();
      if(url.pathname==='/api/characters/edit'&&win.FormData&&init.body instanceof win.FormData&&win.__dshStSaveCharacter){
        if(String(init.method).toUpperCase()!=='POST')return failure(Error('角色保存必须使用 POST'),405);
        try {return response(await win.__dshStSaveCharacter(JSON.parse(init.body.get('json_data')).data,init.body.get('avatar_url')));}
        catch(error){return failure(error,409);}
      }
      if(url.pathname==='/api/characters/get'){
        const body=JSON.parse(init.body||'{}'), current=win.SillyTavern.getContext().characters[0];
        if(!current||body.avatar_url&&body.avatar_url!==current.avatar)return failure(Error('只能读取当前角色'),403);
        return response(current);
      }
      if(['/api/worldinfo/get','/api/worldinfo/edit'].includes(url.pathname)){
        if(String(init.method).toUpperCase()!=='POST'||typeof init.body!=='string')return failure(Error('世界书请求需要 JSON POST'),405);
        try {return response(await worldInfo(url.pathname,JSON.parse(init.body)));}
        catch(error){if(error.name==='AbortError')throw error;return failure(error,409);}
      }
      if(url.pathname.startsWith('/api/worldinfo/'))return failure(Error('此世界书操作暂不支持'),501);
      if(['/api/secrets/view','/api/secrets/find'].includes(url.pathname))return failure(Error('脚本不可读取明文凭据'),403);
    }
    if(local&&['/api/search/searxng','/api/search/visit'].includes(url.pathname)&&typeof win.__dshSpWebFetch==='function')return win.__dshSpWebFetch(url.pathname,init);
    if(local&&url.pathname==='/api/backends/chat-completions/generate') {
      try {
        if(String(init.method||'GET').toUpperCase()!=='POST'||typeof init.body!=='string')throw Error('模型请求必须使用 JSON POST');
        const body=JSON.parse(init.body),source=body?.chat_completion_source;
        // A native host connection has no separately configured endpoint or
        // credentials. Explicit and incomplete custom connections must still
        // reach the independent-API validator rather than use the main model.
        const independent=['reverse_proxy','proxy_password','custom_url','custom_include_headers','api_key','apiKey','api_url','base_url','baseURL','headers','authorization','azure_base_url'];
        const main=body&&typeof body==='object'&&!Array.isArray(body)&&(source===undefined||source==='')&&!independent.some(key=>Object.prototype.hasOwnProperty.call(body,key));
        return await win.__dshStGenerateRequest(body,init.signal,{main:!!main});
      }
      catch(error){if(error.name==='AbortError')throw error;return new win.Response(JSON.stringify({error:error.message}),{status:400,headers:{'content-type':'application/json'}});}
    }
    // Upstream galleries fetch the stored ST path when exporting, not the displayed img URL.
    if (local && /^\/user\/images\/unified-statusbar\/[^/]+$/.test(url.pathname)) {
      url.pathname = url.pathname.replace('/user/images/unified-statusbar/', '/api/dsh-tavern/script-images/');
      const redirected = win.Request && input instanceof win.Request ? new win.Request(url.href, input) : url.href;
      return originalFetch(redirected, init);
    }
    if(local&&['/api/settings/get','/api/presets/save','/api/presets/delete'].includes(url.pathname)){try{const body=JSON.parse(typeof init.body==='string'?init.body:'{}');return response(await win.__dshNativePresetRequest(url.pathname,body))}catch(error){return new win.Response(JSON.stringify({error:error.message}),{status:409,headers:{'content-type':'application/json'}})}}
    const body = local && (/^\/api\/(files|secrets|chats|characters|groups|images)\//.test(url.pathname)) && typeof init.body === 'string' ? JSON.parse(init.body || '{}') : {};
    if(local&&/^\/api\/(chats|characters|groups)\//.test(url.pathname)){try{return response((await call('tavernHelperChatFiles',{operation:{path:url.pathname,body}})).value)}catch(error){return new win.Response(JSON.stringify({error:String(error.message)}),{status:400,headers:{'content-type':'application/json'}})}}
    if(local&&['/api/images/upload','/api/images/delete'].includes(url.pathname)){try{return response(await call('tavernScriptImages',{operation:{...body,kind:url.pathname.endsWith('/upload')?'upload':'delete'}}))}catch(error){return new win.Response(JSON.stringify({error:error.message}),{status:400})}}
    if(local&&url.pathname==='/api/secrets/write'){const r=await call('tavernHelperIzumiConnection',{command:{kind:'secret',value:body.value,label:body.label}});return response(r);}
    if(local&&url.pathname==='/api/secrets/delete')return response(await call('tavernHelperIzumiConnection',{command:{kind:'delete-secret',id:body.id}}));
    if(local&&url.pathname==='/api/secrets/read')return response(await call('tavernHelperIzumiConnection',{command:{kind:'secrets'}}));
    if (local && url.pathname === '/api/files/upload') return response(await request({ kind: 'write', name: body.name, data: body.data }));
    if (local && url.pathname === '/api/files/verify') return response(await request({ kind: 'verify', paths: body.urls }));
    if (local && url.pathname === '/api/files/delete') return response(await request({ kind: 'delete', path: body.path }));
    if (local && /^\/user\/files\/[^/]+$/.test(url.pathname)) {
      try {
        const result = await request({ kind: 'read', path: url.pathname });
        if (result.missing) return new win.Response('文件不存在', { status: 404 });
        const bytes = Uint8Array.from(win.atob(result.data), char => char.charCodeAt(0));
        return new win.Response(bytes, { status: 200, headers: { 'content-type': 'application/json' } });
      } catch (error) { return new win.Response(String(error.message), { status: 404 }); }
    }
    return originalFetch(input, init);
  };
  return () => { win.fetch = originalFetch; };
}
