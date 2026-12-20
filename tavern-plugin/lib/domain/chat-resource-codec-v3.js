import {createProfileDataStore} from '../profile-data-store.js'
import {finishJsonDraft,immutableJsonSnapshot} from './json-draft.js'
import {isFrozenJson} from './readonly-json.js'
import {createContentResourceStore,contentReference} from './content-resource-store.js'
import {createResourceVersionStorage} from './resource-version-storage.js'

const fields=new Set(['runtimePresetSnapshot','tavernScriptTrees','tavernScriptHistory','openingWorldbookSnapshot','worldbookState','spDatabase','cardContextSnapshot'])
const versionKinds={runtimePresetSnapshot:'preset',tavernScriptTrees:'scripts',tavernScriptHistory:'script-history',worldbookState:'worldbooks',cardContextSnapshot:'card-context'}
const displayFields=new Set(['displayRuntime','displayText','displayParts','tavernTemplateDisplay'])
const object=value=>value!==null&&typeof value==='object'
const rootAt=path=>path.length===0||path.length===4&&path[0]==='timeline'&&path[1]==='checkpoints'&&Number.isInteger(Number(path[2]))&&path[3]==='before'
const derivedAt=path=>path[0]==='resolvedRuntimePreset'
const messageRoot=path=>path.length===2&&path[0]==='messages'&&Number.isInteger(Number(path[1]))
const invalid=()=>Object.assign(Error('资源版本快照格式无效；请恢复配套完整备份'),{code:'DSH_RESOURCE_VERSION_INVALID'})
// One physical read per path within a single traversal. Writers invalidate
// the batch on each file creation. The two publication reads start afresh.
const readContext=()=>({objects:new Map()})

/** v3 uses explicit resource definitions and local overlays. Legacy v1/v2 CAS
 * remains readable; plot state and unknown variable objects are never reclassified. */
