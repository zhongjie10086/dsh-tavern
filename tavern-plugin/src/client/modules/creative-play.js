function TavernCreativePlay({sessionId,view,blocked}) {
  const h=React.createElement, state=view.playTools
  const defaultDice="观察 | 1d20+2 | 12"
  const [settings,setSettings]=React.useState(null)
  const [guidance,setGuidance]=React.useState("")
  const [span,setSpan]=React.useState("short")
  const [preview,setPreview]=React.useState(null)
  const [origin,setOrigin]=React.useState("")
  const [design,setDesign]=React.useState(null)
  const [busy,setBusy]=React.useState(false)
  const [error,setError]=React.useState("")
  const [notice,setNotice]=React.useState("")
  const draft=settings||{outline:state.outline||"",paused:!!state.paused,autoDirector:!!state.autoDirector,autoDice:!!state.autoDice,dice:state.dice||defaultDice,expected:state.settingsStamp}
  const disabled=busy||blocked
  function edit(key,value){setSettings({...draft,[key]:value})}
  async function run(work) {
    if(disabled)return
    setBusy(true);setError("");setNotice("")
    try{await work()}catch(e){setError(String(e.message||e))}
    finally{setBusy(false)}
  }
  async function change(args) {
    const result=await rpc("changeCreativePlay",args,sessionId)
    liveTavernView.setView(sessionId,result.view)
    return result
  }
  function request(kind){return run(async()=>{
    setPreview(null)
    setOrigin(kind==="director"?"director":"creation")
    setPreview(await rpc("previewCreativePlay",{kind,guidance,horizon:span},sessionId))
  })}
  function openDesign(name) {
    const doc=view.characterDesigns||{},existing=(doc.characters||[]).find(c=>c.name===name)
    const record={name:existing?.name||"",aliases:(existing?.aliases||[]).join("、"),...Object.fromEntries((existing?.sections||[]).map(s=>[s.key,s.text]))}
    setDesign({existing:!!existing,revision:doc.revision||0,record})
    setPreview(null);setError("")
  }
  function designField(key,value){setPreview(null);setDesign({...design,record:{...design.record,[key]:value}})}
  function previewDesign(){return run(async()=>{
    setOrigin("manual")
    const person={...design.record,aliases:design.record.aliases.split(/[、,，]/).map(s=>s.trim()).filter(Boolean)}
    setPreview(await rpc("previewCreativePlay",{kind:"character",draft:[person],designRevision:design.revision},sessionId))
  })}
  async function pauseDirector(){
    try{await change({kind:"pauseDirector"});setSettings(null);setNotice("已暂停本局导演")}
    catch(e){setError(String(e.message||e))}
  }
  function save(){return run(async()=>{await change({kind:"settings",...draft});setSettings(null);setNotice("已保存本局设置")})}
  function adopt(){return run(async()=>{
    const result=await change(preview)
    setPreview(null);if(preview.kind==="character")setDesign(null);setNotice((result.notes||[]).join("\n")||"已采用")
  })}
  function button(label,onClick,extra={}){return h("button",{type:"button",className:"dsh-tavern-btn",disabled,onClick,...extra},label)}
  function checkbox(key,label){return h("label",{className:"dsh-creative-check"},h("input",{type:"checkbox",checked:draft[key],disabled,onChange:e=>edit(key,e.target.checked)}),label)}
  function field(label,body){return h("label",{className:"dsh-sp-field"},label,body)}
  function group(label,...children){return h("details",null,h("summary",null,label),...children)}
  function show(value){return value==null?"（无）":typeof value==="boolean"?(value?"是":"否"):Array.isArray(value)?value.join(" / "):String(value)}
  function checks(rows){return rows?.length?h("ul",null,rows.map((r,i)=>h("li",{key:i},r.label+" · "+r.formula+" ["+r.rolls.join(", ")+"] = "+r.total+" / "+r.threshold+" · "+(r.success?"成功":"失败")))):null}
  function diff() {
    if(!preview)return null
    if(preview.kind==="routes")return h("div",{className:"dsh-creative-routes","aria-label":"剧情路线预览"},
      !Object.values(view.forkTurnsByMessageId||{}).includes(preview.turn)?h("p",null,"本轮暂时没有可用的原生分叉点。请在下一轮正文结算完成后重新预览。"):null,
      preview.proposal.map((r,i)=>h("article",{key:i},h("strong",null,r.title),h("p",null,r.preview),h("p",null,"行动："+r.action),button("分叉试玩「"+r.title+"」",()=>run(()=>tavernConversationForkRequests.request({sessionId,turn:preview.turn,route:{...r,expected:preview.expected,turn:preview.turn}})),{disabled:disabled||!Object.values(view.forkTurnsByMessageId||{}).includes(preview.turn)}))))
    if(preview.kind==="director")return h("div",null,h("p",null,preview.proposal.review),h("p",null,"下一轮 Guide："+preview.proposal.guide),button("采用这条 Guide",adopt))
    return h("div",{"aria-label":"预览变更"},preview.changes?.length?h("ul",null,preview.changes.map((d,i)=>h("li",{key:i},h("b",null,d.path),h("div",null,"原值："+show(d.before)),h("div",null,"采用后："+show(d.after))))):h("p",null,"没有变化"),button("确认采用",adopt,{disabled:disabled||!preview.changes?.length}))
  }
  function resultPanel(key){return preview && origin===key?h("div",{className:"dsh-creative-result"},diff(),button("关闭预览",()=>setPreview(null))):null}
  return h("section",{className:"dsh-tavern-status-section dsh-creative-play","aria-label":"剧情玩法"},
    h("div",{className:"dsh-tavern-status-label"},"剧情玩法"),
    state.route?h("p",null,"分支「"+state.route.title+"」起始行动："+state.route.action):null,
    group("路线与创作预览",
      field("创作要求",h("textarea",{rows:2,maxLength:4000,value:guidance,onChange:e=>setGuidance(e.target.value),placeholder:"输入方向，或要设计的人物及要求"})),
      field("路线跨度",h("select",{value:span,onChange:e=>setSpan(e.target.value)},[["short","短线 · 下一幕"],["medium","中线 · 数轮"],["long","长线 · 跨场景"]].map(([value,label])=>h("option",{key:value,value},label)))),
      button("预览三条路线",()=>request("routes")),button("预览人物设计",()=>request("character")),button("预览台账整理",()=>request("ledger")),resultPanel("creation")),
    group("手工填写人物档案",
      field("要编辑的人物",h("select",{value:design?.existing?design.record.name:"",onChange:e=>openDesign(e.target.value)},h("option",{value:""},"新增人物"),(view.characterDesigns?.characters||[]).map(c=>h("option",{key:c.name,value:c.name},c.name)))),
      !design?button("填写新人物",()=>openDesign("")):h("div",null,
        field("人物姓名",h("input",{value:design.record.name,readOnly:design.existing,onChange:e=>designField("name",e.target.value)})),
        field("别名（用顿号分隔）",h("input",{value:design.record.aliases,onChange:e=>designField("aliases",e.target.value)})),
        ...state.designFields.map(([key,label])=>h("label",{key,className:"dsh-sp-field"},label,h("textarea",{rows:2,value:design.record[key]||"",onChange:e=>designField(key,e.target.value)}))),
        button("预览所填档案",previewDesign),button("取消填写",()=>{setDesign(null);setPreview(null)})),resultPanel("manual")),
    group("故事导演",
      field("本局剧情总纲",h("textarea",{rows:3,maxLength:4000,value:draft.outline,onChange:e=>edit("outline",e.target.value)})),
      checkbox("autoDirector","每轮结算后自动复盘并采用一条 Guide"),checkbox("paused","暂停导演与 Guide"),
      button("保存导演设置",save),state.autoDirector&&!state.paused?button("立即暂停导演",pauseDirector,{disabled:false}):null,button("手动复盘",()=>request("director"),{disabled:disabled||!!settings||!state.outline||state.paused}),
      state.review?h("div",null,h("p",null,state.review.error||state.review.review||(state.review.status==="running"?"正在复盘，可稍后手动复盘":"")),state.review.guide?h("p",null,(state.paused?"已暂停的 Guide：":"本轮 Guide：")+state.review.guide):null):null,resultPanel("director")),
    group("行动检定",
      field("检定规则",h("textarea",{rows:3,value:draft.dice,maxLength:2000,onChange:e=>edit("dice",e.target.value)})),
      h("small",null,"每行一项：名称 | 2d6+1 | 难度。需要改变 MVU 数值时追加 | 路径 | 成功变化 | 失败变化，例如 体力 | 0 | -1。路径相对 stat_data。"),
      checkbox("autoDice","下一轮开始时自动掷骰"),button("保存检定设置",save),button("为下一轮掷骰",()=>run(async()=>{await change({kind:"roll",anchor:state.anchor,dice:draft.dice})})),
      state.pending?h("b",null,"下一轮检定"):null,checks(state.pending),state.lastChecks?h("b",null,"最近完成的检定"):null,checks(state.lastChecks),
      state.receipt?h("p",null,state.receipt.error||state.receipt.changes.map(c=>c.path+" "+c.before+" → "+c.after).join("、")):null),
    group("游玩成就",h("p",null,"本局已完成 "+state.rounds+" 轮正文"),h("ul",null,state.milestones.map(([n,label])=>h("li",{key:n},label+" · "+n+" 轮 · "+(state.earned?.[n]?.at?"已于 "+new Date(state.earned[n].at).toLocaleDateString()+" 解锁":state.rounds>=n?"已解锁":"未解锁"))))),
    busy?h("p",{role:"status"},"正在处理…"):null,error?h("p",{role:"alert",className:"dsh-card-error"},error):null,
    notice?h("p",{role:"status"},notice):null)
}
