function GlobalWorldbookPicker(props){
 const h=React.createElement,[state,setState]=React.useState(null),[query,setQuery]=React.useState(''),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false);
 const key=s=>s.kind==='card'?'card:'+s.cardPath:'standalone:'+s.path;
 async function load(){setState(await rpc('getGlobalWorldBooks',{},props.sessionId))}
 React.useEffect(()=>{load().catch(e=>setError(e.message));const changed=e=>{if(tavernDataChangeAffects(e,['worldbooks','cards'],'global-worldbooks'))load().catch(e=>setError(e.message))};window.addEventListener('dsh-tavern-data-changed',changed);return()=>window.removeEventListener('dsh-tavern-data-changed',changed)},[props.sessionId]);
 async function toggle(source){setBusy(true);setError('');try{const active=state.enabled.some(s=>key(s)===key(source)),sources=active?state.enabled.filter(s=>key(s)!==key(source)):[...state.enabled,source];setState(await rpc('setGlobalWorldBooks',{sources,expectedRevision:state.revision},props.sessionId));notifyTavernDataChanged(['worldbooks','sessions'],'global-worldbooks');liveTavernView.invalidate()}catch(e){setError(e.message);await load().catch(()=>{})}finally{setBusy(false)}}
 if(!state)return h('p',null,'读取已启用世界书…');const selected=new Set(state.enabled.map(key));
 return h('section',{className:'dsh-worldbook-global','aria-label':'全局世界书'},h('h3',null,'已启用的世界书（全局有效）'),h('div',{className:'dsh-worldbook-chips'},state.enabled.length?state.enabled.map(source=>{const book=state.books.find(b=>key(b.source)===key(source));return h('button',{key:key(source),className:'dsh-tavern-btn',disabled:busy,onClick:()=>toggle(source),'aria-label':'停用世界书 '+(book?.name||'不可用')},(book?.name||'不可用世界书')+' ×')}):h('span',null,'尚未启用全局世界书')),
 h('input',{type:'search','aria-label':'搜索并启用世界书',placeholder:'搜索世界书并启用…',value:query,onChange:e=>setQuery(e.target.value)}),query.trim()?h('div',{className:'dsh-worldbook-search-results'},state.books.filter(b=>(b.name+' '+(b.cardName||'')).toLowerCase().includes(query.trim().toLowerCase())).map(book=>h('label',{key:key(book.source)},h('input',{type:'checkbox',checked:selected.has(key(book.source)),disabled:busy,onChange:()=>toggle(book.source)}),book.name,book.kind==='card'?'（人物卡内置）':''))):null,error?h('p',{role:'alert'},error):null);
}

