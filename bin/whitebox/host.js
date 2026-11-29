// Imported only by modules in the named LittleWhiteBox offline package.
import {getContext as context} from '/scripts/extensions.js'
export {extension_settings} from '/scripts/extensions.js'
export {characters, this_chid, eventSource, event_types, saveSettingsDebounced} from '/script.js'

export {SlashCommand} from '/scripts/slash-commands/SlashCommand.js'
export {SlashCommandParser} from '/scripts/slash-commands/SlashCommandParser.js'
export {ARGUMENT_TYPE,SlashCommandArgument,SlashCommandNamedArgument} from '/scripts/slash-commands/SlashCommandArgument.js'

export const selected_group = context().groupId ?? null
export const POPUP_TYPE = context().POPUP_TYPE
export const SlashCommandAbortController = AbortController
export const writeExtensionField = (...args) => context().writeExtensionField(...args)
export const getContext = () => {
  const live = context()
  const projected = Object.create(live)
  projected.executeSlashCommands = (source, _handleParserErrors, _scope, _controller, _progress, controller) => {
    if (controller) throw Error('当前斜杠命令宿主仅支持无取消控制器的手动运行')
    return live.executeSlashCommandsWithOptions(source)
  }
  return projected
}
export function findChar({name,allowAvatar=true,insensitive=true} = {}) {
  const key = value => insensitive ? String(value).toLowerCase() : String(value)
  return context().characters.find(card => key(card.name) === key(name) || allowAvatar && key(card.avatar) === key(name))
}
export function updateMessageBlock(id, message) {
  const block = document.querySelector('#chat .mes[mesid="' + CSS.escape(String(id)) + '"] .mes_text')
  if (block) block.textContent = String(message.mes ?? '')
}
export function download(text, name, type) {
  if (type !== 'application/json' || !window.__dshDownloadText(text,name)) throw Error('无法导出模板 JSON')
}
export async function callGenericPopup(content, type, initial, options = {}) {
  if (type !== POPUP_TYPE.CONFIRM) return context().callGenericPopup(content,type,initial,options)
  const dialog = document.createElement('dialog')
  dialog.className = 'whitebox-template-dialog'
  const controls = document.createElement('footer')
  for (const [value,label] of [['cancel',options.cancelButton || '取消'],['save',options.okButton || '保存']]) {
    const button = document.createElement('button')
    button.textContent = label
    button.onclick = () => dialog.close(value)
    controls.append(button)
  }
  dialog.append(content[0],controls)
  document.body.append(dialog)
  return new Promise((resolve,reject) => {
    dialog.addEventListener('close', () => {dialog.remove();resolve(dialog.returnValue === 'save')},{once:true})
    try {dialog.showModal()} catch (error) {dialog.remove();reject(error)}
  })
}
