import {getContext} from '/scripts/extensions.js'
import {initControlAudio} from './modules/control-audio.js'

export async function installSettingsMenu(panel, field, editTemplate) {
  // Retain the upstream four-tab structure, master checkbox and supported
  // control IDs. Unavailable workflows have no actionable controls here.
  const response = await fetch('./settings.html')
  if (!response.ok) throw Error('无法读取小白X原版设置页')
  const source = document.createElement('template')
  source.innerHTML = await response.text()
  const grid = source.content.querySelector('.littlewhitebox.settings-grid')
  const tabs = Array.from(grid.querySelectorAll('.menu-tab'))
  const sections = new Map(tabs.map(tab=>[tab.dataset.target,grid.querySelector('.settings-section.'+tab.dataset.target)]))
  const ctx = getContext()
  const settings = ctx.extensionSettings.LittleWhiteBox ||= {}
  const master = grid.querySelector('#xiaobaix_enabled')
  const editorButton = grid.querySelector('#open_template_editor')
  const switches = [
    ['variablesCore','xiaobaix_variables_core_enabled','template','变量 2.0（手动写入）'],
    ['storySummary','xiaobaix_story_summary_enabled','template','读取已有剧情总结'],
    ['tasks','scheduled_tasks_enabled','task','角色循环任务（手动运行）'],
    ['templateEditor','xiaobaix_template_enabled','js-memory','角色模板编辑']
  ]
  const controls = switches.map(([key,id,section,caption])=>{
    const box = grid.querySelector('#'+id)
    const label = grid.querySelector('label[for="'+id+'"]')
    label.textContent = caption
    label.removeAttribute('data-tooltip')
    return {key,box,label,section,body:panel.querySelector('[data-feature="'+key+'"]')}
  })
  const masterLabel = grid.querySelector('label[for="xiaobaix_enabled"]')
  const guides = field('guides')
  const audio = field('audio')
  for (const section of sections.values()) section.replaceChildren()
  sections.get('js-memory').append(master,masterLabel)
  for (const control of controls) {
    const row = document.createElement('p')
    row.append(control.box,control.label)
    sections.get(control.section).append(row,control.body)
  }
  // Sections are detached from panel during the move.
  grid.querySelector('#wb-editor-button').append(editorButton)
  editorButton.onclick = editTemplate
  sections.get('wallhaven').append(audio,guides)
  const notes = {
    'js-memory':'原版 iframe 楼层渲染和流式替换需要聊天渲染宿主。',
    task:'自动调度、全局和预设任务、TaskJS 需要原版任务运行时。',
    template:'剧情总结与召回需要生成拦截、索引和模型服务。',
    wallhaven:'生成记录、回复进度、绘图及语音服务尚未接入。'
  }
  for (const [key,text] of Object.entries(notes)) {
    const note = document.createElement('p')
    note.textContent = text
    sections.get(key).append(note)
  }
  const status = document.createElement('p')
  status.setAttribute('role','status')
  grid.prepend(status)
  panel.querySelector('h2').after(grid)
  function sync() {
    master.checked = settings.enabled === true
    audio.hidden = !master.checked
    for (const control of controls) {
      control.box.checked = settings[control.key]?.enabled !== false
      control.box.disabled = !master.checked
      control.body.hidden = !master.checked || !control.box.checked
    }
  }
  async function persist(box,key) {
    const target = key ? (settings[key] ||= {}) : settings
    const previous = target.enabled
    target.enabled = box.checked
    sync()
    for (const toggle of [master,...controls.map(control=>control.box)]) toggle.disabled = true
    try { await ctx.saveSettings(); syncRuntime(); status.textContent = '开关已保存' }
    catch (error) {
      if (previous === undefined) delete target.enabled
      else target.enabled = previous
      status.textContent = error.message
    } finally { master.disabled = false; sync() }
  }
  master.onchange = () => persist(master)
  for (const control of controls) control.box.onchange = () => persist(control.box,control.key)
  for (const tab of tabs) {
    tab.setAttribute('role','tab')
    tab.tabIndex = 0
    tab.onclick = () => {
      for (const item of tabs) {
        const active = item === tab
        item.setAttribute('aria-selected',String(active))
        item.classList.toggle('active',active)
        sections.get(item.dataset.target).style.display = active ? 'block' : 'none'
      }
    }
    tab.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {event.preventDefault();tab.click()}
    }
  }
  let audioInstalled = false
  function syncRuntime() {
    const enabled = settings.enabled === true
    if (enabled === window.isXiaobaixEnabled) return
    window.isXiaobaixEnabled = enabled
    if (enabled && !audioInstalled) { initControlAudio(); audioInstalled = true }
    document.dispatchEvent(new CustomEvent('xiaobaixEnabledChanged',{detail:{enabled}}))
  }
  tabs[0].click()
  sync()
  syncRuntime()
}
