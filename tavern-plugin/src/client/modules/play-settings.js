function TavernDefaultForegroundModel(props={}) {
 const h=React.createElement,[state,setState]=React.useState(null),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false),[notice,setNotice]=React.useState('');
 const alive=React.useRef(false),lastChange=React.useRef(null),errorId=React.useId();
 async function read(){setBusy(true);setError('');try{const result=await rpc('getTavernSettings');if(alive.current)setState(result)}catch(e){if(alive.current)setError('读取模型设置失败：'+e.message)}finally{if(alive.current)setBusy(false)}}
 React.useEffect(()=>{alive.current=true;read();return()=>{alive.current=false}},[]);
 async function change(value,name='defaultForegroundModel'){
  lastChange.current=[value,name];setBusy(true);setError('');setNotice('');
  setState(current=>({...current,settings:{...current.settings,[name]:value?JSON.parse(value):null}}));
  try{const next=await rpc('updateTavernSettings',{patch:{[name]:value?JSON.parse(value):null}});if(alive.current){setState(current=>({...current,settings:next.settings}));setNotice('模型选择已保存，按对应范围生效。')}lastChange.current=null;notifyTavernDataChanged(['settings'],'settings')}
  catch(e){if(alive.current)setError('保存失败：'+e.message)}finally{if(alive.current)setBusy(false)}
 }
 return h('section',{className:'dsh-tavern-settings-group'},h('label',{className:'dsh-tavern-settings-row'},h('span',{className:'dsh-tavern-settings-copy'},h('span',{className:'dsh-tavern-settings-title'},'正文模型 · 写剧情'),h('span',{className:'dsh-tavern-settings-desc'},'修改后用于新局和已有游戏的下一次正文任务，正在生成的正文不变。聊天框可单独选择本局模型，直到下一次全局修改；清空则沿用各局聊天框的选择。')),h(TavernModelSelect,{label:'正文模型',errorId:error?errorId:undefined,model:state?.settings.defaultForegroundModel,catalog:state?.modelCatalog||[],disabled:!state||busy,onChange:value=>change(value),emptyLabel:'沿用各局聊天框模型'})),props.background,h('label',{className:'dsh-tavern-settings-row'},h('span',{className:'dsh-tavern-settings-copy'},h('span',{className:'dsh-tavern-settings-title'},'创作工作台默认模型'),h('span',{className:'dsh-tavern-settings-desc'},'只在新建创作工作台对话时选择；已有工作台对话保留聊天框中的模型。留空则在新建时使用正文全局设置。')),h(TavernModelSelect,{label:'创作工作台默认模型',errorId:error?errorId:undefined,model:state?.settings.defaultWorkbenchModel,catalog:state?.modelCatalog||[],disabled:!state||busy,onChange:value=>change(value,'defaultWorkbenchModel'),emptyLabel:'新建时使用正文全局设置'})),error?h('div',{id:errorId,role:'alert'},error,h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:()=>lastChange.current?change(...lastChange.current):read()},lastChange.current?'重试保存':'重新读取')):null,notice?h('p',{role:'status'},notice):null);
}
function TavernModelSelect(props) {
 const h=React.createElement,value=props.model?JSON.stringify({provider:props.model.provider,model:props.model.model}):'';
 const choices=(props.catalog||[]).flatMap(group=>(group.models||[]).map(model=>({value:JSON.stringify({provider:group.provider,model:model.id}),label:(group.providerName||group.provider)+' · '+(model.name||model.id)})));
 return h('select',{'aria-label':props.label,'aria-describedby':props.errorId,className:'dsh-tavern-settings-select',value,disabled:props.disabled,onChange:e=>props.onChange(e.target.value)},h('option',{value:''},props.emptyLabel||'跟随正文（随切换生效）'),value&&!choices.some(c=>c.value===value)?h('option',{value},'当前配置 · '+props.model.provider+' / '+props.model.model):null,choices.map(c=>h('option',{key:c.value,value:c.value},c.label)));
}
function TavernPlayRuntimeSettings(props) {
 const h=React.createElement,[state,setState]=React.useState(null),[catalog,setCatalog]=React.useState([]),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false),[notice,setNotice]=React.useState('');
 React.useEffect(()=>{let active=true,revision=0;async function reload(){const request=++revision;try{const [s,c]=await Promise.all([props.api('getPlayManagement',{}),rpc('getTavernSettings')]);if(active&&request===revision){setState(s);setCatalog(c.modelCatalog||[])}}catch(e){if(active&&request===revision)setError(e.message)}}const changed=event=>{if(tavernDataChangeAffects(event,['settings'],'play-settings'))void reload()};void reload();window.addEventListener('dsh-tavern-data-changed',changed);return()=>{active=false;window.removeEventListener('dsh-tavern-data-changed',changed)}},[props.sessionId]);
 async function change(patch){setBusy(true);setError('');setNotice('');try{setState(await props.api('applyPlayConfiguration',{operation:{kind:'runtime',patch},expectedRevision:state.configRevision}));liveTavernView.invalidate(props.sessionId);notifyTavernDataChanged(['sessions'],'play-settings');setNotice('本局设置已保存，下一次请求生效。')}catch(e){setError(e.message+'。请刷新本局设置后重试。')}finally{setBusy(false)}}
 const runtime=state?.runtimeSettings;
 return h('section',{className:'dsh-plugin-panel','data-tavern-owned-ui':true},h('h3',null,'本局模型与功能'),h('p',null,'正文模型可在聊天框单独选择，直到下一次全局正文模型修改；这里显示当前有效的后台配置。本局后台选择从下一次任务生效，直到下一次全局后台模型修改。其他开关只影响当前游戏。'),error?h('p',{role:'alert'},error):null,notice?h('p',{role:'status'},notice):null,!runtime?h('p',null,'正在读取本局设置…'):h('fieldset',{disabled:busy},h('label',{className:'dsh-sp-field'},'本局后台模型',h(TavernModelSelect,{label:'本局后台模型',catalog,model:runtime.backgroundModel,onChange:value=>change({backgroundModel:value?JSON.parse(value):null})})),h('label',{className:'dsh-sp-field'},h('input',{type:'checkbox','aria-label':'本局联网搜索',checked:runtime.webSearchEnabled,onChange:e=>change({webSearchEnabled:e.target.checked})}),'本局联网搜索'),[['posture','人物姿势结算'],['variables','MVU 变量结算'],['characterDesign','人物设计档案'],['ledger','自动台账']].map(([name,label])=>h('label',{key:name,className:'dsh-sp-field'},h('input',{type:'checkbox','aria-label':'本局'+label,checked:runtime.backgroundTasks[name],onChange:e=>change({backgroundTasks:{[name]:e.target.checked}})}),label)),h('p',null,'关闭 MVU 变量结算后，剧情仍会推进，变量和状态栏可能不再同步。'),h('label',{className:'dsh-sp-field'},'本局历史 HTML 自动显示',h('select',{'aria-label':'本局历史 HTML 自动显示',value:runtime.messageHtmlAutomatic||'recent',onChange:e=>change({messageHtmlAutomatic:e.target.value})},h('option',{value:'recent'},'最近三轮，旧轮手动展开'),h('option',{value:'all'},'兼容旧行为：滚动时自动显示'))),h('p',null,'仅当前游戏。最近三轮按实际剧情轮序计算；开场与最新生成保持自动运行。旧轮点击后运行其中的 HTML 和脚本，已有交互、固定面板及独立脚本继续保留。兼容旧行为会让旧轮靠近视口时自动运行。')));
}
function TavernPlaySettings(props) {
 const h=React.createElement,dirty=React.useRef(new Map());
 function report(key,value){dirty.current.set(key,value);props.onDirty?.([...dirty.current.values()].some(Boolean))}
 React.useEffect(()=>()=>props.onDirty?.(false),[]);
 return h('section',{className:'dsh-play-settings','data-tavern-owned-ui':true,'aria-label':'本局设置'},h('h2',null,'本局设置'),h(TavernPlayRuntimeSettings,props),h(TavernWritingSkills,props),h(GameLoreDetails,{title:'随卡文风',component:GameCardStyle,sessionId:props.sessionId}),h(GameLoreDetails,{title:'检索本局历史正文',component:GameHistorySearch,sessionId:props.sessionId}),h(TavernToolWorkbench,props),h('button',{className:'dsh-tavern-btn',onClick:()=>tavernFloatingWindows.open(props.sessionId,'personas','玩家身份','personas')},'玩家身份'),h('details',null,h('summary',null,'本局预设与正则'),h(TavernPresetManager,{...props,onDirty:v=>report('preset',v)})),h('button',{className:'dsh-tavern-btn',onClick:()=>tavernFloatingWindows.open(props.sessionId,'user-profile','用户画像','user-profile')},'用户画像'),h('button',{className:'dsh-tavern-btn',onClick:()=>tavernFloatingWindows.open(props.sessionId,'prompt-template','提示词模板','prompt-template')},'提示词模板'));
}