function TavernPrivateWorldbookChanges(props){
 const h=React.createElement,[state,setState]=React.useState(null),[selected,setSelected]=React.useState([]),[query,setQuery]=React.useState(''),[newName,setNewName]=React.useState(''),[error,setError]=React.useState(''),[message,setMessage]=React.useState(''),[busy,setBusy]=React.useState(false),request=React.useRef(0);
 const api=props.api||((method,args)=>rpc(method,args,props.sessionId));
 async function load(key){const id=++request.current;setError('');try{let value=await api('getPrivateWorldbookChanges',key?{key}:{});if(!key&&value.books.length)value=await api('getPrivateWorldbookChanges',{key:value.books[0].key});if(id!==request.current)return;setState(value);setSelected([]);setQuery('')}catch(e){if(id===request.current)setError(e.message)}}
 React.useEffect(()=>{setState(null);setMessage('');load();return()=>{request.current++}},[props.sessionId]);
 async function publish(asNew){setBusy(true);setError('');setMessage('');try{const value=await api('publishPrivateWorldbookChanges',{key:state.book.key,revision:state.book.revision,selections:selected,...(asNew?{newName}:{})});setState(value);setSelected([]);setMessage(value.created?'已保存新的公共副本，尚未改变任何绑定。':value.unchanged?'所选内容与公共版本一致。':'已推送所选修改；本局覆盖和未选条目保留。');notifyTavernDataChanged(['worldbooks','cards','sessions'],'private-worldbook-publication');liveTavernView.invalidate()}catch(e){setError(e.message)}finally{setBusy(false)}}
 const book=state?.book,rows=(book?.rows||[]).filter(row=>(row.title+' '+row.status+' '+row.uid).toLowerCase().includes(query.toLowerCase())),labels={added:'新增',modified:'修改',deleted:'删除'};
 return h('section',{className:'dsh-private-worldbook-changes','aria-label':'本局世界书改动'},h('h3',null,'本局世界书改动'),h('p',null,'脚本的自动修改保存在本局。人工推送所选条目后，其他跟随公共来源的对话也能读到；本局覆盖继续保留。'),
 h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:()=>load(book?.key)},'刷新本局世界书差异'),error?h('p',{role:'alert'},error):null,message?h('p',{role:'status'},message):null,
 !state?h('p',null,'正在读取本局改动…'):!state.books.length?h('p',null,'暂无本局世界书覆盖。'):h(React.Fragment,null,
 h('label',null,'选择本局世界书',h('select',{'aria-label':'选择本局世界书',value:book?.key||'',disabled:busy,onChange:e=>load(e.target.value)},state.books.map(item=>h('option',{key:item.key,value:item.key},item.name+' · '+item.count+' 项差异')))),
 book?h(React.Fragment,null,h('p',null,book.overrideCount+' 项本局覆盖，'+book.count+' 项与公共版本不同。'),book.warning?h('p',null,book.warning):null,!book.publicExists?h('p',null,'公共来源不存在，可将所选条目保存成新的公共副本。'):null,
 h('input',{type:'search','aria-label':'筛选本局世界书条目',placeholder:'按名称、编号筛选',value:query,disabled:busy,onChange:e=>setQuery(e.target.value)}),h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:()=>setSelected([...new Set([...selected,...rows.filter(row=>row.different).map(row=>row.id)])])},'选择可见差异'),
 h('div',{className:'dsh-private-worldbook-rows'},rows.map(row=>h('div',{key:row.id},h('label',null,h('input',{type:'checkbox','aria-label':'选择条目 '+row.uid+' '+row.title,checked:selected.includes(row.id),disabled:busy||!row.different,onChange:e=>setSelected(e.target.checked?[...selected,row.id]:selected.filter(id=>id!==row.id))}),row.title+' · '+(row.different?labels[row.status]:'与公共一致（保留本局覆盖）')),h('details',null,h('summary',null,'查看差异'),h('div',{className:'dsh-private-worldbook-diff'},h('div',null,h('b',null,'公共当前值'),h('pre',null,row.before===undefined?'（不存在）':JSON.stringify(row.before,null,2))),h('div',null,h('b',null,'本局值'),h('pre',null,row.after===undefined?'（已删除）':JSON.stringify(row.after,null,2)))))))),
 h('button',{className:'dsh-tavern-btn',disabled:busy||!book.publicExists||!selected.length,onClick:()=>publish(false)},'推送所选到公共'),h('label',null,'新公共副本名称',h('input',{'aria-label':'新公共副本名称',value:newName,disabled:busy,maxLength:100,onChange:e=>setNewName(e.target.value)})),h('button',{className:'dsh-tavern-btn',disabled:busy||!newName.trim()||!selected.length,onClick:()=>publish(true)},'保存所选为新的公共世界书')):null));
}
function worldbookLibraryGroups(catalog, sortMode) {
  const key = source => source.kind === 'card' ? 'card:' + source.cardPath : 'standalone:' + source.path
  const global = new Set((catalog.scopes?.global || []).map(key))
  const character = new Set((catalog.scopes?.character || []).map(key))
  const books = orderWorldBookCatalogItems([...(catalog.standalone || []), ...(catalog.embedded || [])], sortMode)
  return [
    { title: '全局启用', items: books.filter(book => global.has(key(book))) },
    { title: '本卡绑定', items: books.filter(book => character.has(key(book))) },
    { title: '其他世界书', items: books.filter(book => !global.has(key(book)) && !character.has(key(book))) }
  ]
}

