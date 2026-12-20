import {createHash} from 'node:crypto'
import {finishJsonDraft} from './json-draft.js'
import {freezeJson,isFrozenJson} from './readonly-json.js'
const object=value=>value!==null&&typeof value==='object'
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const own=(value,key)=>object(value)&&Object.hasOwn(value,key)
export const validResourceDigest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const referenceShape=value=>own(value,'$dshChatResource')&&(own(value,'sha256')||[1,2].includes(value.$dshChatResource))&&Object.keys(value).every(key=>['$dshChatResource','sha256','meta'].includes(key))
const validReference=value=>[1,2].includes(value.$dshChatResource)&&validResourceDigest(value.sha256)
export const contentReference=value=>referenceShape(value)&&validReference(value)
// Only deep-frozen source values enter the encoding cache. Detach the
// caller-visible reference and metadata rows while retaining those values.
const copyReference=ref=>ref.meta?{...ref,meta:ref.meta.map(row=>row.slice())}:{...ref}
const location=sha=>'chat-resources/'+sha+'.json'
function failure(ref,message){
 const resourcePath=location(validResourceDigest(ref?.sha256)?ref.sha256:'[invalid-reference]')
 return Object.assign(new Error(message+'：'+resourcePath+'；请恢复包含 chat-resources 的完整备份'),{code:'DSH_CHAT_RESOURCE_INVALID',resourcePath})
}

// A digest belongs to this store's immutable JSON value. Every read must
// still fetch the current file and match the digest requested at this path.
export function createResourceVerifier(){
 const digests=new WeakMap()
 return (value,expected)=>{
  if(!isFrozenJson(value))return hash(value)===expected
  let actual=digests.get(value)
  if(actual===undefined){actual=hash(value);digests.set(value,actual)}
  return actual===expected
 }
}