function TavernWritingSkills(props={}) {
 const h=React.createElement,local=Boolean(props.sessionId),[state,setState]=React.useState(null),[skills,setSkills]=React.useState([]),[error,setError]=React.useState(''),[notice,setNotice]=React.useState(''),[busy,setBusy]=React.useState(false);
 const generation=React.useRef(0);
 async function reload(){const id=++generation.current;try{if(local){const [config,catalog]=await Promise.all([props.api('getPlayManagement',{}),props.api('getWritingSkills',{})]);if(id===generation.current){setState(config);setSkills(catalog.skills)}}else{const data=await rpc('getTavernSettings');if(id===generation.current){setState(data.settings);setSkills(data.writingSkills||[])}}}catch(e){if(id===generation.current)setError(e.message)}}
 React.useEffect(()=>{setBusy(false);setError('');setNotice('');setState(null);setSkills([]);reload();return()=>{generation.current++}},[props.sessionId]);
 const disabled=local?state?.runtimeSettings?.disabledWritingSkills:state?.defaultDisabledWritingSkills;
 async function toggle(name,enabled){const id=generation.current;setBusy(true);setError('');setNotice('');try{const next=new Set(Array.isArray(disabled)?disabled:skills.map(skill=>skill.name));enabled?next.delete(name):next.add(name);if(local){const value=await props.api('applyPlayConfiguration',{expectedRevision:state.configRevision,operation:{kind:'runtime',patch:{disabledWritingSkills:[...next]}}});if(id===generation.current)setState(value);liveTavernView.invalidate(props.sessionId)}else{const value=await rpc('updateTavernSettings',{patch:{defaultDisabledWritingSkills:[...next]}});if(id===generation.current)setState(value.settings)}if(id===generation.current)setNotice(local?'已保存，下一次请求生效。':'已保存新局默认写作技能。');notifyTavernDataChanged([local?'sessions':'settings'],'writing-skills')}catch(e){if(id===generation.current){setError(e.message);await reload()}}finally{if(id===generation.current)setBusy(false)}}
 return h('section',{className:'dsh-tavern-settings-group','aria-label':local?'本局写作技能':'新局默认写作技能'},h('h3',null,local?'本局写作技能':'新局默认写作技能'),h('p',{className:'dsh-tavern-settings-desc'},local?'仅当前游戏 · 开关自动保存。开关在下一次请求生效。未保存过开关的旧局继承默认值；已保存的本局选择保留。':'新局默认 · 开关自动保存。新局会保存这里的选择。默认值不会覆盖已保存的本局选择；未保存过开关的旧局按当前默认值读取。'),h('p',null,'切换会在下一次请求追加当前状态通知，保留已有历史前缀。停用后不再沿用该技能，已经加载的旧技能说明仍留在历史里，以最新状态为准。'),error?h('p',{role:'alert',className:'dsh-tavern-settings-error'},error):null,notice?h('p',{role:'status',className:'dsh-tavern-settings-desc'},notice):null,!state?h('p',null,'正在读取写作技能…'):!skills.length?h('p',null,'暂无写作技能。可在创作工作台提炼文风并保存为写作技能。'):h('fieldset',{disabled:busy},skills.map(skill=>h('label',{key:skill.name,className:'dsh-tavern-settings-row'},h('span',{className:'dsh-tavern-settings-copy'},h('span',{className:'dsh-tavern-settings-title'},skill.name),h('small',{className:'dsh-tavern-settings-desc'},skill.description)),h('span',{className:'dsh-tavern-settings-switch'},h('input',{type:'checkbox',role:'switch','aria-label':(local?'本局写作技能 ':'新局默认写作技能 ')+skill.name,checked:Array.isArray(disabled)&&!disabled.includes(skill.name),onChange:e=>toggle(skill.name,e.target.checked)}),h('span',{className:'dsh-tavern-settings-track','aria-hidden':'true'}))))))
}

