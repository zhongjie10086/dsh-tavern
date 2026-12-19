// Keep the main view cheap. Only an open panel asks for plugin job receipts.
function tavernActivityRows(view,running,plugins) {
  const rows=[]
  function add(key,name,text,phase='idle',detail='',job=null) {
    rows.push({key,name,text,phase,detail,job})
  }
  const labels={running:'进行中',pending:'排队中','waiting-runtime':'等待插件',failed:'失败',error:'失败',cancelled:'已停止',interrupted:'已中断',completed:'已完成',done:'已完成',idle:'空闲'}
  function task(key,name,status,detail='') {
    const phase=['running','pending','waiting-runtime'].includes(status)?'running':['failed','error','interrupted'].includes(status)?'error':'idle'
    add(key,name,labels[status]||status||'空闲',phase,phase==='error'?detail:'')
  }
  add('body','正文',running?'生成中':view.foregroundError?'生成失败':view.latestAssistantMessageId?'已生成':'等待输入',
    running?'running':view.foregroundError?'error':'idle',running?'':view.foregroundError?.message)
  task('settle','后台结算',view.settleStatus,view.settleError)
  const activity=view.activity
  if(activity?.role&&activity.role!=='settlement'&&(activity.busy||['failed','pending'].includes(activity.phase))) {
    const name={candidate:'候选项','character-design':'人物设计',director:'导演'}[activity.role]||'后台任务'
    task('background',name,activity.busy?'running':activity.phase,activity.reason)
  }
  const review=view.playTools?.review
  if(review) {
    if(review.error||review.status==='running')task('review','导演复盘',review.error?'error':'running',review.error)
    else add('review','导演复盘',review.adopted?'已采用':'待确认')
  }
  for(const [key,name,entry] of [
    ['design','人物设计',view.characterDesignTask],
    ['compaction','上下文压缩',view.contextCompaction?.operation],
    ['db','数据库维护',view.spDatabase?.maintenance],
    ['plot','剧情整理',view.spDatabase?.plotActivity],
    ['plugin','数据库插件',view.spDatabase?.activity]
  ]) {
    if(!entry?.status||entry.status==='idle'||rows.some(row=>row.name===name))continue
    task(key,name,entry.status,entry.error)
  }
  if(view.tavernHelper?.mvuExtraAnalysis)add('mvu','MVU 变量分析','进行中','running')
  if(!plugins)return rows
  const runtime=plugins.runtime||{}
  const failure=runtime.drainError||runtime.initializationError||runtime.mvuValidationReason
  if(failure||runtime.mvuValidationBlocked)add('runtime','插件环境','需处理','error',failure)
  else if(runtime.draining||runtime.busy)add('runtime','插件环境',runtime.draining?'收尾中':runtime.phase==='queued'?'排队中':'执行中','running')
  else add('runtime','插件环境',runtime.ready?'就绪':runtime.generalReady?'部分就绪':runtime.present?'初始化中':'未连接')
  for(const job of plugins.jobs) {
    const name=view.tavernHelperScripts?.find(s=>s.id===job.scriptId)?.name||job.scriptId
    const text=job.status==='completed'?'模型已返回':labels[job.status]||job.status
    const pending=job.unconfirmed&&job.status!=='running'
    add('job:'+job.id,name+(job.background?' · 后台':' · 前台'),text,
      job.status==='running'?'running':pending||['failed','interrupted'].includes(job.status)?'error':'idle',
      [job.error,pending?'脚本处理尚未确认，可到后台脚本设置核对原任务。':''].filter(Boolean).join(' '),job)
  }
  return rows
}

function TavernTaskStatus({sessionId,view,running,inSidebar}) {
  const h=React.createElement, root=React.useRef(null)
  const [open,setOpen]=React.useState(false), [plugins,setPlugins]=React.useState(null)
  const [loadError,setLoadError]=React.useState(''), [actionError,setActionError]=React.useState('')
  const [stopping,setStopping]=React.useState(''), [revision,refresh]=React.useReducer(n=>n+1,0)
  React.useEffect(()=>{
    if(!open)return
    return attachTavernMenu(root.current.firstElementChild,root.current.lastElementChild,()=>setOpen(false))
  },[open])
  React.useEffect(()=>{
    if(!open){setPlugins(null);setLoadError('');return}
    const controller=new AbortController()
    let timer
    async function load() {
      try {
        const data=await rpc('getBackgroundScriptGeneration',{jobsOnly:true},sessionId,{signal:controller.signal})
        if(controller.signal.aborted)return
        setPlugins(data);setLoadError('')
        timer=setTimeout(load,3000)
      }catch(err){if(!controller.signal.aborted)setLoadError(err.message)}
    }
    void load()
    return ()=>{clearTimeout(timer);controller.abort()}
  },[open,sessionId,revision])
  async function stop(id) {
    if(stopping)return
    setStopping(id);setActionError('')
    try {
      const result=await rpc('stopBackgroundScriptGeneration',{id},sessionId)
      if(!result.stopped)setActionError('原任务已变化或已结束，未停止其他任务。')
    }catch(err){setActionError(err.message)}
    finally{setStopping('');refresh()}
  }
  const rows=tavernActivityRows(view,running,open&&!loadError?plugins:null)
  const active=rows.find(row=>!row.job&&row.phase==='running')||rows.find(row=>!row.job&&row.phase==='error')
  const state=active?.phase||'idle'
  const caption=active?active.name+' · '+active.text:'任务状态'
  return h('div',{ref:root,className:'dsh-tavern-task-status'},
    h('button',{type:'button',className:inSidebar?'dsh-tavern-status-settle':'dsh-tavern-choice-trigger',
      'aria-expanded':open,'aria-haspopup':'dialog','aria-label':'任务状态'+(active?'，'+caption:''),
      onClick:()=>setOpen(!open)},h('span',{className:'dsh-tavern-status-dot '+state}),caption,' ▾'),
    open?h('section',{className:'dsh-tavern-task-list',role:'dialog','aria-label':'本局任务',tabIndex:-1},
      h('header',null,h('strong',null,'本局任务'),h('button',{type:'button',className:'dsh-tavern-btn',onClick:()=>{setOpen(false);root.current.firstElementChild.focus()}},'关闭')),
      h('ul',{'aria-live':'polite'},rows.map(row=>h('li',{key:row.key},
        h('span',{className:'dsh-tavern-status-dot '+row.phase}),h('span',null,row.name),h('strong',null,row.text),
        row.detail?h('small',null,row.detail):null,
        row.job?.status==='running'?h('button',{type:'button',className:'dsh-tavern-btn',disabled:!!stopping,'aria-label':'停止 '+row.name,onClick:()=>stop(row.job.id)},row.job.id===stopping?'停止中…':'停止任务'):null
      ))),
      !plugins&&!loadError?h('small',{role:'status'},'正在读取插件任务…'):null,
      loadError?h('div',{role:'alert'},'读取插件任务失败。'+loadError,h('button',{className:'dsh-tavern-btn',type:'button',onClick:refresh},'重新加载')):null,
      actionError?h('p',{role:'alert'},actionError):null,
      !inSidebar&&view.activity?.busy?h(TavernStopBackgroundAction,{sessionId}):null):null)
}
