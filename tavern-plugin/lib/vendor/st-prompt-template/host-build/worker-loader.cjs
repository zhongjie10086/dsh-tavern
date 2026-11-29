const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')

module.exports = function (source) {
  const root = resolve(__dirname, '../upstream')
  const read = name => {
    const path = resolve(root, name)
    this.addDependency(path)
    return readFileSync(path, 'utf8')
  }
  const replace = (text, from, to) => {
    if (text.split(from).length !== 2) throw new Error('Pinned template worker entry changed: ' + from)
    return text.replace(from, () => to)
  }
  // A card frame may have an opaque origin. Package the same local EJS
  // compiler and worker together, without a request to the ST install path.
  const worker = read('dist/ejs.workers.js')
  const script = replace(worker, "importScripts('../src/3rdparty/ejs.js');", read('src/3rdparty/ejs.js'))
  const fixed = replace(script, 'code: e.src', 'code: err.src || null')
  const constructor = `(() => {
    const url = URL.createObjectURL(new Blob([${JSON.stringify(fixed)}], {type:'text/javascript'}));
    try { return new Worker(url); } finally { URL.revokeObjectURL(url); }
  })()`
  let result = replace(source, "new Worker('/scripts/extensions/third-party/ST-Prompt-Template/dist/ejs.workers.js')", constructor)
  return replace(result, 'worker.onerror = (e) => {', `worker.onerror = (e) => {
            for (const pending of taskMap.values()) pending.reject(new Error(e.message || 'EJS worker failed'));
            taskMap.clear();`)
}
