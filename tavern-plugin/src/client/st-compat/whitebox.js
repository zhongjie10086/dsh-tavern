// Protocol adapted to the installed LittleWhiteBox task and streaming contracts.
// Unlike the optional UI, all execution is owned by an admitted Helper script.
function installTavernWhitebox(win,{currentScript,runAs,context,listenHost,stringHash,assertSlash,trusted}) {
 const st=win.SillyTavern.getContext();
 const active=new Map(),completed=new Map(),lastByOwner=new Map(),delivering=new Set();
 let disposed=false;
 const owner=()=>currentScript().id;
 const visible=record=>record?.owner===owner();
 const guard=(value,reason)=>{if(!value)throw Error(reason)};
 const asText=value=>value==null?'':typeof value==='string'?value:JSON.stringify(value);
 const parse=value=>{try{return JSON.parse(value)}catch{return value}};
 function path(key){
   const parts=win._.toPath(String(key||''));
   guard(parts.length&&parts.every(k=>k&&!['__proto__','prototype','constructor'].includes(k)),'小白X 变量路径无效');
   return parts;
 }
 function read(key){
   const [root,...rest]=path(key),values=st.chatMetadata.variables;
   if(!values||!Object.hasOwn(values,root))return;
   let value=parse(values[root]);
   for(const key of rest){
     if(value==null||!Object.hasOwn(value,key))return;
     value=value[key];
   }
   return value;
 }
 async function change(name,key,value){
   const [root,...rest]=path(key);
   guard(!st.chatMetadata['lwb-state3']?.roots?.includes(root),'此变量由小白X 3.0 管理，请通过原装变量模块修改');
   const values=st.chatMetadata.variables||={};
   const previous=read(key);
   let next=parse(value);
   if(name==='xbaddvar'){
     const left=asText(previous),right=asText(value);
     next=left&&right&&Number.isFinite(Number(left))&&Number.isFinite(Number(right))?Number(left)+Number(right):left+right;
   }
   if(name==='xbpushvar'){
     guard(previous===undefined||Array.isArray(previous),'目标变量不是数组');
     next=[...(previous||[]),next];
   }
   const remove=name==='xbdelvar';
   if(remove&&previous===undefined)return '';
   if(rest.length){
     const data=Object.hasOwn(values,root)?structuredClone(parse(values[root])):/^\d+$/.test(rest[0])?[]:{};
     guard(data&&typeof data==='object','小白X 根变量不是对象');
     if(remove){
       const parent=rest.length>1?win._.get(data,rest.slice(0,-1)):data;
       if(Array.isArray(parent)&&/^\d+$/.test(rest.at(-1)))parent.splice(Number(rest.at(-1)),1);
       else win._.unset(data,rest);
     }else win._.set(data,rest,next);
     values[root]=JSON.stringify(data);
   }else if(remove)values[root]='';
   else values[root]=asText(next);
   await st.saveMetadata();
   return remove?'':asText(next);
 }
 function status(id){
   const record=active.get(id)||completed.get(id);
   if(!visible(record))return null;
   return {sessionId:id,status:record.status,text:record.text,error:record.error};
 }
 function cancel(id=lastByOwner.get(owner())){
   const record=active.get(id);
   if(!visible(record))return false;
   const stopped=win.stopGenerationById(record.generationId);
   if(stopped)record.cancelled=true;
   return stopped;
 }
 function finish(record,state,text,error){
   record.status=state;record.text=text;record.error=error;
   active.delete(record.id);
   record.subscription?.stop();
   if(disposed)return;
   if(completed.size>=32)completed.delete(completed.keys().next().value);
   completed.set(record.id,record);
   const payload={sessionId:record.id,status:state,finalText:text,...(error?{error}:{})};
   delivering.add(record.id);
   win.setTimeout(()=>{
     delivering.delete(record.id);
     if(!disposed)win.postMessage({type:'xiaobaix_streaming_completed',payload},'*');
   },0);
 }
 async function generate(raw,named={},prompt=''){
   assertSlash('/gen',trusted);
   guard(!disposed,'小白X 任务窗口已退出');
   const nonstream=/^(1|true|on)$/i.test(named.nonstream);
   const id=String(named.id||win.crypto.randomUUID());
   guard(!active.has(id)&&!delivering.has(id),'小白X 生成任务 ID 已在运行');
   const generationId='xb-'+win.crypto.randomUUID();
   const config={generation_id:generationId,should_stream:!nonstream};
   if(raw){
     const messages=parse(prompt);
     config.ordered_prompts=Array.isArray(messages)?messages:[{role:'user',content:String(prompt)}];
     if(named.top)config.ordered_prompts.unshift({role:'system',content:named.top});
     if(named.bottom)config.ordered_prompts.push({role:'system',content:named.bottom});
   }else config.user_input=String(prompt);
   for(const key of Object.keys(named))guard(['id','nonstream',...(raw?['top','bottom']:[])].includes(key),'未支持的小白X 生成参数 '+key);
   const invoke=()=>raw?win.generateRaw(config):win.generate(config);
   if(nonstream)return await invoke();
   const record={id,owner:owner(),generationId,status:'running',text:''};
   lastByOwner.set(record.owner,id);active.set(id,record);completed.delete(id);
   record.subscription=win.eventOn(win.iframe_events.STREAM_TOKEN_RECEIVED_FULLY,(text,current)=>{
     if(current===generationId)record.text=text;
   });
   // The native generation service owns the request, cancellation and write
   // barrier. Do not start another fetch pipeline for LittleWhiteBox.
   const failed=error=>finish(record,record.cancelled?'cancelled':'error','',String(error?.message||error));
   try{Promise.resolve(invoke()).then(text=>finish(record,'completed',text),failed)}
   catch(error){failed(error)}
   return id;
 }
 const stream=win.xiaobaixStreamingGeneration||Object.freeze({
   getStatus:status,getLastSessionId:()=>status(lastByOwner.get(owner()))?.sessionId||'',
   getLastGeneration:()=>status(lastByOwner.get(owner()))?.text||'',cancel,
   xbgenCommand:(named,prompt)=>generate(false,named,prompt),
   xbgenrawCommand:(named,prompt)=>generate(true,named,prompt)
 });
 win.xiaobaixStreamingGeneration ||= stream;
 win.STscript ||= async(source,...args)=>parse(await win.triggerSlash(Array.isArray(source)?String.raw(source,...args):source));
 win.stscript ||= win.STscript;
 win.__dshXbSlash=async(name,named,value,pipe)=>{
   if(name==='xbgen'||name==='xbgenraw')return stream[name+'Command'](named,value);
   const split=/^(\S+)(?:\s+([\s\S]*))?$/.exec(value);
   const key=named.key||named.name||split?.[1];
   if(name==='xbgetvar')return asText(read(key));
   return await change(name,key,named.value??(named.key||named.name?value:split?.[2]??pipe));
 };
 win.__dshInstallXbTasks=installTasks;
 if(!win.LittleWhiteBox){
   function yaml(key,indexed){
     const value=read(key);
     if(!value||typeof value!=='object')return asText(value);
     const doc=new win.YAML.Document(value);
     if(indexed)win.YAML.visit(doc,{Seq(_key,node){
       node.items.forEach((item,i)=>{item.comment=' ['+i+']'});
     }});
     return String(doc).trimEnd();
   }
   st.registerMacro('xbgetvar',key=>asText(read(key)));
   st.registerMacro('xbgetvar_yaml',key=>yaml(key,false));
   st.registerMacro('xbgetvar_yaml_idx',key=>yaml(key,true));
 }
 win.addEventListener('pagehide',()=>{
   disposed=true;
   for(const record of active.values())win.stopGenerationById(record.generationId);
   completed.clear();
 },{once:true});
 function installTasks(source) {
   if(win.XBTasks)return;
   const state=context(),settings=state.extensionSettings?.LittleWhiteBox;
   if(state.whiteboxTasksDisabled===true||settings?.enabled===false||settings?.tasks?.enabled===false)return;
   const script=owner(),tasks=structuredClone(source),running=new Set(),instances=new Map();
   const started=new Set(),subscriptions=[],lastFloors=new Map();
   let visit='',initialized=false;
   const timing=value=>({init:'chat_created',initialization:'chat_created',character_init:'chat_created',chat_id_changed:'chat_changed',plugin_init:'plugin_initialized'})[value]||value||'after_ai';
   const identity=()=>JSON.stringify([context().chatId,context().lifecycleRevision]);
   function release(instance){
     if(!instance||instance.controller.signal.aborted)return;
     instance.controller.abort();
     for(const clear of instance.cleanup.reverse()){
       try{Promise.resolve(clear({STscript:win.STscript})).catch(error=>win.console.error(error))}
       catch(error){win.console.error(error)}
     }
   }
   function reset(){
     for(const instance of instances.values())release(instance);
     instances.clear();running.clear();started.clear();lastFloors.clear();
   }
   function scope(task,index){
     const controller=new win.AbortController(),cleanup=[],listeners=new Set();
     const instance={controller,cleanup,listeners};
     const signal=controller.signal;
     const check=()=>{signal.throwIfAborted();guard(!disposed&&visit===identity(),'聊天已切换')};
     const command=async(...args)=>{
       if(signal.aborted)return;
       check();
       const result=await runAs(script,()=>win.STscript(...args));
       if(!signal.aborted){check();return result}
     };
     const onCleanup=fn=>{check();cleanup.push(fn);return ()=>{const i=cleanup.indexOf(fn);if(i>=0)cleanup.splice(i,1)}};
     function addFloorListener(fn,opts={}){
       check();guard(typeof fn==='function','楼层监听器必须是函数');
       const row={fn,triggerTiming:opts.timing||'after_ai',interval:opts.interval??0,floorType:opts.floorType};
       listeners.add(row);return ()=>listeners.delete(row);
     }
     function addListener(target,type,fn,options){
       check();target.addEventListener(type,fn,options);
       const stop=()=>target.removeEventListener(type,fn,options);
       onCleanup(stop);return stop;
     }
     function timers(schedule,cancel,once){
       const ids=new Set();
       const clear=id=>{if(ids.delete(id))win[cancel](id)};
       onCleanup(()=>ids.forEach(clear));
       const add=(fn,delay,...args)=>{
         if(signal.aborted)return null;
         check();guard(typeof fn==='function','计时器回调必须是函数');
         const id=win[schedule](()=>{
           if(once)ids.delete(id);
           if(signal.aborted||visit!==identity())return;
           try{Promise.resolve(runAs(script,()=>fn(...args))).catch(error=>win.console.error(error))}
           catch(error){win.console.error(error)}
         },delay);
         ids.add(id);return id;
       };
       return {add,clear};
     }
     const timeouts=timers('setTimeout','clearTimeout',true),intervals=timers('setInterval','clearInterval',false);
     const info={taskName:task.name,stableKey:String(task.id||index),codeSig:String(stringHash(task.commands)),
       log:win.console.log,warn:win.console.warn,error:win.console.error};
     instance.args={taskContext:info,ctx:info,STscript:command,addFloorListener,addListener,
       removeListener:(target,...args)=>target.removeEventListener(...args),
       setTimeoutSafe:timeouts.add,clearTimeoutSafe:timeouts.clear,
       setIntervalSafe:intervals.add,clearIntervalSafe:intervals.clear,
       abortSignal:signal,onCleanup};
     instance.check=check;
     return instance;
   }
   async function execute(index){
     const task=tasks[index];
     guard(task&&!task.disabled,'小白X 任务不存在或已停用');
     if(running.has(index))return;
     running.add(index);
     release(instances.get(index));
     const instance=scope(task,index);
     instances.set(index,instance);
     try{
       const parts=String(task.commands).split(/<<taskjs>>([\s\S]*?)<<\/taskjs>>/gi);
       let result;
       for(const [i,part]of parts.entries()){
         instance.check();
         if(i%2){
           // Only the immutable task code admitted as a card script is executed,
           // in its own sandbox and with the same resource policy as that script.
           const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
           const run=new AsyncFunction(...Object.keys(instance.args),part);
           result=await run(...Object.values(instance.args));
         }else for(const line of part.split(/\r?\n/)){
           if(line.trim())result=await instance.args.STscript(line.trim());
         }
       }
       return result;
     }catch(error){release(instance);throw error}
     finally{if(instances.get(index)===instance)running.delete(index)}
   }
   function listenerSnapshot(){
     return [...instances.values()].flatMap(instance=>[...instance.listeners].map(row=>({instance,row})));
   }
   function countFloors(messages,index=messages.length-1){
     const floors={user:0,llm:0,all:0};
     for(let i=0;i<=index;i++)if(messages[i]&&!messages[i].is_system){
       floors.all++;floors[messages[i].is_user?'user':'llm']++;
     }
     return floors;
   }
   function details(task,event,floors){
     const type=task.floorType, floorType=type==='user'||type==='llm'?type:'all';
     const interval=Number(task.interval)||0,currentFloor=Math.max(0,floors[floorType]-1);
     const t=timing(task.triggerTiming);
     if(event==='after_ai'||event==='before_user'){
       if(![event,'only_this_floor','any_message'].includes(t)||interval<=0||currentFloor<=0)return;
       if(t==='only_this_floor'?currentFloor!==interval:currentFloor%interval!==0)return;
     }else if(t!==event)return;
     return {timing:event,floors,currentFloor,floorType,interval};
   }
   async function notify(listeners,event,floors,signature){
     for(const {instance,row} of listeners){
       const args=details(row,event,floors);
       if(!args||row.last===signature||instance.controller.signal.aborted||!instance.listeners.has(row))continue;
       instance.check();row.last=signature;await row.fn(args);
     }
   }
   async function lifecycle(event){
     if(disposed)return;
     const token=identity();
     if(visit!==token){reset();visit=token}
     if(!initialized){
       initialized=true;
       await lifecycle('plugin_initialized');
     }
     if(started.has(event))return;
     started.add(event);
     const listeners=listenerSnapshot();
     for(const [i,task]of tasks.entries()){
       if(visit!==token||disposed)return;
       if(task.disabled||timing(task.triggerTiming)!==event||started.has(i))continue;
       started.add(i);
       await execute(i);
     }
     if(listeners.length)await notify(listeners,event,countFloors(st.chat),event);
   }
   async function floor(event,id){
     if(disposed||visit!==identity())return;
     const messages=st.chat;
     const index=Number.isInteger(id)?id:messages.length-1;
     if(!messages[index]||messages[index].is_system||!!messages[index].is_user!==(event==='before_user'))return;
     const floors=countFloors(messages,index);
     const signature=event+':'+index+':'+(messages[index].id||'');
     const listeners=listenerSnapshot();
     for(const [i,task]of tasks.entries())if(!task.disabled&&details(task,event,floors)&&lastFloors.get(i)!==signature){
       lastFloors.set(i,signature);await execute(i);
     }
     await notify(listeners,event,floors,signature);
   }
   win.XBTasks=Object.freeze({
     list:()=>structuredClone(tasks),
     get:name=>structuredClone(tasks.find(t=>t.name===name||t.id===name)),
     exec:name=>{
       guard(owner()===script,'任务只能由所属脚本执行');
       return execute(tasks.findIndex(t=>t.name===name||t.id===name));
     }
   });
   const on=(name,handler)=>subscriptions.push(win.eventOn(name,handler));
   // Script-local events cannot impersonate a committed new conversation.
   subscriptions.push(listenHost('CHAT_CHANGED',()=>lifecycle('chat_changed'),()=>true));
   subscriptions.push(listenHost('CHAT_CREATED',()=>lifecycle('chat_created'),id=>String(id).startsWith('chat-created:'+context().chatId+':')));
   for(const name of ['MESSAGE_RECEIVED','CHARACTER_MESSAGE_RENDERED'])on(name,id=>floor('after_ai',id));
   for(const name of ['MESSAGE_SENT','USER_MESSAGE_RENDERED'])on(name,id=>floor('before_user',id));
   tasks.forEach((task,i)=>{if(task.buttonActivated&&!task.disabled)on(win.getButtonEvent(task.name),()=>execute(i))});
   win.addEventListener('pagehide',()=>{reset();for(const sub of subscriptions)sub.stop()},{once:true});
 }
}
