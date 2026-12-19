// Like expanded history groups, favorites and compact mode belong to this browser.
function useTavernHistoryFavorites(onError) {
  const h = React.createElement, key = 'dsh-tavern-starred-sessions'
  function read() {
    try {
      const items = JSON.parse(localStorage.getItem(key))
      if (Array.isArray(items)) return new Set(items.filter(id => typeof id === 'string'))
    } catch {}
    return new Set()
  }
  const [favorites,setFavorites] = React.useState(read)
  const [only,setOnly] = React.useState(false)
  const [compact,setCompact] = React.useState(() => tavernPreferenceStorage('getItem',key+'-compact') === '1')
  React.useEffect(() => {
    const sync = e => { if (!e.key || e.key === key) setFavorites(read()) }
    window.addEventListener('storage',sync)
    return () => window.removeEventListener('storage',sync)
  },[])
  function star(id,title) {
    const selected = favorites.has(id)
    const label = (selected?'取消收藏对话':'收藏对话')+' · '+title
    return h('button',{className:'dsh-session-star',type:'button',title:label,'aria-label':label,'aria-pressed':selected,
      onClick() {
        const next = read()
        if (selected) next.delete(id)
        else next.add(id)
        try { localStorage.setItem(key,JSON.stringify([...next])); setFavorites(next) }
        catch { onError('无法保存本机收藏，请检查浏览器存储权限和空间。') }
      }},selected?'★':'☆')
  }
  function controls(disabled) {
    return h('div',{className:'dsh-history-filters'},
      h('button',{type:'button',disabled,'aria-pressed':only,onClick:()=>setOnly(!only),title:'查看本机收藏的对话'},only?'查看全部':'★ 只看收藏'),
      h('button',{type:'button','aria-pressed':compact,onClick:()=>{
        setCompact(!compact); tavernPreferenceStorage('setItem',key+'-compact',compact?'0':'1')
      }},compact?'显示详情':'精简历史'))
  }
  return {star,controls,only,compact,visible:item=>!only || favorites.has(item.sessionId)}
}
