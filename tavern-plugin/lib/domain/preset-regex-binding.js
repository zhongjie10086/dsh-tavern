// SPreset stores an editor copy separately from ST's effective regex list.
export function presetRegexBinding(preset) {
  const prompt = id => preset.prompts?.find(row => row?.identifier === id)?.content
  const legacySettings = prompt('SPresetSettings')
  const settings = preset.extensions?.SPreset ?? (legacySettings ? JSON.parse(legacySettings) : {})
  const legacyRules = prompt('regexes-bindings')
  const bound = settings.RegexBinding?.regexes
  const rules = Array.isArray(bound) && bound.length ? bound
    : legacyRules ? JSON.parse(legacyRules) : bound ?? preset.extensions?.regex_scripts ?? []
  if (!Array.isArray(rules) || rules.some(rule => !rule || typeof rule !== 'object' || Array.isArray(rule))) {
    throw Error('预设绑定的正则列表无效')
  }
  return { settings, rules }
}

export function changePresetRegexBinding(preset, enabled) {
  const { settings, rules } = presetRegexBinding(preset)
  if (!Array.isArray(enabled) || enabled.length !== rules.length || enabled.some(value => typeof value !== 'boolean')) {
    throw Error('预设绑定的正则已变更，请重新加载')
  }
  const next = structuredClone(preset)
  const updated = rules.map((rule, index) => ({ ...rule, disabled: !enabled[index] }))
  const binding = { ...settings, RegexBinding: { ...settings.RegexBinding, regexes: updated } }
  next.extensions = { ...next.extensions, SPreset: binding, regex_scripts: structuredClone(updated) }
  for (const prompt of next.prompts) {
    if (prompt.identifier === 'SPresetSettings') prompt.content = JSON.stringify(binding)
    if (prompt.identifier === 'regexes-bindings') prompt.content = JSON.stringify(updated)
  }
  return next
}

// Serialized into the isolated script document. The native library enforces owner,
// lifecycle, shared-resource permission and the digest of the document read.
export async function showPresetRegexBinding() {
  const manager = globalThis.SillyTavern.getContext().getPresetManager('openai')
  const style = document.createElement('style')
  style.textContent = `
    body { margin: 0; background: #191c25; color: #eff2fa; font: 15px/1.5 system-ui,sans-serif; color-scheme: dark; }
    main { max-width: 56rem; margin: auto; padding: 16px 24px; }
    h2 { margin: 0 0 16px; font-size: 1.3rem; }
    button, select { padding: 5px 10px; margin: 0 8px 8px 0; font: inherit; }
    fieldset { border: 1px solid #4f596c; border-radius: 5px; margin: 6px 0 14px; padding: 8px 12px; }
    label { padding: 4px 0; }
    input { margin-inline-end: 8px; }
  `
  document.head.append(style)
  const panel = document.createElement('main')
  const title = document.createElement('h2')
  title.textContent = '预设内置正则'
  const picker = document.createElement('select')
  picker.setAttribute('aria-label', '预设')
  for (const name of manager.getPresetList().preset_names) picker.add(new Option(name, name))
  picker.value = manager.getSelectedPresetName()
  const reload = document.createElement('button')
  reload.textContent = '重新读取'
  const rules = document.createElement('fieldset')
  const save = document.createElement('button')
  save.textContent = '保存绑定并同步预设正则'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  panel.append(title, picker, reload, rules, save, status)
  document.body.append(panel)
  let readVersion = 0
  async function load() {
    const version = ++readVersion
    const name = picker.value
    rules.replaceChildren()
    save.disabled = true
    status.textContent = ''
    if (!name) return
    try {
      const preset = await manager.readPreset(name)
      if (version !== readVersion) return
      const binding = presetRegexBinding(preset)
      for (const rule of binding.rules) {
        const line = document.createElement('label')
        line.style.display = 'block'
        const active = document.createElement('input')
        active.type = 'checkbox'
        active.checked = rule.disabled !== true
        line.append(active, rule.scriptName || rule.id || '未命名正则')
        rules.append(line)
      }
      save.disabled = false
      if (!binding.rules.length) status.textContent = '此预设还没有绑定正则'
    } catch (error) { if (version === readVersion) status.textContent = error.message }
  }
  reload.onclick = picker.onchange = load
  save.onclick = async () => {
    picker.disabled = reload.disabled = rules.disabled = save.disabled = true
    try {
      await manager.saveRegexBinding(picker.value, Array.from(rules.querySelectorAll('input'), row => row.checked))
      status.textContent = '已保存到预设库。新游戏或显式更新此预设时生效。'
    } catch (error) { status.textContent = error.message }
    finally { picker.disabled = reload.disabled = rules.disabled = save.disabled = false }
  }
  await load()
}
