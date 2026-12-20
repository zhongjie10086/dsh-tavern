import {createHash} from 'node:crypto'
import {createContentResourceStore,contentReference,createResourceVerifier,validResourceDigest} from './content-resource-store.js'
import {finishJsonDraft} from './json-draft.js'
import {freezeJson} from './readonly-json.js'

const object=value=>value!==null&&typeof value==='object'
const plain=value=>object(value)&&!Array.isArray(value)
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const location=sha=>'resource-versions/'+sha+'.json'
const own=(value,key)=>object(value)&&Object.hasOwn(value,key)
const kinds=new Set(['preset','scripts','script-history','worldbooks','card-context'])
export const versionOverlay=value=>plain(value)&&value.$dshResourceOverlay===1&&kinds.has(value.kind)
function invalid(ref,message){
 const resourcePath=location(validResourceDigest(ref?.sha256)?ref.sha256:'[invalid-reference]')
 return Object.assign(Error(message+'：'+resourcePath+'；请恢复包含 resource-versions 和 chat-resources 的配套完整备份'),{code:'DSH_RESOURCE_VERSION_INVALID',resourcePath})
}

// Separate only fields whose storage role is known. Variable names/content are
// never used to infer story state. Unknown worldbook fields remain in the overlay.
function split(kind,input){
 const overrides=[]
 function strip(value,path,predicate,descend){
  if(!object(value))return value
  const result=Array.isArray(value)?[]:{}
  for(const [index,[key,child]]of Object.entries(value).entries()){
   const part=path.concat(Array.isArray(value)?Number(key):key)
   if(predicate(key,child)){overrides.push({path:part,index,value:child});continue}
   Object.defineProperty(result,key,{value:descend?descend(child,part,key):child,enumerable:true,writable:true,configurable:true})
  }
  return result
 }
 function tree(value,path){
  if(Array.isArray(value))return value.map((item,index)=>tree(item,path.concat(index)))
  if(!plain(value))return value
  return strip(value,path,key=>key==='data',(child,part,key)=>key==='scripts'&&value.type==='folder'?tree(child,part):child)
 }
 function library(value,path){
  if(!plain(value))return value
  return strip(value,path,()=>false,(child,part,key)=>key==='characters'&&plain(child)?strip(child,part,()=>false,(rows,p)=>tree(rows,p)):['global','preset','character','chat'].includes(key)?tree(child,part):child)
 }
 if(kind==='preset')return {base:strip(input,[],key=>['createdAt','digest'].includes(key),(child,path,key)=>key==='scriptLibrary'?library(child,path):child),overrides}
 if(kind==='scripts')return {base:library(input,[]),overrides}
 if(kind==='script-history')return {base:Array.isArray(input)?input.map((row,index)=>strip(row,[index],key=>['at'].includes(key),(child,path,key)=>key==='trees'?(Array.isArray(child)?tree(child,path):library(child,path)):child)):input,overrides}
 if(kind==='worldbooks')return {base:strip(input,[],key=>key!=='books',(books,path)=>!plain(books)?books:strip(books,path,()=>false,(book,p)=>strip(book,p,key=>!['base','source','name','baseDigest'].includes(key)))),overrides}
 return {base:input,overrides}
}

// The definition contains only the ordered book map and the shared fields of
// each book. Decoding keeps their immutable values by identity under overlays.
function sameWorldbookDefinition(before, next) {
 if (!plain(before?.books) || !plain(next?.books) || Object.keys(before).length !== 1 || Object.keys(next).length !== 1) return false
 const oldKeys = Object.keys(before.books), keys = Object.keys(next.books)
 if (oldKeys.length !== keys.length) return false
 return keys.every((key, index) => {
  const oldBook = before.books[key], book = next.books[key]
  if (oldKeys[index] !== key || !plain(oldBook) || !plain(book)) return false
  const oldFields = Object.keys(oldBook), fields = Object.keys(book)
  return oldFields.length === fields.length && fields.every((field, i) =>
   field === oldFields[i] && book[field] === oldBook[field])
 })
}