function worldbookPositionLabel(entry) {
  const names = ['角色定义前', '角色定义后', '作者注释前', '作者注释后', '指定深度', '示例消息前', '示例消息后', '输出位置']
  if (entry.position === 'before_char' || entry.position === 'before') return names[0]
  if (entry.position === 'after_char' || entry.position === 'after') return names[1]
  const label = names[entry.position] || String(entry.position ?? '未指定')
  return label === names[4] ? label + ' ' + entry.depth : label
}
function WorldbookResidentPreview({ entries }) {
  const h = React.createElement
  const [open, setOpen] = React.useState(false)
  const rows = React.useMemo(() => {
    if (!open) return []
    return entries.filter(entry => entry.constant && entry.enabled !== false && entry.content?.trim()
      && !/^\s*\[mvu_update\]/i.test(entry.comment || entry.title || '')).sort((a,b)=>(Number(b.order)||0)-(Number(a.order)||0)||(Number(a.displayIndex)||0)-(Number(b.displayIndex)||0)).map(entry => {
      return { ref: entry.ref, title: entry.comment || entry.title || entry.ref,
        position: worldbookPositionLabel(entry),
        chars: Array.from(entry.content.trim()).length }
    })
  }, [entries, open])
  return h('details', { onToggle: event => setOpen(event.currentTarget.open) },
    h('summary', null, '常驻位置与占用预览'),
    open && h('div', { className: 'dsh-tavern-worldbook-note' },
      h('p', null, rows.length + ' 条启用 · 源文本 ' + rows.reduce((total, row) => total + row.chars, 0) + ' 字符。位置按条目声明显示，模板展开和实际模型用量随本局变化。'),
      h('ul', null, rows.map(row => h('li', { key: row.ref }, row.title + ' · ' + row.position + ' · ' + row.chars + ' 字符')))))
}

// Mount data-bearing controls only when the player opens that section.
function GameLoreDetails({title, component, sessionId}) {
  const h = React.createElement, [open, setOpen] = React.useState(false)
  return h('details', {className:'dsh-game-lore',onToggle: e => setOpen(e.currentTarget.open)},
    h('summary', null, title), open && h(component, {key:sessionId, sessionId}))
}

function useGameLore(sessionId) {
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), pending = React.useRef(false)
  const generation = React.useRef(0)
  React.useEffect(() => () => { generation.current++ }, [])
  async function run(work) {
    if (pending.current) return
    pending.current = true; setBusy(true); setError('')
    const id = generation.current
    const api = async (method, args = {}) => {
      const value = await rpc(method, {...args, sessionId}, sessionId)
      if (generation.current !== id) throw Error('面板已关闭')
      return value
    }
    try { await work(api) } catch (cause) { if (generation.current === id) setError(cause.message) }
    finally { pending.current = false; if (generation.current === id) setBusy(false) }
  }
  return {busy, error, run}
}

function GameWorldbookOrder({sessionId}) {
  const h = React.createElement, {run,busy,error} = useGameLore(sessionId)
  const [state,setState] = React.useState(null), [notice,setNotice] = React.useState('')
  const load = (group = 'resident') => run(async api => { setState(await api('getGameWorldBookOrder',{group})); setNotice('') })
  React.useEffect(()=>{load()}, [sessionId])
  function save(keys, reset) {
    run(async api => {
      setState(await api('setGameWorldBookOrder', {keys, reset, group:state.group, stamp:state.stamp}))
      setNotice('已保存，下一次正文请求生效。')
      liveTavernView.invalidate(sessionId)
    })
  }
  function move(index, offset) {
    const keys = state.rows.map(row=>row.key)
    ;[keys[index],keys[index+offset]] = [keys[index+offset],keys[index]]
    save(keys, false)
  }
  return h('section', {className:'dsh-game-lore-body','aria-label':'本局注入顺序'},
    h('p',null,'原生正文分别放置常驻和本轮触发条目，同组从上到下投递。触发名额仍按作者优先级选取。兼容预设还按原位置和深度分组。'),
    error && h('p',{role:'alert'},error), notice && h('p',{role:'status'},notice),
    h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:()=>load(state?.group)},'刷新顺序'),
    state && h('label',null,'条目分组',h('select',{'aria-label':'条目分组',value:state.group,disabled:busy,onChange:e=>load(e.target.value)},
      h('option',{value:'resident'},'常驻条目'),h('option',{value:'dynamic'},'非常驻条目'))),
    state && h('button',{className:'dsh-tavern-btn',disabled:busy||!state.custom,onClick:()=>save(undefined,true)},'恢复作者顺序'),
    state && !state.rows.length && h('p',null,'本局这个分组尚无启用的条目。'),
    h('ol',null,(state?.rows||[]).map((row,index)=>h('li',{key:row.key},
      h('span',null,row.book+' · '+row.title+' · '+worldbookPositionLabel(row)),
      ...[[-1,'上移'],[1,'下移']].map(([offset,label])=>h('button',{key:label,className:'dsh-tavern-btn',
        'aria-label':label+' '+row.title,disabled:busy||index+offset<0||index+offset>=state.rows.length,onClick:()=>move(index,offset)},label))))))
}