/** Storage-only DAG. Explicit link manifests distinguish user data from references. */
export function createContentResourceStore(store){
 const encoded=new WeakMap(),matches=createResourceVerifier()
 const waiters=[];let activeReads=0
 async function readObject(location){
  while(activeReads>=16)await new Promise(resolve=>waiters.push(resolve))
  activeReads++
  try{return await store.readReadonly(location)}finally{activeReads--;waiters.shift()?.()}
 }
 async function raw(ref,allowMissing=false){
  const value=await readObject(location(ref.sha256))
  if(value===undefined&&allowMissing)return undefined
  if(value===undefined||!matches(value,ref.sha256))throw failure(ref,'Chat 资源缺失或校验失败')
  return value
 }
 const rawOnce=async(ref,reads,allowMissing=false)=>{
  const key=location(ref.sha256)
  reads.observe?.(key,ref.sha256)
  if(!reads.has(key))reads.set(key,raw(ref,allowMissing))
  const value=await reads.get(key)
  if(value===undefined&&!allowMissing)throw failure(ref,'Chat 资源缺失或校验失败')
  return value
 }
 async function visit(ref,ancestors,reads,expand){
  if(!referenceShape(ref))return expand?ref:undefined
  if(!isFrozenJson(ref))ref={...ref}
  if(!validReference(ref))throw failure(ref,'Chat 资源引用损坏')
  if(ancestors.has(ref.sha256)||ancestors.size>=256)throw failure(ref,'Chat 资源循环或层数超限')
  const value=await rawOnce(ref,reads)
  // Old flat resources must also expand to independent runtime trees. Only
  // raw reads are shared; a current-state draft must not mutate its checkpoint.
  if(ref.$dshChatResource===1)return expand?freezeJson(object(value)?structuredClone(value):value):undefined
  if(!value||value.$dshChatObject!==2||!own(value,'value')||!Array.isArray(value.links))throw failure(ref,'Chat 资源格式不支持')
  // The JSON contract is a tree: physical dedup must never alias two mutable
  // runtime paths. Clone the small inline body and expand each link separately.
  let result=expand&&object(value.value)?structuredClone(value.value):value.value
  {
   const next=new Set(ancestors).add(ref.sha256),keys=new Set()
   for(const link of value.links){
    if(!link||typeof link.key!=='string'||keys.has(link.key)||!own(result,link.key)||result[link.key]!==null||!contentReference(link.ref))throw failure(ref,'Chat 子资源引用损坏')
    keys.add(link.key)
   }
   const tasks=value.links.map(link=>visit(link.ref,next,reads,expand))
   let children
   try{children=await Promise.all(tasks)}catch(error){await Promise.allSettled(tasks);throw error}
   if(expand){
    for(const [index,link]of value.links.entries())Object.defineProperty(result,link.key,{value:children[index],enumerable:true,configurable:true,writable:true})
    result=freezeJson(result)
   }
  }
  if(ref.meta!==undefined){
   if(!object(result)||Array.isArray(result)||!Array.isArray(ref.meta))throw failure(ref,'Chat 资源元数据损坏')
   const entries=Object.entries(result),keys=new Set(entries.map(([key])=>key))
   for(const entry of ref.meta){
    if(!Array.isArray(entry)||entry.length!==3||typeof entry[0]!=='string'||keys.has(entry[0])||!Number.isSafeInteger(entry[2])||entry[2]<0||entry[2]>entries.length)throw failure(ref,'Chat 资源元数据位置损坏')
    keys.add(entry[0]);entries.splice(entry[2],0,[entry[0],entry[1]])
   }
   return expand?freezeJson(Object.fromEntries(entries)):undefined
  }
  if(expand&&isFrozenJson(result)){
   if(!encoded.has(result))encoded.set(result,new Map())
   encoded.get(result).set('',ref)
  }
  return expand?result:undefined
 }
 const load=(ref,ancestors=new Set(),reads=new Map())=>visit(ref,ancestors,reads,true)
 // Validate the identical graph/metadata contract without materializing a tree
 // that a writer would immediately discard. Every operation still reads storage.
 const verify=(ref,ancestors=new Set(),reads=new Map())=>visit(ref,ancestors,reads,false)
 async function publish(ref,node,reads){
  // A miss still requires locked creation and validation of a concurrent winner.
  if(await rawOnce(ref,reads,true)!==undefined)return
  reads.clear()
  const {sha256}=ref
  await store.updateJson(location(sha256),current=>{if(current!==undefined&&hash(current)!==sha256)throw failure(ref,'Chat 资源内容校验失败');return current===undefined?node:undefined})
 }
 const childOptions=key=>({metadata:(key==='snapshot'||key==='runtimePresetSnapshot')?['createdAt','digest']:[],explicitLinks:true})
 // Cached references must verify in input order. A preceding fresh sibling
 // may recreate a missing file, while a later one must not hide its loss.
 function hasCachedBranch(value){
  if(encoded.has(value))return true
  for(const child of Object.values(value))if(object(child)&&hasCachedBranch(child))return true
  return false
 }
 // One pool per wide, immutable collection. Descendants inherit the in-flight
 // map and stay serial within their worker, so nesting cannot multiply writers.
 async function saveRows(entries,reads){
  const work=entries.entries(),pending=new Map(),parts=[]
  let failed=false
  async function worker(){
   try{
    for(const [index,[key,child]] of work){
     if(failed)return
     parts[index]=await save(child,childOptions(key),reads,pending)
    }
   }catch(error){failed=true;throw error}
  }
  const results=await Promise.allSettled(Array.from({length:4},worker))
  const failure=results.find(result=>result.status==='rejected')
  if(failure)throw failure.reason
  return parts
 }
 async function save(input,{metadata=[],explicitLinks=false}={},reads=new Map(),pending){
  const value=finishJsonDraft(input)
  if(value===undefined||value===null)return value
  const cacheKey=metadata.join(','),cached=isFrozenJson(value)?encoded.get(value)?.get(cacheKey):null
  if(cached){await verify(cached,new Set(),reads);return copyReference(cached)}
  const meta=[],links=[],payload=Array.isArray(value)?[]:object(value)?{}:value
  if(object(value)){
   const entries=Object.entries(value)
   const parts=!pending&&!metadata.length&&entries.length>=16&&isFrozenJson(value)
    &&entries.every(([,child])=>object(child)&&!hasCachedBranch(child))
    ?await saveRows(entries,reads):null
   for(const [index,[key,child]]of entries.entries()){
    if(!Array.isArray(value)&&metadata.includes(key)){meta.push([key,child,index]);continue}
    // Metadata rules never reach arbitrary script variables or table values.
    const part=parts?parts[index]:await save(child,childOptions(key),reads,pending)
    const referenced=part!==child&&contentReference(part)
    Object.defineProperty(payload,key,{value:referenced?null:child,enumerable:true,configurable:true,writable:true})
    if(referenced)links.push({key,ref:part})
   }
  }
  const node={$dshChatObject:2,value:payload,links},text=JSON.stringify(node)
  // A bare storage field has no link manifest. Escape a literal reference
  // there as an ordinary DAG node, even when its JSON is small.
  if(!links.length&&Buffer.byteLength(text)<4096&&(explicitLinks||!referenceShape(value)))return value
  const sha256=createHash('sha256').update(text).digest('hex'),ref={$dshChatResource:2,sha256,...(meta.length?{meta}:{})}
  // Share only an active physical publication. Each position keeps its own
  // ordered reference and metadata, and later traversals recheck storage.
  if(!pending)await publish(ref,node,reads)
  else if(pending.has(sha256))await pending.get(sha256)
  else{
   const writing=publish(ref,node,reads)
   pending.set(sha256,writing)
   try{await writing}finally{pending.delete(sha256)}
  }
  if(isFrozenJson(value)){if(!encoded.has(value))encoded.set(value,new Map());encoded.get(value).set(cacheKey,copyReference(ref))}
  return ref
 }
 async function verifyLeaf(sha256){
  if(!validResourceDigest(sha256))throw failure({},'Chat 资源引用损坏')
  await raw({sha256})
 }
 return {save,load,verify,verifyLeaf}
}
