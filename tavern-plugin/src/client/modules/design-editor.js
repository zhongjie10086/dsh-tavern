function TavernDesignEditor({sessionId,view,character,blocked,onRemoved}) {
  const h=React.createElement
  const askConfirm=useTavernConfirm(sessionId)
  const [draft,setDraft]=React.useState(null)
  const [preview,setPreview]=React.useState(null)
  const [busy,setBusy]=React.useState(false)
  const [error,setError]=React.useState('')
  const [notice,setNotice]=React.useState('')
  const disabled=busy||blocked
  const doc=view.characterDesigns||{}
  const stale=draft && draft.revision!==(doc.revision||0)
  async function run(work) {
    if(disabled)return
    setBusy(true);setError('');setNotice('')
    try { await work() }
    catch(e) { setError(String(e.message||e)) }
    finally { setBusy(false) }
  }
  function start(person) {
    const record={name:person?.name||'',aliases:(person?.aliases||[]).join('、'),
      ...Object.fromEntries((person?.sections||[]).map(s=>[s.key,s.text]))}
    setDraft({existing:!!person,revision:doc.revision||0,record})
    setError('');setNotice('');setPreview(null)
  }
  function edit(key,value) {
    setPreview(null)
    setDraft({...draft,record:{...draft.record,[key]:value}})
  }
  function review() {
    return run(async()=>{
      const person={...draft.record,aliases:draft.record.aliases.split(/[、,，]/).map(s=>s.trim()).filter(Boolean)}
      setPreview(await rpc('previewCreativePlay',{kind:'character',draft:[person],designRevision:draft.revision},sessionId))
    })
  }
  function apply(args) {
    return run(async()=>{
      const result=await rpc('changeCreativePlay',args,sessionId)
      liveTavernView.setView(sessionId,result.view)
      setDraft(null);setPreview(null)
      setNotice((result.notes||[]).join('；')||'档案已保存')
    })
  }
  function remove() {
    return run(async()=>{
      if(!await askConfirm('删除本局人物档案「'+character.name+'」及其未手改的自动世界书条目？已有剧情保留。'))return
      const result=await rpc('removeCharacterDesign',{name:character.name,expectedStamp:view.characterDesignRemovalStamp},sessionId)
      liveTavernView.invalidate(sessionId)
      onRemoved?.('已删除「'+character.name+'」档案。'+(result.worldbookEdited?'已保留有手工修改或无法唯一识别的世界书条目。':result.worldbookRemoved?'已移除自动关联条目。':''))
    })
  }
  function button(title,onClick,extra={}) {
    return h('button',{type:'button',className:'dsh-tavern-btn',disabled,onClick,...extra},title)
  }
  function field(key,label,large=true) {
    return h('label',{key,className:'dsh-sp-field'},label,h(large?'textarea':'input',{
      value:draft.record[key]||'',rows:large?2:undefined,readOnly:key==='name'&&draft.existing,
      disabled:busy,onChange:e=>edit(key,e.target.value)}))
  }
  const show=value=>Array.isArray(value)?value.join('、'):value??'（无）'
  return h('div',{className:'dsh-design-editor'},
    !draft && !character && h('label',{className:'dsh-sp-field'},'要编辑的人物',
      h('select',{value:'',disabled,onChange:e=>start(doc.characters.find(c=>c.name===e.target.value))},
        h('option',{value:''},'新增人物'),...(doc.characters||[]).map(c=>h('option',{key:c.name,value:c.name},c.name)))),
    !draft && button(character?'编辑人物档案':'填写新人物',()=>start(character)),
    !draft && character && button('恢复世界书关联',()=>apply({kind:'relinkCharacter',name:character.name,expectedStamp:view.characterDesignRemovalStamp})),
    !draft && character && button('删除这个人物档案',remove,{className:'dsh-tavern-btn danger'}),
    draft && h('div',null,
      field('name','人物姓名',false),field('aliases','别名（用顿号分隔）',false),
      ...view.playTools.designFields.map(([key,label])=>field(key,label)),
      stale && h('p',{role:'alert'},'档案已有新版本，请保留需要的文字，取消填写后重新打开。'),
      button('预览所填档案',review,{disabled:disabled||stale}),
      button('取消填写',()=>{setDraft(null);setPreview(null);setError('')},{disabled:busy})),
    preview && h('div',{'aria-label':'预览变更',className:'dsh-creative-result'},
      preview.changes?.length?h('ul',null,preview.changes.map((d,i)=>h('li',{key:i},h('b',null,d.path),
        h('div',null,'原值：'+show(d.before)),h('div',null,'采用后：'+show(d.after))))):h('p',null,'没有变化'),
      button('确认采用',()=>apply(preview),{disabled:disabled||stale||!preview.changes?.length}),
      button('关闭预览',()=>setPreview(null))),
    busy && h('p',{role:'status'},'正在处理人物档案…'),
    error && h('p',{role:'alert'},error),notice && h('p',{role:'status'},notice))
}