function GameResearchWrite({sessionId}) {
  const h = React.createElement, {run,busy,error} = useGameLore(sessionId)
  const [state,setState] = React.useState(null), [id,setId] = React.useState(''), [target,setTarget] = React.useState('')
  const [preview,setPreview] = React.useState(null), [notice,setNotice] = React.useState('')
  const load = () => run(async api => {
    const value = await api('getGameResearch')
    setState(value); setId(value.sources[0]?.id||''); setTarget(value.books[0]?.key||''); setPreview(null); setNotice('')
  })
  React.useEffect(()=>{load()},[sessionId])
  const source = state?.sources.find(row=>row.id===id)
  function select(set,value) { set(value); setPreview(null); setNotice('') }
  return h('section',{className:'dsh-game-lore-body','aria-label':'研究结果写入本局世界书'},
    h('button',{className:'dsh-tavern-btn',disabled:busy,onClick:load},'读取本局研究结果'),
    error && h('p',{role:'alert'},error), notice && h('p',{role:'status'},notice),
    (state?.diagnostics || []).map(line=>h('p',{key:line,role:'alert'},line)),
    state && !source && !state.diagnostics?.length && h('p',null,'当前分支没有已保存的 SP 续写网页研究结果。'),
    source && h('fieldset',{disabled:busy},
      h('label',null,'研究结果',h('select',{value:id,onChange:e=>select(setId,e.target.value)},state.sources.map(row=>h('option',{key:row.id,value:row.id},row.title)))),
      h('p',null,'来源：'+(source.source||source.title)+' · '+source.url), h('p',null,source.brief),
      h('label',null,'本局目标世界书',h('select',{value:target,onChange:e=>select(setTarget,e.target.value)},state.books.map(row=>h('option',{key:row.key,value:row.key},row.name)))),
      !target && h('p',null,'请先绑定目标世界书。'),
      h('button',{className:'dsh-tavern-btn',disabled:!target,onClick:()=>run(async api=>{
        setPreview(await api('previewGameResearchWrite',{id,target}));setNotice('')
      })},'预览写入差异'),
      preview && h('div',null,h('h4',null,preview.book+' · '+preview.title),h('b',null,'写入前'),h('pre',null,preview.before??'（新增条目）'),
        h('b',null,'写入后'),h('pre',null,preview.after),h('button',{className:'dsh-tavern-btn',disabled:!preview.changed,
        onClick:()=>run(async api=>{await api('applyGameResearchWrite',{id,target,stamp:preview.stamp});setPreview(null);
          setNotice('已写入本局目标世界书。');liveTavernView.invalidate(sessionId);notifyTavernDataChanged(['worldbooks','sessions'],'game-research')})},
        preview.changed?'确认写入本局世界书':'内容已一致'))))
}

function GameWorldbookDetails({sessionId}) {
  const h = React.createElement
  return h(React.Fragment,null,h(GameLoreDetails,{title:'本局多本世界书的注入顺序',component:GameWorldbookOrder,sessionId}),
    h(GameLoreDetails,{title:'研究结果与目标世界书',component:GameResearchWrite,sessionId}),h(TavernPrivateWorldbookChanges,{sessionId}))
}
