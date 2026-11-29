// RUBY 3.1.2 registers an abort-only interceptor. Its complete predicate reads
// the selected chat's persisted mode and does not depend on a rendered frame.
// Windows installed files and their LF repository equivalents.
const rubyModeHashes=new Set(['1be9a2d65626e58c0366e3e9982cb563f2abd5e44c1271228f66b33efd52f11a','95728b2ba569a6afd10aface88ba859abfd16c41df8ef695e8fb27404fb1b75d'])
const rubyChatHashes=new Set(['afb19d2cf0b073ba079c67633ff707c282c95aaba32c29b721c060871fc0dc2a','f3aadb516c62f77da22226142f5da4f8e99a82803da6bb3d15e48cf2eb477303'])
export function supportsRubyGenerationInterceptor(name,version,files){
  return name==='rubyAgentGenerationInterceptor'&&version==='3.1.2'&&rubyModeHashes.has(files?.['src/agent-mode.js'])&&rubyChatHashes.has(files?.['src/agent-chat.js'])
}
export function assertNativeGenerationAllowed(metadata,scripts){
  if(metadata?.extensions?.RubyAnalyzer?.agent?.mode!=='agent')return
  if(scripts.some(isRubyAgentScript))throw Error('RUBY Agent 模式已接管本局生成，请从 RUBY 面板提交任务或先退出 Agent 模式。')
}
export function isRubyAgentScript(script) {
  const source = script?.localExtension || script?.github
  return Boolean(script && script.enabled !== false && supportsRubyGenerationInterceptor(source?.generateInterceptor, source?.version, source?.files))
}
