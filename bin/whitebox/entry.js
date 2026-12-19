// This entry runs inside the existing script-library frame. Its relative imports
// come from the user-selected LittleWhiteBox installation.
import {getContext} from '/scripts/extensions.js'
import './dsh-whitebox-host.js'
import {installSettingsMenu} from './dsh-whitebox-menu.js'
import {installSummaryReader} from './dsh-whitebox-archive.js'
import {installLocalAudio} from './dsh-whitebox-audio.js'
import {openEditor} from './modules/template-editor/template-editor.js'
import {extensionFolderPath} from './core/constants.js'
import {previewState} from './modules/variables/state2/preview.js'
import {createStateApi, cleanupStateService} from './modules/variables/state2/service.js'
import {getTaskTriggerTiming} from './modules/scheduled-tasks/task-trigger.js'

const menu = document.createElement('button')
menu.textContent = '小白X 离线工具'
document.querySelector('#extensionsMenu').append(menu)
const panel = document.createElement('section')
panel.id = 'whitebox-offline'
panel.hidden = true
panel.innerHTML = `<h2>小白X 离线工具</h2>
<details open data-feature="variablesCore"><summary>变量 2.0</summary>
<label>输入格式 <select id="wb-format"><option value="text">正文 &lt;state&gt;</option><option value="json">JSON 操作</option></select></label>
<textarea rows="8" aria-label="状态输入" id="wb-input"></textarea>
<button id="wb-last">载入最后一条消息</button> <button id="wb-preview">预演变量变化</button> <button id="wb-apply">写入当前楼层</button>
<pre aria-live="polite" id="wb-result"></pre></details>
<details open data-feature="tasks"><summary>角色循环任务</summary><button id="wb-refresh">读取当前角色任务</button>
<p>查看角色任务，或保存一份供当前聊天手动运行的命令。</p>
<label>任务 <select id="wb-tasks"></select></label><p id="wb-timing"></p>
<textarea rows="6" aria-label="任务命令" id="wb-commands"></textarea>
<button id="wb-save">保存任务命令</button> <button id="wb-run">手动运行斜杠命令</button><p role="status" id="wb-task-status"></p></details>
<details open data-feature="storySummary"><summary>剧情总结档案</summary>
<button id="wb-chat-summary">读取当前聊天总结</button> <label>打开原版记忆包 <input type="file" id="wb-summary-file" accept=".json,application/json"></label>
<label>筛选剧情、人物和事实 <input type="search" id="wb-search"></label><p role="status" id="wb-summary-status"></p>
<div id="wb-summary-results"></div></details>
<details open data-feature="templateEditor"><summary>角色模板</summary><p>编辑模板、匹配规则和应用范围，设置保存在当前聊天的角色绑定中。</p>
<span id="wb-editor-button"></span><p role="status" id="wb-template-status"></p></details>
<details open id="wb-audio"><summary>音频控制</summary>
<label>本地音频 <input type="file" id="wb-file" accept="audio/*"></label>
<label>声道 <select id="wb-area"><option value="primary">主声道</option><option value="secondary">副声道</option></select></label>
<button id="wb-play">播放</button> <button id="wb-stop">停止</button><p role="status" id="wb-audio-status"></p></details>
<details open id="wb-guides"><summary>原包使用说明</summary><label>文档 <select id="wb-guide"><option value="state">变量 2.0</option><option value="tasks">循环任务</option></select></label>
<button id="wb-read">读取文档</button><pre id="wb-doc"></pre></details>
<p>此工具包仅加载以上离线模块。完整工作台、生成拦截、绘图和语音需要各自的宿主服务。</p>`
const style = document.createElement('style')
style.textContent = '#whitebox-offline {padding:12px;max-width:58rem} #whitebox-offline details {padding:.7rem 0;border-bottom:1px solid #888} #whitebox-offline summary {cursor:pointer;font-weight:bold} #whitebox-offline label {display:block;margin:.7rem 0} #whitebox-offline textarea {box-sizing:border-box;width:100%;display:block;margin:.5rem 0;font:inherit} #whitebox-offline pre {white-space:pre-wrap;overflow-wrap:anywhere;max-height:45vh;overflow:auto}'
style.textContent += '.whitebox-template-dialog{box-sizing:border-box;width:min(48rem,95vw);max-height:90vh;overflow:auto;border:1px solid #747a83;border-radius:.5rem;background:#242930;color:#f4f4f4;padding:1.2rem;font:inherit}.whitebox-template-dialog textarea{box-sizing:border-box;width:100%;font:inherit}.whitebox-template-dialog .flex-container{display:flex;gap:.5rem;align-items:center}.whitebox-template-dialog .flexFlowColumn{flex-direction:column;align-items:stretch}.whitebox-template-dialog footer{position:sticky;bottom:0;display:flex;justify-content:flex-end;gap:.7rem;padding:.8rem;background:inherit}.whitebox-template-dialog button{font:inherit}'
style.textContent += '#whitebox-offline .settings-menu-vertical{display:flex;flex-wrap:wrap;gap:.4rem;margin:.8rem 0} #whitebox-offline .menu-tab{cursor:pointer;padding:.45rem .7rem;border:1px solid #657078;border-radius:.4rem} #whitebox-offline .menu-tab.active{background:#405c68;color:#fff;border-color:#96cee5} #whitebox-offline .settings-section label{display:inline} #whitebox-offline .settings-section input[type=checkbox]{margin-right:.4rem}'
style.textContent += 'body.whitebox-open #extensionsMenu,body.whitebox-open #send_form,body.whitebox-open #extensions_settings2,body.whitebox-open #chat{display:none}#whitebox-offline{margin:auto}#whitebox-offline h2{font-size:1.25rem}#whitebox-offline button:not(.menu-tab),#whitebox-offline select,#whitebox-offline input[type=search],.whitebox-template-dialog button{font:inherit;line-height:1.35;padding:.35rem .6rem;border:1px solid #626c75;border-radius:.3rem;background:#293642;color:#f5f5f5}#whitebox-offline button:disabled{opacity:.55}#whitebox-offline input[type=file]{max-width:100%}#whitebox-offline input:focus-visible,#whitebox-offline button:focus-visible,#whitebox-offline .menu-tab:focus-visible{outline:2px solid #8ecde5}'
document.head.append(style)
document.querySelector('#extensions_settings').append(panel)
const field = id => panel.querySelector('#wb-' + id)
menu.onclick = () => { panel.hidden = false; document.body.classList.add('whitebox-open') }

