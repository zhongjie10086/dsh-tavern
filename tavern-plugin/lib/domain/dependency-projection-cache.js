import {createHash} from 'node:crypto'
import {AsyncLocalStorage} from 'node:async_hooks'
import {finishJsonDraft, immutableJsonSnapshot} from './json-draft.js'
import {isFrozenJson, jsonBytes} from './readonly-json.js'

const versions=new WeakMap()
const buildingView=new AsyncLocalStorage()
export function projectionVersion(value) {
 if(isFrozenJson(value)&&versions.has(value))return versions.get(value)
 const version=createHash('sha256').update(JSON.stringify(value)??'undefined').digest('hex')
 if(isFrozenJson(value))versions.set(value,version)
 return version
}

// The storage reader already validates file versions. Its immutable snapshot
// identity is a version token; fresh mutable wrappers must not rehash every
// unchanged history branch. Live dependencies can produce fresh immutable JSON
// wrappers; validate their complete values while retaining input identity rules.
function sameVersion(a,b,compareFrozen=false,ordered=false) {
 if(Object.is(a,b))return true
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
 if(Array.isArray(a)&&a.length!==b.length)return false
 if(!compareFrozen&&isFrozenJson(a)&&isFrozenJson(b))return false
 const keys=Object.keys(a),other=Object.keys(b)
 return keys.length===other.length&&keys.every((key,i)=>(ordered?key===other[i]:Object.hasOwn(b,key))&&sameVersion(a[key],b[key],compareFrozen,ordered))
}

/** Memoize the expensive projection, never the reads which establish its validity.
 * Every non-input dependency must be read through use(). Its current value is
 * version-checked on every hit, including errors/deletions and mutable runtime state.
 * Immutable snapshots reuse their identity; mutable inputs are compared in full.
 * use(read, field, refresh) marks direct outputs. Only after the entire pass
 * succeeds can one pure refresh replace them together, or return null to rebuild.
 */
export function createDependencyProjectionCache({maxEntries=4,maxBytes=512*1024*1024}={}) {
 const entries=new Map();let bytes=0,hits=0,builds=0
 async function observe(read) {
  try{return{value:finishJsonDraft(await read()),error:null}}
  catch(error){return{value:{message:String(error?.message||error),code:error?.code,status:error?.status},error}}
 }
 function publish(key,{input,dependencies,value}) {
  const size=jsonBytes(input)+jsonBytes(value)+dependencies.reduce((sum,row)=>sum+jsonBytes(row.value),0)
  if(size<=maxBytes&&maxEntries>0) {
   const previous=entries.get(key);if(previous){bytes-=previous.size;entries.delete(key)}
   while(entries.size&&(entries.size>=maxEntries||bytes+size>maxBytes)){const first=entries.keys().next().value;bytes-=entries.get(first).size;entries.delete(first)}
   entries.set(key,{input,dependencies,value,size});bytes+=size
  }
 }
 function checked(entry,validation,input,key,previous) {
  if(validation===true)return entry
  // Another reader may have published a newer snapshot during the pass.
  if(!validation||entries.get(key)!==previous||!sameVersion(entry.input,finishJsonDraft(input)))return null
  const value=validation.refresh(entry.value,validation.changes)
  if(value==null)return null
  return {input:entry.input,dependencies:validation.dependencies,value:immutableJsonSnapshot(value)}
 }
 async function valid(dependencies) {
  let update
  for(const [index,dependency] of dependencies.entries()){
   const current=await observe(dependency.read)
   if(dependency.refresh&&!dependency.failed&&!current.error){
    // A refreshed output also contributes its key order to the revision.
    if(!sameVersion(dependency.value,current.value,true,true)){
     update??={refresh:dependency.refresh,changes:Object.create(null),dependencies:dependencies.slice()}
     if(update.refresh!==dependency.refresh||Object.hasOwn(update.changes,dependency.field))return false
     const value=immutableJsonSnapshot(current.value)
     update.changes[dependency.field]=value
     update.dependencies[index]={...dependency,value}
    }
   }else if(Boolean(current.error)!==dependency.failed||!sameVersion(dependency.value,current.value,true))return false
  }
  if(update)return update
  return true
 }
 // Only the two session readers opt in. Match both the read-only chat root
 // and the immutable source of the card draft. Never wait for validation:
 // every reader checks its own live dependencies, including on a cold miss.
 const pending=new Map()
 async function read(key,input,build,reader) {
  const initial=entries.get(key)
  let roots
  if((reader==='foreground'||reader==='background')&&!buildingView.getStore()){
   const pair=finishJsonDraft(input)
   if(Object.isFrozen(pair[0])&&isFrozenJson(pair[1])&&(!initial||!sameVersion(initial.input,pair))){
    const peer=pending.get(key)
    if(!peer)roots=pair
    else if(peer.reader!==reader&&peer.roots[0]===pair[0]&&peer.roots[1]===pair[1]){
     const built=await peer.ready
     if(built&&entries.get(key)===initial&&sameVersion(built.input,finishJsonDraft(input))){
      const entry=checked(built,await valid(built.dependencies),input,key,initial)
      const current=entries.get(key)
      if(entry&&(current===initial||current?.value===entry.value)&&sameVersion(built.input,finishJsonDraft(input)))return entry.value
     }
    }
   }
  }
  let previous
  for(let attempt=0;attempt<3;attempt++) {
   const old=entries.get(key)
   if(old!==previous&&old&&sameVersion(old.input,finishJsonDraft(input))) {
    const entry=checked(old,await valid(old.dependencies),input,key,old)
    if(entry){
     hits++;if(entries.get(key)===old){
      if(entry===old){entries.delete(key);entries.set(key,old)}
      else publish(key,entry)
     }
     return entry.value
    }
   }
   previous=entries.get(key)
   const source=immutableJsonSnapshot(input),dependencies=[]
   const use=async (read,field,refresh)=>{const current=await observe(read),value=immutableJsonSnapshot(current.value);dependencies.push({read,value,failed:Boolean(current.error),field,refresh});if(current.error)throw current.error;return value}
   let complete,built,unchanged
   if(roots&&attempt===0)pending.set(key,{reader,roots,ready:new Promise(resolve=>{complete=resolve})})
   try{
    builds++;
    const value=immutableJsonSnapshot(await (complete?buildingView.run(true,build,use):build(use)))
    built={input:source,dependencies,value}
    unchanged=sameVersion(source,finishJsonDraft(input))
   }finally{
    // A nested read cannot join its caller. On failure only the owner throws;
    // the other reader still has its original, independent read to perform.
    if(complete){pending.delete(key);complete(unchanged?built:undefined)}
   }
   const {value}=built
   const entry=unchanged&&checked(built,await valid(dependencies),input,key,previous)
   const current=entries.get(key)
   // Keep a concurrent publication for another input. For the same input,
   // retry through the normal hit path so all live reads still run.
   if(entry&&current!==initial&&(!current||!sameVersion(current.input,finishJsonDraft(input))))return entry.value
   if(!entry||current!==previous) {
    // A streaming source can keep changing. Return the latest fresh projection,
    // but never publish it as a reusable cache entry.
    if(attempt===2)return value
    continue
   }
   publish(key,entry)
   return entry.value
  }
 }
 return{read,stats:()=>({entries:entries.size,bytes,hits,builds})}
}
