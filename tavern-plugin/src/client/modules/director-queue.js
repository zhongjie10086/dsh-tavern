function TavernDirectorQueue({state,disabled,save,reviewGuide}) {
  const h=React.createElement
  const [draft,setDraft]=React.useState(null)
  const [notice,setNotice]=React.useState('')
  const lines=draft?.lines || state.guideQueue.map(row=>row.text)
  const stale=draft && draft.expected!==state.queueStamp
  function change(next) {
    setNotice('')
    setDraft({expected:draft?.expected||state.queueStamp,lines:next})
  }
  function move(index,delta) {
    const next=lines.slice(), target=index+delta
    ;[next[index],next[target]]=[next[target],next[index]]
    change(next)
  }
  function button(text,onClick,blocked=false,label=text) {
    return h('button',{type:'button',className:'dsh-tavern-btn',onClick,disabled:disabled||blocked,'aria-label':label},text)
  }
  return h('section',{className:'dsh-director-queue','aria-label':'逐轮 Guide 队列'},
    h('h4',null,'逐轮 Guide 队列 · '+lines.length+' / 20'),
    h('p',{role:'status'},state.paused?'已暂停，队列保留。':state.guideQueue.length?'下一轮优先使用队首，正文保存后推进一条。':'队列为空，下一轮沿用已采用的导演建议。'),
    state.lastGuide && h('p',null,'上轮使用 · '+state.lastGuide),
    ...lines.map((line,index)=>h('div',{className:'dsh-queue-entry',key:index},
      h('label',{className:'dsh-sp-field'},'第 '+(index+1)+' 条',
        h('textarea',{rows:2,maxLength:2000,value:line,disabled,onChange:e=>change(lines.map((text,i)=>index===i?e.target.value:text))})),
      button('上移',()=>move(index,-1),!index,'上移第 '+(index+1)+' 条'),
      button('下移',()=>move(index,1),index===lines.length-1,'下移第 '+(index+1)+' 条'),
      button('移除',()=>change(lines.filter((_,i)=>i!==index)),false,'移除第 '+(index+1)+' 条'))),
    button('添加一条',()=>change([...lines,'']),lines.length>=20),
    reviewGuide && button('将复盘建议加入队尾',()=>change([...lines,reviewGuide]),lines.length>=20),
    button('保存队列',()=>save({kind:'guideQueue',expected:draft.expected,lines},()=>{
      setDraft(null);setNotice('已保存逐轮 Guide 队列')
    }),!draft || stale || lines.some(text=>!text.trim())),
    draft && button('放弃队列编辑',()=>setDraft(null)),
    stale && h('p',{role:'alert'},'剧情或队列已有变化。请保留需要的文字，放弃编辑后重新核对。'),
    notice && h('p',{role:'status'},notice))
}