await installSettingsMenu(panel, field, editTemplate)
installSummaryReader(field)
installLocalAudio(field)

const templatePath = extensionFolderPath + '/modules/template-editor/template-editor.html'
const nativeFetch = window.fetch.bind(window)
window.fetch = (resource, options) => {
  if (resource === templatePath) return nativeFetch(new URL('./modules/template-editor/template-editor.html', import.meta.url))
  return nativeFetch(resource, options)
}
async function editTemplate(event) {
  const button = event.currentTarget
  button.disabled = true
  field('template-status').textContent = ''
  try { await openEditor() } catch (error) { field('template-status').textContent = error.message }
  finally { button.disabled = false }
}

field('last').onclick = () => {
  const message = getContext().chat.at(-1)
  if (!message) { field('result').textContent = '当前聊天没有消息'; return }
  field('format').value = 'text'
  field('input').value = message.mes
}
field('preview').onclick = () => {
  try {
    const value = field('input').value.trim()
    if (!value) throw Error('请先输入状态正文或 JSON 操作')
    const request = field('format').value === 'json' ? {input:value} : {text:value}
    const result = previewState({...request, ctx:getContext()})
    field('result').textContent = JSON.stringify(result, null, 2)
  } catch (error) { field('result').textContent = error.message }
}

field('apply').onclick = async () => {
  field('apply').disabled = true
  try {
    const live = getContext()
    const context = Object.create(live)
    let saved
    // The original service checks the identity of its chat array, then calls
    // saveChat on flush. Keep this operation's projection until it is written.
    Object.defineProperties(context, {
      chat:{value:live.chat},
      saveChat:{value:() => (saved = live.saveChat())}
    })
    const api = createStateApi({context:() => context})
    const value = field('input').value
    let receipt
    try {
      receipt = field('format').value === 'json' ? api.apply(value) : api.applyText(value)
    } finally {
      cleanupStateService()
    }
    await saved
    field('result').textContent = JSON.stringify(receipt, null, 2)
  } catch (error) { field('result').textContent = error.message }
  finally { field('apply').disabled = false }
}