function GameCardStyle({sessionId}) {
  const h = React.createElement, {run,busy,error} = useGameLore(sessionId), sourceText = React.useRef(null)
  const [state,setState] = React.useState(null), [excerpt,setExcerpt] = React.useState(''), [notice,setNotice] = React.useState('')
  const confirm=useTavernConfirm(sessionId)
  const [original,setOriginal]=React.useState('')
  async function load(page=0) {
    if(excerpt!==original&&!await confirm('放弃未应用的文风片段，重新读取原文？'))return
    run(async api => {
      const value=await api('getGameStyle',{page})
      const source=value.reference, selected=value.selection
      const next=source&&selected&&selected.hash===source.hash&&source.page===selected.page?selected.text:source?.text.slice(0,1200)||''
      setState(value);setOriginal(next);setExcerpt(next);setNotice('')
    })
  }
  React.useEffect(()=>{load()},[sessionId])
  const ref=state?.reference, chosen=state?.selection
  function save(enabled) {
    run(async api => {
      const result=await api('setGameStyle',{enabled,excerpt,stamp:state.stamp,hash:ref?.hash,page:ref?.page})
      setState({...state,...result});if(enabled)setOriginal(excerpt);setNotice(enabled?'已选择片段，下一次正文请求使用。':'本局文风已关闭。')
    })
  }
  return h('section',{className:'dsh-tavern-settings-group','aria-label':'随卡文风'},
    h('p',null,chosen?'当前使用「'+chosen.name+'」第 '+(chosen.page+1)+' 页的片段。':'本局随卡文风已关闭。'),
    chosen && h('details',null,h('summary',null,'查看正在使用的片段'),h('pre',null,chosen.text),
      h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:()=>load(chosen.page)},'定位原文并调整片段')),
    chosen && h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:()=>save(false)},'关闭本局文风'),
    h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:()=>load()},'刷新随卡文风'),
    error && h('p',{role:'alert'},error), notice && h('p',{role:'status'},notice),
    state?.sourceError && h('p',{role:'alert'},state.sourceError),
    state && !ref && !state.sourceError && h('p',null,'本卡当前没有可选的 DSHCARD 文风素材。'),
    ref && h('fieldset',{disabled:busy},h('legend',null,ref.name+' · 第 '+(ref.page+1)+' / '+ref.pages+' 页'),
      h('label',null,'文风原文',h('textarea',{readOnly:true,ref:sourceText,value:ref.text,rows:6})),
      h('button',{className:'dsh-tavern-btn',onClick:()=>{
        const field=sourceText.current
        const text=field.value.slice(field.selectionStart,field.selectionEnd)
        if(!text.trim()||text.length>6000){setNotice('请选中 1–6000 字的连续原文。');return}
        setExcerpt(text);setNotice('已选中 '+text.length+' 字，确认使用后生效。')
      }},'使用选中的原文'),
      ref.pages>1 && h(React.Fragment,null,h('button',{disabled:!ref.page,onClick:()=>load(ref.page-1)},'上一页'),
        h('button',{disabled:ref.page+1>=ref.pages,onClick:()=>load(ref.page+1)},'下一页')),
      h('label',null,'送入正文的原文片段',h('textarea',{value:excerpt,rows:4,maxLength:6000,onChange:e=>setExcerpt(e.target.value)})),
      h('small',null,excerpt.length+' / 6000 字 · '+(ref.text.includes(excerpt.trim())?'请保留连续原文。':'当前文字与原文不符，请重新选择。')),
      h('button',{className:'dsh-tavern-btn',disabled:excerpt===original,onClick:()=>{setExcerpt(original);setNotice('')}},'还原片段'),
      h('button',{className:'dsh-tavern-btn',disabled:!excerpt.trim()||excerpt.length>6000||!ref.text.includes(excerpt.trim()),
        onClick:()=>save(true)},'本局使用此片段')))
}

