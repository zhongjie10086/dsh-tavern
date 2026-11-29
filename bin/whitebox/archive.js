import {getContext} from '/scripts/extensions.js'
import {normalizeEventStringArray} from './modules/story-summary/data/events.js'
import {readSummaryPackageData} from './modules/story-summary/data/summary-import.js'

export function installSummaryReader(field) {
  let summaryRows = []
  function renderSummary() {
    const query = field('search').value.trim().toLocaleLowerCase()
    const shown = summaryRows.filter(row=>row.text.toLocaleLowerCase().includes(query))
    const result = field('summary-results')
    result.replaceChildren()
    for (const [kind,title] of [['events','剧情'],['characters','人物'],['facts','事实']]) {
      const rows = shown.filter(row=>row.kind === kind)
      if (!rows.length) continue
      const section = document.createElement('details')
      section.open = true
      const heading = document.createElement('summary')
      heading.textContent = title + '（' + rows.length + '）'
      const list = document.createElement('ul')
      for (const row of rows) {
        const item = document.createElement('li')
        item.textContent = row.text
        list.append(item)
      }
      section.append(heading,list)
      result.append(section)
    }
    field('summary-status').textContent = '匹配 ' + shown.length + ' / ' + summaryRows.length
  }
  function loadSummary(data,portable) {
    const rows = []
    const add = (kind,items,parts) => {
      if (!Array.isArray(items)) return
      for (const item of items) {
        if (!item || typeof item !== 'object') continue
        const text = parts(item).filter(v=>typeof v === 'string' && v.trim()).join(' · ')
        if (text) rows.push({kind,text})
      }
    }
    add('events',data.events,event=>[event.timeLabel,event.title,event.summary,...normalizeEventStringArray(event.participants).value])
    const people = normalizeEventStringArray(data.characters?.main ?? data.characters).value
    rows.push(...people.map(text=>({kind:'characters',text})))
    add('facts',data.facts,fact=>portable?[fact['人物名字'],fact['种类'],fact['描述']]:[fact.s,fact.p,fact.o])
    summaryRows = rows
    field('search').value = ''
    renderSummary()
  }
  field('chat-summary').onclick = () => {
    const data = getContext().chatMetadata.extensions?.LittleWhiteBox?.storySummary?.json
    loadSummary(data || {},false)
    if (!data) field('summary-status').textContent = '当前聊天没有已保存的剧情总结'
  }
  field('summary-file').onchange = async event => {
    const file = event.target.files[0]
    if (!file) return
    try {
      loadSummary(readSummaryPackageData(JSON.parse(await file.text())),true)
    } catch (error) {field('summary-status').textContent = error.message}
    finally {event.target.value = ''}
  }
  field('search').oninput = renderSummary
}