function applyOverlay(input,rows,ref){
 if(!Array.isArray(rows))throw invalid(ref,'资源本局改动格式无效')
 let result=input
 const paths=new Set()
 // Path copying preserves JSON tree independence without cloning unchanged
 // script source and worldbook bodies once per individual override.
 for(const row of rows){
  if(!row||!Array.isArray(row.path)||!row.path.length||row.path.length>256||!Number.isSafeInteger(row.index)||row.index<0||!own(row,'value'))throw invalid(ref,'资源本局改动路径无效')
  const identity=JSON.stringify(row.path)
  if(paths.has(identity)||row.path.some(key=>typeof key!=='string'&&(!Number.isSafeInteger(key)||key<0)))throw invalid(ref,'资源本局改动路径重复或无效')
  paths.add(identity)
  function insert(value,depth){
   const key=row.path[depth]
   if(!object(value)||Array.isArray(value)&&(!Number.isSafeInteger(key)||key<0))throw invalid(ref,'资源本局改动目标无效')
   if(depth<row.path.length-1){
    if(!own(value,key))throw invalid(ref,'资源本局改动父项缺失')
    const copy=Array.isArray(value)?value.slice():{...value}
    Object.defineProperty(copy,key,{value:insert(value[key],depth+1),enumerable:true,writable:true,configurable:true});return copy
   }
   if(own(value,key)||Array.isArray(value))throw invalid(ref,'资源本局改动覆盖了版本定义')
   const entries=Object.entries(value)
   if(row.index>entries.length)throw invalid(ref,'资源本局改动顺序无效')
   entries.splice(row.index,0,[key,row.value]);return Object.fromEntries(entries)
  }
  result=insert(result,0)
 }
 return freezeJson(result)
}

/** One immutable version plus explicit per-instance overrides for every supported
 * resource kind. Following/pinning remains a game binding policy; loading a save
 * never silently resolves a newer public resource or changes its plot state. */
export function createResourceVersionStorage(store){
 const resources=createContentResourceStore(store),matches=createResourceVerifier()
 const decodedWorldbooks=new WeakMap()
 async function encode(kind,input,previous,context={objects:new Map()}){
  if(!kinds.has(kind))throw Error('未知资源版本类别')
  if(input===undefined||input===null)return input
  const value=finishJsonDraft(input),parts=split(kind,value)
  const prior=kind==='worldbooks'&&decodedWorldbooks.get(previous)
  let sha256
  if(prior&&sameWorldbookDefinition(prior.definition,parts.base)&&await readVersion(prior.ref,context,false,true)){
   sha256=prior.ref.sha256
  }else{
   const definition=await resources.save(parts.base,{explicitLinks:true},context.objects),record={$dshResourceVersion:1,kind,definition,reference:definition!==parts.base&&contentReference(definition)}
   sha256=hash(record)
   const ref={kind,sha256}
   if(await readVersion(ref,context,false,true)===undefined){
    context.objects.clear()
    await store.updateJson(location(sha256),previous=>{if(previous!==undefined&&hash(previous)!==sha256)throw invalid(ref,'资源版本校验失败');return previous===undefined?record:undefined})
   }
  }
  const overrides=await resources.save(parts.overrides,{explicitLinks:true},context.objects)
  return {$dshResourceOverlay:1,kind,version:sha256,overrides,overrideReference:overrides!==parts.overrides&&contentReference(overrides)}
 }
 async function versionRecord(ref,context,allowMissing=false){
  if(!validResourceDigest(ref.sha256))throw invalid(ref,'资源版本编号无效')
  const key=location(ref.sha256)
  context?.objects.observe?.(key,ref.sha256,ref.kind)
  if(context&&!context.objects.has(key))context.objects.set(key,store.readReadonly(location(ref.sha256)))
  const row=await (context?context.objects.get(key):store.readReadonly(location(ref.sha256)))
  if(row===undefined&&allowMissing)return undefined
  if(!plain(row)||row.$dshResourceVersion!==1||row.kind!==ref.kind||!own(row,'definition')||!matches(row,ref.sha256))throw invalid(ref,'资源版本缺失或校验失败')
  if(row.reference!==undefined&&typeof row.reference!=='boolean'||row.reference&&!contentReference(row.definition))throw invalid(ref,'资源版本定义引用损坏')
  return row
 }
 async function readVersion(ref,context,expand=true,allowMissing=false){
  const row=await versionRecord(ref,context,allowMissing)
  if(row===undefined)return undefined
  if(!expand){if(row.reference)await resources.verify(row.definition,new Set(),context?.objects);return row}
  return row.reference?await resources.load(row.definition,new Set(),context?.objects):structuredClone(row.definition)
 }
 async function decode(value,kind,context){
  if(!versionOverlay(value)||value.kind!==kind)throw invalid({sha256:value?.version},'资源版本类别或覆盖格式无效')
  const ref={kind,sha256:value.version}
  if(value.overrideReference!==undefined&&typeof value.overrideReference!=='boolean'||value.overrideReference&&!contentReference(value.overrides))throw invalid(ref,'资源本局改动引用损坏')
  const definition=await readVersion(ref,context)
  const overrides=value.overrideReference?await resources.load(value.overrides,new Set(),context?.objects):structuredClone(value.overrides)
  const result=applyOverlay(definition,overrides,ref)
  if(kind==='worldbooks'&&plain(result))decodedWorldbooks.set(result,{definition,ref})
  return result
 }
 async function verifyLeaf(sha256,kind){await versionRecord({sha256,kind})}
 return {encode,decode,verifyLeaf}
}