function GameHistorySearch({sessionId}) {
  const h=React.createElement, {busy,error,run}=useGameLore(sessionId)
  const [query,setQuery]=React.useState(''), [order,setOrder]=React.useState('relevance'), [result,setResult]=React.useState(null)
  const [page,setPage]=React.useState(null)
  function search(e) {
    e.preventDefault()
    run(async api=>{setPage(null);setResult(null);setResult(await api('getGameHistoryRecall',{query,order}))})
  }
  function read(turn,offset=1) {
    run(async api=>{setPage(null);setPage(await api('getGameHistoryRecall',{turn,offset,expectedRevision:result.revision}))})
  }
  return h('section',{className:'dsh-tavern-settings-group','aria-label':'本局历史正文检索'},
    h('form',{onSubmit:search},h('label',null,'人物、别名或旧事件',h('input',{type:'search',value:query,maxLength:512,onChange:e=>setQuery(e.target.value)})),
      h('label',null,'排序',h('select',{'aria-label':'排序',value:order,onChange:e=>setOrder(e.target.value)},h('option',{value:'relevance'},'相关程度'),h('option',{value:'earliest'},'最早发生'))),
      h('button',{className:'dsh-tavern-btn',disabled:busy||!query.trim()},'检索本局历史')),
    error && h('p',{role:'alert'},error), result && h('div',null,h('p',null,'「'+result.query+'」 · 存档版本 '+result.revision),
      h('p',null,(result.terms||[]).map(row=>row.term+'：'+(row.turns.join('、')||'无')).join(' · ')),
      !result.found && h('p',null,'当前历史没有命中。'),result.matches.map(row=>h('div',{key:row.turn},h('p',null,row.excerpt),
        h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:()=>read(row.turn)},'读取第 '+row.turn+' 轮原文')))),
    page && h('div',null,h('pre',null,page.text),!page.done && h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:()=>read(page.requestedTurn,page.to+1)},'读取下一页')))
}