let snapshot
const taskField = 'xiaobaix-tasks'
const cardTasks = ctx => ctx.characters[0]?.data?.extensions?.[taskField]?.tasks
function selectTask() {
  const task = snapshot?.tasks[Number(field('tasks').value)]
  field('commands').value = task?.commands ?? ''
  field('timing').textContent = task ? [task.disabled ? '已停用' : '已启用', getTaskTriggerTiming(task, 'character'), '间隔 ' + task.interval].join(' · ') : ''
  field('save').disabled = !task
  field('run').disabled = !task
}
function refreshTasks() {
  const ctx = getContext()
  const tasks = cardTasks(ctx)
  field('tasks').replaceChildren()
  snapshot = undefined
  if (Array.isArray(tasks)) {
    snapshot = {chatId:ctx.chatId, avatar:ctx.characters[0].avatar, tasks:structuredClone(tasks)}
    tasks.forEach((task, index) => field('tasks').add(new Option(task.name, String(index))))
  }
  selectTask()
  field('task-status').textContent = snapshot?.tasks.length ? '' : '当前角色没有循环任务'
}
field('refresh').onclick = refreshTasks
field('tasks').onchange = selectTask
field('run').disabled = true
field('run').onclick = async () => {
  field('run').disabled = true
  try {
    const ctx = getContext()
    if (!snapshot || ctx.chatId !== snapshot.chatId || ctx.characters[0]?.avatar !== snapshot.avatar) {
      throw Error('当前角色已变化，请重新读取')
    }
    const source = field('commands').value.trim()
    if (!source.startsWith('/') || /<<\/?taskjs>>/i.test(source)) throw Error('此入口仅支持斜杠命令。TaskJS 请使用角色卡自带的任务脚本。')
    const result = await ctx.executeSlashCommandsWithOptions(ctx.substituteParams(source))
    if (result?.isError) throw Error(String(result.errorMessage || result.pipe || '执行失败'))
    field('task-status').textContent = '命令已执行 ' + String(result?.pipe ?? '')
  } catch (error) { field('task-status').textContent = error.message }
  finally { field('run').disabled = !snapshot?.tasks.length }
}
field('save').disabled = true
field('save').onclick = async () => {
  field('save').disabled = true
  try {
    const ctx = getContext()
    const current = cardTasks(ctx)
    const index = Number(field('tasks').value)
    if (!snapshot || ctx.chatId !== snapshot.chatId || ctx.characters[0]?.avatar !== snapshot.avatar ||
        JSON.stringify(snapshot.tasks) !== JSON.stringify(current)) throw Error('角色或任务已变化，请重新读取')
    const tasks = structuredClone(current)
    tasks[index].commands = field('commands').value
    const value = {...ctx.characters[0].data.extensions[taskField], tasks}
    await ctx.writeExtensionField(ctx.characterId, taskField, value)
    snapshot.tasks = tasks
    field('task-status').textContent = '任务命令已保存到当前聊天'
  } catch (error) { field('task-status').textContent = error.message }
  finally {field('save').disabled = !snapshot?.tasks.length}
}
field('read').onclick = async () => {
  try {
    const response = field('guide').value === 'tasks'
      ? await fetch('./docs/user/tasks.md')
      : await fetch('./docs/user/variables-v2.md')
    if (!response.ok) throw Error('读取原包文档失败')
    field('doc').textContent = await response.text()
  } catch (error) { field('doc').textContent = error.message }
}
