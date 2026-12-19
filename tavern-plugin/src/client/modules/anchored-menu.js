// Position in the *visible* viewport, including when a software keyboard is open.
// Keep the original nodes so plugin handlers and open editor dialogs stay attached.
function attachTavernMenu(anchor, menu, close) {
  const doc = anchor.ownerDocument, win = doc.defaultView
  const viewport = win.visualViewport
  const controller = new win.AbortController()
  const listen = (target, event, handler, capture = false) => target?.addEventListener(event,handler,{signal:controller.signal,capture})
  const topLayer = typeof menu.showPopover === 'function'
  const style = menu.style
  if (topLayer) { menu.setAttribute('popover','manual'); menu.showPopover() }
  Object.assign(style,{position:'fixed',inset:'auto',boxSizing:'border-box',margin:'0',minWidth:'0',overflowY:'auto'})
  function position() {
    if (!anchor.isConnected || !menu.isConnected) return
    const left = (viewport?.offsetLeft || 0)+8, top = (viewport?.offsetTop || 0)+8
    const right = left+(viewport?.width || win.innerWidth)-16, bottom = top+(viewport?.height || win.innerHeight)-16
    const rect = anchor.getBoundingClientRect()
    const above = rect.top-top-6, below = bottom-rect.bottom-6
    style.maxWidth = Math.max(0,right-left)+'px'
    style.maxHeight = Math.max(0,Math.min(480,bottom-top))+'px'
    const height = menu.getBoundingClientRect().height
    const up = height > below && above > below
    style.maxHeight = Math.max(0,Math.min(480,bottom-top,Math.max(72,up?above:below)))+'px'
    const box = menu.getBoundingClientRect()
    style.left = Math.max(left,Math.min(rect.left,right-box.width))+'px'
    style.top = Math.max(top,Math.min(up?rect.top-6-box.height:rect.bottom+6,bottom-box.height))+'px'
  }
  function outside(event) {
    if (!menu.contains(event.target) && !anchor.contains(event.target) && !menu.querySelector('dialog[open]')) close()
  }
  const dialog = menu.closest('dialog')
  function items() {
    return [...menu.querySelectorAll('button:not(:disabled),a[href],[role=menuitem]:not(:disabled),.list-group-item')]
      .filter(el=>el.getClientRects().length && el.closest('dialog') === dialog)
  }
  function keys(event) {
    const target = event.target
    if (target.closest?.('dialog') !== dialog || target.isContentEditable || target.closest('textarea,input,select')) return
    if (!menu.contains(target) && !anchor.contains(target)) return
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close(); anchor.focus({preventScroll:true}); return
    }
    if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return
    const list=items(), i=list.indexOf(doc.activeElement)
    event.preventDefault(); event.stopPropagation()
    const next=event.key==='Home'?0:event.key==='End'||(i<0&&event.key==='ArrowUp')?list.length-1:(i+(event.key==='ArrowUp'?-1:1)+list.length)%list.length
    list[next]?.focus()
  }
  listen(win,'resize',position)
  listen(win,'scroll',event=>{if(!menu.contains(event.target))position()},true)
  listen(viewport,'resize',position)
  listen(viewport,'scroll',position)
  listen(doc,'keydown',keys,true)
  listen(doc,'pointerdown',outside,true)
  listen(doc,'focusin',outside,true)
  const observer = new win.ResizeObserver(position)
  observer.observe(menu); observer.observe(anchor)
  position()
  const focusTarget=menu.hasAttribute('tabindex') ? menu : items()[0]
  focusTarget?.focus({preventScroll:true})
  return () => {
    controller.abort()
    observer.disconnect()
    if (topLayer && menu.matches(':popover-open')) menu.hidePopover()
  }
}

function TavernDetailsMenu({className, label, title, menuClass, children}) {
  const root = React.useRef(null)
  React.useEffect(() => {
    const details = root.current
    let release
    const close = () => { details.open = false }
    function toggle() {
      release?.()
      release = details.open ? attachTavernMenu(details.firstElementChild,details.lastElementChild,close) : null
    }
    details.addEventListener('toggle',toggle)
    return () => { details.removeEventListener('toggle',toggle); release?.() }
  },[])
  const h = React.createElement
  return h('details',{className,ref:root},
    h('summary',{'aria-label':title,title},label),
    h('div',{className:menuClass,onClick:e=>{
      if (e.target.closest('button:not(:disabled)') && e.target.closest('dialog') === e.currentTarget.closest('dialog')) root.current.open = false
    }},children))
}

function TavernActionMenu(props) {
  return React.createElement(TavernDetailsMenu, {
    className: props.className || 'dsh-tavern-action-menu',
    label: props.label, menuClass:'dsh-tavern-action-menu-body'
  },props.children)
}
