import {getContext} from '/scripts/extensions.js'

export function installLocalAudio(field) {
  const audioUrls = new Map()
  const fileSources = new Map()
  // The original /xbaudio accepts HTTP(S) addresses. Give selected Files an
  // extension-local address, and resolve it to the actual blob in this frame's
  // media element. Playback stays inside the existing media CSP.
  const NativeAudio = window.Audio
  const nativeSrc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src')
  window.Audio = new Proxy(NativeAudio,{construct(target,args) {
    const media = Reflect.construct(target,args)
    let alias
    Object.defineProperty(media,'src',{
      configurable:true,
      get() {
        const src = nativeSrc.get.call(media)
        return alias && fileSources.get(alias) === src ? alias : src
      },
      set(value) {
        alias = fileSources.has(value) ? value : undefined
        nativeSrc.set.call(media,alias ? fileSources.get(alias) : value)
      }
    })
    return media
  }})
  function releaseAudioFile(alias) {
    if (!fileSources.has(alias)) return
    URL.revokeObjectURL(fileSources.get(alias))
    fileSources.delete(alias)
  }
  function releaseAudioUrls() {
    for (const alias of audioUrls.values()) releaseAudioFile(alias)
    audioUrls.clear()
  }
  window.addEventListener('pagehide',releaseAudioUrls,{once:true})
  document.addEventListener('xiaobaixEnabledChanged',event=>{if (!event.detail?.enabled) releaseAudioUrls()})
  const audioCmd = async source => {
    const result = await getContext().executeSlashCommandsWithOptions(source)
    const message = String(result?.pipe ?? '')
    if (result?.isError || /^错误[:：]/.test(message)) throw Error(message || '音频命令执行失败')
    return message
  }
  field('play').onclick = async () => {
    const area = field('area').value
    const selected = field('file').files[0]
    if (!selected) { field('audio-status').textContent = '请先选择本地音频'; return }
    const url = 'https://local-extension.invalid/audio/' + crypto.randomUUID()
    fileSources.set(url,URL.createObjectURL(selected))
    try {
      await audioCmd('/xbaudio play=on area=' + area + ' ' + url)
      if (audioUrls.has(area)) releaseAudioFile(audioUrls.get(area))
      audioUrls.set(area,url)
      field('audio-status').textContent = '正在播放 ' + selected.name
    } catch (error) { releaseAudioFile(url);field('audio-status').textContent = error.message }
  }
  field('stop').onclick = async () => {
    try { field('audio-status').textContent = await audioCmd('/xbaudio play=off area=' + field('area').value) }
    catch (error) { field('audio-status').textContent = error.message }
  }
}