export function createChatResourceCodecV3({dataRoot,store=createProfileDataStore({dataRoot}),pageReads}){
 const resources=createContentResourceStore(store),versions=createResourceVersionStorage(store)
 // A page owns the encoded fields, the previous immutable Chat and its proofs.
 // Record even a cache hit within the traversal: two different positions may
 // depend on the same child, and only one of them may survive a later edit.
 async function decodeField(value,path,kind,context){
  const page=context.page
  const expand=()=>kind?versions.decode(value,kind,context):resources.load(value,new Set(),context.objects)
  if(!page||!page.remaining)return expand()
  const key=JSON.stringify(path),previous=page.previous?.get(key)
  if(previous&&previous.size<=page.remaining){
   let encoded=page.encoded,decoded=page.base
   for(const part of path){encoded=encoded[part];decoded=decoded[part]}
   if(page.same(encoded,value)){
    for(const [name,leaf] of previous)context.pending.set(name,leaf)
    page.remaining-=previous.size
    page.next.set(key,previous)
    return decoded
   }
  }
  const dependencies=new Map()
  context.objects.observe=(name,sha256,kind)=>{
   if(dependencies.size<=page.remaining&&!dependencies.has(name))dependencies.set(name,{sha256,kind})
  }
  try{
   const result=await expand()
   if(dependencies.size&&dependencies.size<=page.remaining){
    page.remaining-=dependencies.size
    page.next.set(key,dependencies)
   }
   return result
  }finally{delete context.objects.observe}
 }
 // When a verified reference tree is unchanged, matching every current
 // logical digest proves the same graph, link order, metadata and overlays.
 // Freshly expanded fields already checked their own files in this traversal.
 async function verifyRetained(context){
  const entries=context.pending.entries()
  const workers=Array.from({length:Math.min(context.pending.size,16)},async()=>{
   for(const [name,{sha256,kind}] of entries){
    if(context.objects.has(name))continue
    if(kind)await versions.verifyLeaf(sha256,kind)
    else await resources.verifyLeaf(sha256)
   }
  })
  const failure=(await Promise.allSettled(workers)).find(result=>result.status==='rejected')
  if(failure)throw failure.reason
 }
 async function visit(value,path,writing,versioned,context){
  if(derivedAt(path))return undefined
  if(!context?.objects)context={...context,...readContext()}
  let before
  if(writing&&context?.reuse){
   before=context.base
   let encoded=context.encoded
   for(const key of path){before=before?.[key];encoded=encoded?.[key]}
   if(value===before&&(value===null||typeof value!=='object'||isFrozenJson(value)))return encoded
  }
  const field=path.at(-1),parent=path.slice(0,-1)
  if(fields.has(field)&&rootAt(parent)||displayFields.has(field)&&messageRoot(parent)){
   const kind=rootAt(parent)?versionKinds[field]:undefined
   if(versioned&&kind&&value!==null&&value!==undefined)return writing?versions.encode(kind,value,before,context):decodeField(value,path,kind,context)
   if(writing)return resources.save(value,{metadata:field==='runtimePresetSnapshot'?['createdAt','digest']:[]},context.objects)
   return object(value)&&Object.hasOwn(value,'$dshChatResource')?decodeField(value,path,undefined,context):value
  }
  if(!object(value))return value
  if(!rootAt(path)&&!(path.length===1&&['timeline','messages'].includes(path[0]))&&!(path.length===2&&path[0]==='timeline'&&path[1]==='checkpoints')&&!(path.length===3&&path[0]==='timeline'&&path[1]==='checkpoints')&&!messageRoot(path))return value
  const result=Array.isArray(value)?[]:{...value}
  for(const key of Object.keys(value)){
   const childPath=path.concat(Array.isArray(value)?Number(key):key)
   if(derivedAt(childPath)){delete result[key];continue}
   Object.defineProperty(result,key,{value:await visit(value[key],childPath,writing,versioned,context),enumerable:true,writable:true,configurable:true})
  }
  return result
 }
 const directKind=path=>rootAt(path.slice(0,-1))?versionKinds[path.at(-1)]:undefined
 const contentPath=path=>path.some((field,index)=>fields.has(field)&&rootAt(path.slice(0,index)))||displayFields.has(path[2])&&messageRoot(path.slice(0,2))
 async function changes(rows,writing){
  const result=[],context=readContext()
  for(const row of rows){
   if(derivedAt(row.path))continue
   if(!writing&&row.resourceEncoding!==undefined&&![2,3].includes(row.resourceEncoding))throw invalid()
   if(!writing&&[2,3].includes(row.resourceEncoding)){
    const {resourceEncoding,resourceIndices,...plain}=row
    async function restore(value,index,path){
     const referenced=resourceIndices?.includes(index)
     if(referenced&&!contentReference(value))throw invalid()
     const decoded=referenced?await resources.load(value,new Set(),context.objects):value
     return resourceEncoding===3?visit(decoded,path,false,true,context):decoded
    }
    if(row.op==='set')plain.value=await restore(row.value,0,row.path)
    else if(row.op==='splice')plain.items=await Promise.all((row.items||[]).map((value,i)=>restore(value,i,row.path.concat(row.index+i))))
    result.push(plain);continue
   }
   if(writing&&['set','splice'].includes(row.op)){
    const input=row.op==='set'?[row.value]:row.items||[],indices=[],values=[]
    const partial=contentPath(row.path)&&!(row.op==='set'&&directKind(row.path))
    for(const [i,value]of input.entries()){
     const path=row.op==='set'?row.path:row.path.concat(row.index+i)
     const encoded=await visit(value,path,true,true,context)
     const saved=partial?await resources.save(encoded,{explicitLinks:true},context.objects):encoded
     if(saved!==encoded&&contentReference(saved))indices.push(i)
     values.push(saved)
    }
    result.push({...row,...(row.op==='set'?{value:values[0]}:{items:values}),resourceEncoding:3,resourceIndices:indices});continue
   }
   if(row.op==='set')result.push({...row,value:await visit(row.value,row.path,writing,false,context)})
   else if(row.op==='splice')result.push({...row,items:await Promise.all((row.items||[]).map((value,i)=>visit(value,row.path.concat(row.index+i),writing,false,context)))})
   else result.push(row)
  }
  return result
 }
 async function encodeChat(value){return {$dshVersionedChat:1,_storageRevision:value?._storageRevision,value:await visit(value,[],true,true)}}
 async function decodeChat(value){
  if(Object.hasOwn(value||{},'$dshVersionedChat')&&!Object.hasOwn(value,'id')){
   if(value.$dshVersionedChat!==1)throw invalid()
   if(!object(value.value)||value._storageRevision!==value.value._storageRevision)throw invalid()
   const context=readContext(),page=pageReads?.get(value.value)
   if(page){context.page=page;context.pending=new Map()}
   const result=await visit(value.value,[],false,true,context)
   if(context.pending?.size)await verifyRetained(context)
   return result
  }
  return visit(value,[],false,false,readContext())
 }
 async function encodeChatIncremental(value,base,encoded){return {$dshVersionedChat:1,_storageRevision:value?._storageRevision,value:await visit(value,[],true,true,{reuse:true,base,encoded})}}
 const logical=value=>{const next={...value};delete next.resolvedRuntimePreset;return immutableJsonSnapshot(next)}
 return Object.freeze({encodeChat,encodeChatIncremental,decodeChat,encodeChanges:rows=>changes(rows,true),decodeChanges:rows=>changes(rows,false),serializeLogical(value){if(this.logical!==logical)return JSON.stringify(this.logical(value));const next={...value};delete next.resolvedRuntimePreset;return JSON.stringify(finishJsonDraft(next))},logical})
}
