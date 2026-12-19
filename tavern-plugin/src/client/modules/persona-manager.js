function TavernPersonaManager({sessionId,api,onDirty}) {
  const h=React.createElement,confirm=useTavernConfirm(sessionId)
  const [data,setData]=React.useState(null)
  const [draft,setDraft]=React.useState(null)
  const [query,setQuery]=React.useState('')
  const [error,setError]=React.useState('')
  const [notice,setNotice]=React.useState('')
  const [busy,setBusy]=React.useState(false)
  const dirty=draft && JSON.stringify(draft.original)!==JSON.stringify(draft.value)
  React.useEffect(()=>{onDirty?.(!!dirty);return ()=>onDirty?.(false)},[dirty])
  async function run(action) {
    if(busy)return
    setBusy(true);setError('');setNotice('')
    try { await action() } catch(e) {setError(e.message)} finally {setBusy(false)}
  }
  function reload() {
    return run(async()=>{setData(await api('getPlayManagement',{}));setDraft(null)})
  }
  React.useEffect(()=>{reload()},[sessionId])
  function edit(person={}) {
    if(dirty)return
    const value={name:person.name||'',title:person.title||'',description:person.description||''}
    setDraft({original:value,value,id:person.id||''})
    setNotice('');setError('')
  }
  async function apply(person,revision=data.revision) {
    if(!data.chatId)throw new Error('无法确认本局，请刷新身份库后再切换')
    const operation=person?{kind:'persona',id:person.id,libraryRevision:revision}:{kind:'persona-default'}
    const next=await api('applyPlayConfiguration',{operation:{...operation,chatId:data.chatId},expectedRevision:data.configRevision})
    setData(next);setDraft(null)
    tavernPreferenceStorage('setItem','dsh-tavern-player-name',next.current.name)
    liveTavernView.invalidate(sessionId)
    notifyTavernDataChanged(['sessions'],'play-management')
    setNotice('本局已切换为 '+next.current.name+'，下一轮生效。')
  }
  function save(switchNow) {
    return run(async()=>{
      const result=await api('editTavernPersona',{operation:{kind:'save',id:draft.id,persona:draft.value},expectedRevision:data.revision})
      setData({...data,...result.library});setDraft(null);setQuery('')
      setNotice('身份已保存。本局仍使用先前的身份。')
      if(switchNow)await apply(result.saved,data.revision+1)
    })
  }
  function remove(person) {
    return run(async()=>{
      if(!await confirm('从身份库删除「'+person.name+'」？已经使用它的聊天保留各自的身份。'))return
      const result=await api('editTavernPersona',{operation:{kind:'delete',id:person.id},expectedRevision:data.revision})
      setData({...data,...result.library})
      if(draft?.id===person.id)setDraft(null)
      setNotice('已从身份库删除，已有聊天保留原身份。')
    })
  }
  function button(text,onClick,disabled=false,primary=false) {
    return h('button',{type:'button',className:'dsh-tavern-btn'+(primary?' primary':''),disabled:!!disabled||busy,onClick},text)
  }
  function field(key,label,maxLength) {
    return h('label',{className:'dsh-sp-field'},label,h(key==='description'?'textarea':'input',{
      value:draft.value[key],rows:key==='description'?6:undefined,maxLength,
      onChange:e=>setDraft({...draft,value:{...draft.value,[key]:e.target.value}})}))
  }
  const current=data?.current
  const people=(data?.personas||[]).filter(person=>[person.name,person.title].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const saved=current && data.personas.find(person=>person.id===current.id)
  const changed=saved&&(saved.name!==current.name||saved.description!==current.description||saved.title!==current.title)
  return h('section',{className:'dsh-plugin-panel dsh-personas','data-tavern-owned-ui':true,'data-plugin':'personas'},
    h('h2',null,'玩家身份'),
    error&&h('p',{role:'alert'},error),notice&&h('p',{role:'status'},notice),
    !current?busy?h('p',{role:'status'},'读取身份库…'):button('重新读取身份库',reload):h(React.Fragment,null,
      h('section',{className:'dsh-persona-current','aria-label':'本局玩家'},
        h('strong',null,'本局玩家 · '+current.name),
        current.title&&h('small',null,current.title),
        h('p',null,current.description||'未填写身份描述。'),
        changed&&h('p',null,'身份库有新版本，本局仍保留旧版。'),
        changed&&button('更新本局身份',()=>run(()=>apply(saved)),dirty,true),
        button('使用默认玩家',()=>run(()=>apply(null)),dirty||(!current.id&&current.name==='你')),
        button('将当前玩家存为身份',()=>edit({...current,id:''}),dirty)),
      h('p',null,'切换只影响下一轮起的姓名和身份描述。长期偏好可在用户画像中另行设置。'),
      h('div',{className:'dsh-migration-toolbar'},
        button('新建身份',()=>edit(),dirty,true),button('刷新身份库',reload,dirty),
        button('用户画像',()=>tavernFloatingWindows.open(sessionId,'user-profile','用户画像','user-profile'))),
      draft&&h('fieldset',{disabled:busy},h('legend',null,draft.id?'编辑身份':'新建身份'),
        field('name','玩家姓名',80),field('title','身份备注',200),field('description','身份描述',50000),
        button('保存身份',()=>save(false),!dirty||!draft.value.name.trim()),
        button('保存并切换到本局',()=>save(true),!dirty||!draft.value.name.trim(),true),
        button('放弃身份编辑',()=>setDraft(null))),
      h('input',{type:'search','aria-label':'搜索身份',className:'dsh-tavern-library-search',placeholder:'搜索姓名或身份备注',value:query,onChange:e=>setQuery(e.target.value)}),
      !people.length&&h('p',null,query?'没有匹配的身份。':'还没有保存身份。'),
      ...people.map(person=>h('article',{key:person.id},
        h('strong',null,person.name),person.title&&h('small',null,person.title),
        person.id===current.id&&h('small',null,changed?'本局使用旧版':'本局使用中'),
        person.description&&h('details',null,h('summary',null,'身份描述'),h('p',null,person.description)),
        button('编辑 '+person.name,()=>edit(person),dirty),
        button('切换为 '+person.name,()=>run(()=>apply(person)),dirty||person.id===current.id&&!changed),
        button('删除 '+person.name,()=>remove(person),dirty)))))
}
