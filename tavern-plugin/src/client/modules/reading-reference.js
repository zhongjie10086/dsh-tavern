function TavernReadingReference({sessionId,view,running,openTab}) {
  const h=React.createElement
  return h('section',{className:'dsh-tavern-status-section dsh-reading-reference','aria-label':'剧本与文风参考'},
    h('div',{className:'dsh-tavern-status-label'},'剧本与文风参考'),
    h('button',{className:'dsh-tavern-btn',onClick:()=>openTab('dsh-tavern:resources')},'浏览与编辑剧本'),
    h(PlayNovelImport,{sessionId,cardPath:view.card.path||view.cardPath,running:running||view.activity?.busy}),
    h(GameLoreDetails,{title:'随卡文风',component:GameCardStyle,sessionId}),
    view.mode === "script" && view.scriptProgress ? h(ScriptNavigation,{sessionId:sessionId,cursor:view.scriptProgress.cursor,total:view.scriptProgress.totalChunks,chunkSize:view.scriptProgress.chunkSize,busy:running||view.activity?.busy}) : null,
          view.mode === "script" && view.scriptPreview ? h("section", { className: "dsh-tavern-status-section" },
            h("div", { className: "dsh-tavern-status-label" }, "剧本预览"),
            h("div", { className: "dsh-tavern-script-preview" },
              (view.scriptPreview.upcoming || []).map(function (chunk, index) {
                return h("div", { key: chunk.id || index, className: "dsh-tavern-script-chunk" },
                  h("span", { className: "dsh-tavern-script-chunk-label" }, (index === 0 ? "当前召回" : "后续") + " · 第 " + (chunk.order + 1) + " 块"),
                  h("div", { className: "dsh-tavern-script-chunk-text" }, chunk.text)
                );
              })
            )
          ) : null)
}

// Browsing stays paginated. Editing explicitly opens a complete working copy;
// importSource allocates a distinct file and never replaces an existing binding.
function TavernScriptReader({sessionId,page,busy,error,notice,onPage,onBack,onSaved}) {
  const h=React.createElement,confirm=useTavernConfirm(sessionId+'|'+page.path)
  const [copy,setCopy]=React.useState(null)
  const [working,setWorking]=React.useState(false)
  const [issue,setIssue]=React.useState('')
  const disabled=busy||working
  async function run(action) {
    if(disabled)return
    setWorking(true);setIssue('')
    try {await action()} catch(e) {setIssue(e.message)} finally {setWorking(false)}
  }
  function edit() {
    return run(async()=>{
      const {text}=await rpc('getResource',{path:page.path},sessionId)
      setCopy({name:page.title.replace(/\.[^.]+$/,'')+' · 修订.txt',text})
    })
  }
  function save() {
    return run(async()=>{
      const {source}=await rpc('importSource',{payload:copy},sessionId)
      setCopy(null)
      await onSaved(source)
    })
  }
  async function cancel() {
    if(await confirm('放弃这份未保存的剧本副本？'))setCopy(null)
  }
  function button(text,onClick,block=false) {
    return h('button',{type:'button',className:'dsh-tavern-btn',disabled:disabled||block,onClick},text)
  }
  return h('div',{className:'dsh-tavern-resources dsh-script-reader'},
    h('div',{className:'dsh-tavern-status-head'},!copy&&button('← 返回剧本库',onBack),h('div',{className:'dsh-tavern-status-title'},page.title)),
    copy?h('div',{className:'dsh-tavern-resource-body'},
      h('label',{className:'dsh-sp-field'},'副本文件名',h('input',{value:copy.name,maxLength:120,disabled,onChange:e=>setCopy({...copy,name:e.target.value})})),
      h('label',{className:'dsh-sp-field'},'剧本全文',h('textarea',{value:copy.text,rows:18,disabled,onChange:e=>setCopy({...copy,text:e.target.value})})),
      h('p',null,'保存到剧本库。原文件、现有人物卡绑定及游玩进度保持不变。'),
      button('另存为新剧本',save,!copy.name.trim()||!copy.text.trim()),button('取消编辑',cancel)):
      h(React.Fragment,null,
        h('nav',{'aria-label':'剧本分页'},button('上一页',()=>onPage(page.page-1),page.page===0),
          h('span',null,'第 '+(page.page+1)+' / '+page.pages+' 页'),button('下一页',()=>onPage(page.page+1),page.page+1>=page.pages),
          button('编辑全文副本',edit)),
        h('pre',{className:'dsh-tavern-resource-body dsh-tavern-script-preview',key:page.page},page.text)),
    working&&h('p',{role:'status'},'正在处理剧本…'),
    notice&&h('p',{role:'status'},notice),
    (issue||error)&&h('p',{role:'alert'},issue||error))
}
