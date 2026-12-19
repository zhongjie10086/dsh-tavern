import {regexScriptsOf} from './card-extension-reading.js'
import {isDeepStrictEqual} from 'node:util'
import {applyJsonChangesShared,diffJson} from './json-mutation.js'
import {immutableJsonSnapshot} from './json-draft.js'
import {freezeJson,jsonBytes,isFrozenJson} from './readonly-json.js'
import {projectionVersion} from './dependency-projection-cache.js'

const put=(target,key,value)=>Object.defineProperty(target,key,{value,enumerable:true,writable:true,configurable:true})

// Only the fields removed here are independent of the surrounding string table.
function compactMessages(input,helperVariables) {
 const aliases={helperSwipes:[]}
 let rows=input.map((row,index)=>{
  if(typeof row.message!=='string'||row.swipes?.length!==1||row.swipes[0]!==row.message)return row
  aliases.helperSwipes.push(index);return{...row,swipes:[]}
 })
 if(helperVariables){
  aliases.helperVariables=[];aliases.helperData=[]
  const seen=new WeakMap()
  rows=rows.map((row,index)=>{
   let nextRow=row
   const selected=row.swipes_data?.[row.swipe_id]
   if(selected&&row.variables===selected){const {variables,...rest}=nextRow;nextRow=rest;aliases.helperVariables.push(index)}
   if(Array.isArray(row.swipes_data))nextRow={...nextRow,swipes_data:row.swipes_data.map((value,swipe)=>{
    if(!isFrozenJson(value))return value
    const source=seen.get(value)
    if(source){aliases.helperData.push([index,swipe,...source]);return null}
    seen.set(value,[index,swipe]);return value
   })}
   return nextRow
  })
 }
 return {rows,aliases}
}
function compactReplies(input) {
 const aliases={replyText:[]}
 const rows=input.map((row,index)=>{
  if(typeof row.text!=='string'||row.parts?.length!==1||row.parts[0].content!==row.text)return row
  aliases.replyText.push(index);const{ text,...rest}=row;return rest
 })
 return {rows,aliases}
}
function prepareRows(input,cache,build,aliases,helperVariables){
 let prepared=cache.get(input)
 if(!prepared){
  prepared=build(input,helperVariables)
  if(isFrozenJson(input))cache.set(input,freezeJson(prepared))
 }
 Object.assign(aliases,prepared.aliases)
 return prepared.rows
}

// Index only paths leading to potential aliases. A prior result can be reused
// when its null slots still match, even if their sources moved elsewhere.
const copyRequired=Symbol()
function indexStrings(value){
 if(typeof value==='string'&&value.length>=256)return value
 if(!value||typeof value!=='object')return null
 const array=Array.isArray(value),keys=Object.keys(value)
 // Retain the wire's enumerable-key copy semantics for non-JSON objects
 // and arrays with extra properties or trailing holes.
 if(array?keys.length!==value.length||value.length&&keys.at(-1)!==String(value.length-1)
  :Object.getPrototypeOf(value)!==Object.prototype)return copyRequired
 let children
 for(const key of keys){
  const child=indexStrings(value[key])
  if(child===copyRequired)return copyRequired
  if(child)(children??=[]).push([array?Number(key):key,child])
 }
 return children?{output:value,children}:null
}
function compactStrings(input,aliases,cache){
 const seen=new Map(),path=[]
 function replace(value){
  const first=seen.get(value)
  if(first){aliases.push([path.slice(),first]);return null}
  seen.set(value,path.slice());return value
 }
 function replay(node){
  if(typeof node==='string')return replace(node)
  let out=node.output
  for(const [key,child] of node.children){
   path.push(key)
   const next=replay(child)
   path.pop()
   if(next===out[key])continue
   if(out===node.output)out=Array.isArray(out)?out.slice():{...out}
   put(out,key,next)
  }
  return node.output=freezeJson(out)
 }
 function visit(value){
  if(typeof value==='string'&&value.length>=256)return replace(value)
  if(!value||typeof value!=='object')return value
  if(isFrozenJson(value)){
   if(!cache.has(value))cache.set(value,indexStrings(value))
   const index=cache.get(value)
   if(index!==copyRequired)return index?replay(index):value
  }
  const array=Array.isArray(value),out=array?[]:{}
  for(const key of Object.keys(value)){
   path.push(array?Number(key):key)
   put(out,key,visit(value[key]))
   path.pop()
  }
  return out
 }
 return visit(input)
}

function compact(view,protocol,cache,priorStrings) {
 if(!view)return{view,aliases:{helperSwipes:[],replyText:[]}}
 const aliases={helperSwipes:[],replyText:[]},next={...view}
 const messages=view.tavernHelper?.messages
 if(Array.isArray(messages))next.tavernHelper={...view.tavernHelper,
  messages:prepareRows(messages,protocol===5?cache.messages5:cache.messages,compactMessages,aliases,protocol===5)}
 if(Array.isArray(view.replyProjections))next.replyProjections=prepareRows(view.replyProjections,cache.replies,compactReplies,aliases)
 if(protocol>=4){
  aliases.objects=[]
  function share(target,source,left,right){
   if(left===undefined||!isDeepStrictEqual(left,right))return
   let cursor=next
   for(const key of target.slice(0,-1)){cursor[key]={...cursor[key]};cursor=cursor[key]}
   delete cursor[target.at(-1)];aliases.objects.push([target,source])
  }
  share(['tavernHelperWorldbook'],['tavernHelper','worldbook'],view.tavernHelperWorldbook,view.tavernHelper?.worldbook)
  if(Array.isArray(view.tavernStatusViews))share(['tavernStatusView'],['tavernStatusViews',0],view.tavernStatusView,view.tavernStatusViews[0])
  const raw=view.tavernHelper?.extensionSettings?.regex,global=view.tavernHelper?.regexScripts?.global
  if(Array.isArray(raw)&&isDeepStrictEqual(regexScriptsOf({regex_scripts:raw}),global)){
   next.tavernHelper={...next.tavernHelper,regexScripts:{...next.tavernHelper.regexScripts}};delete next.tavernHelper.regexScripts.global;aliases.globalRegex=true
  }else share(['tavernHelper','extensionSettings','regex'],['tavernHelper','regexScripts','global'],view.tavernHelper?.extensionSettings?.regex,view.tavernHelper?.regexScripts?.global)
 }
 if(protocol>=3){
  aliases.strings=[]
  const output=compactStrings(next,aliases.strings,cache.strings)
  // Equal paths have identical wire cost and produce no mutations.
  if(priorStrings&&isDeepStrictEqual(aliases.strings,priorStrings))aliases.strings=priorStrings
  return freezeJson({view:output,aliases})
 }
 return immutableJsonSnapshot({view:next,aliases})
}

// Userscripts observe insertion order via localStorage.key() and Object.keys().
// Replay only their deltas: diffJson sorts added keys and ignores pure reorders.
function diffBundle(before,after){
 const changes=diffJson(before,after)
 const old=before.view?.tavernHelper,next=after.view?.tavernHelper
 if(!old||!next||(old.scriptStorage===next.scriptStorage&&old.extensionSettings?.__userscripts===next.extensionSettings?.__userscripts))return changes
 const storage=changes.filter(({path})=>path[0]==='view'&&path[1]==='tavernHelper'&&
  (path[2]==='scriptStorage'||path[2]==='extensionSettings'&&path[3]==='__userscripts'))
 // Sets and appended items already carry complete ordered values. diffJson
 // only inserts at the tail, so replay deletions (including sliding windows)
 // without spreading potentially large inserts into Array.splice.
 const positions=storage.map(change=>{
  if(change.op==='set')return {...change,value:null}
  if(change.op==='splice')return {...change,items:[]}
  return change
 })
 const replay=applyJsonChangesShared(before,positions).view.tavernHelper
 const repairs=[]
 function collectReorders(actual,expected,path){
  if(actual===expected||!actual||!expected||typeof actual!=='object'||typeof expected!=='object')return
  const array=Array.isArray(expected),keys=Object.keys(array?actual:expected)
  if(!array&&Object.keys(actual).some((key,i)=>key!==keys[i])){
   // Use compact values so moved string aliases still point to the right slots.
   repairs.push({op:'set',path,value:structuredClone(expected)})
   return
  }
  for(const key of keys)if(actual[key]!==expected[key]&&expected[key]&&typeof expected[key]==='object'){
   collectReorders(actual[key],expected[key],path.concat(array?Number(key):key))
  }
 }
 collectReorders(replay.scriptStorage,next.scriptStorage,['view','tavernHelper','scriptStorage'])
 collectReorders(replay.extensionSettings?.__userscripts,next.extensionSettings?.__userscripts,['view','tavernHelper','extensionSettings','__userscripts'])
 if(!repairs.length)return changes
 const replaced=new Set(repairs.map(({path})=>JSON.stringify(path)))
 const redundant=new Set(storage.filter(({path})=>{
  for(let depth=3;depth<=path.length;depth++)if(replaced.has(JSON.stringify(path.slice(0,depth))))return true
  return false
 }))
 return changes.filter(change=>!redundant.has(change)).concat(repairs)
}

/** Process-local, session-scoped wire baselines. Eviction always falls back to a full snapshot. */
export function createSessionViewTransport({maxEntries=8,maxBytes=64*1024*1024}={}) {
 const branches={messages:new WeakMap(),messages5:new WeakMap(),replies:new WeakMap(),strings:new WeakMap()}
 const prepared=new Map();let preparations=0,preparationHits=0
 // Alias sources/targets must rebuild even when a malformed or legacy value is scalar.
 const movable=(key,value,helper=false)=>!(helper?key==='worldbook':['tavernHelperWorldbook','tavernStatusView','tavernStatusViews'].includes(key))&&scalar(value)
 const scalar=value=>value===null||typeof value!=='object'&&(typeof value!=='string'||value.length<256)
 function compatible(previous,next,helper=false){
  const content=value=>Object.keys(value).filter(key=>!movable(key,value[key],helper))
  const left=content(previous),right=content(next)
  return left.length===right.length&&left.every((key,index)=>key===right[index]&&
   (!helper&&key==='tavernHelper'&&typeof previous[key]==='object'&&typeof next[key]==='object'&&!Array.isArray(previous[key])&&!Array.isArray(next[key])
    ?compatible(previous[key],next[key],true):previous[key]===next[key]))
 }
 function overlay(compacted,next,helper=false){
  const out={}
  for(const key of Object.keys(next)){
   const value=next[key]
   if(movable(key,value,helper))put(out,key,value)
   else if(!helper&&key==='tavernHelper'&&typeof value==='object'&&!Array.isArray(value))put(out,key,overlay(compacted[key],value,true))
   else if(Object.hasOwn(compacted,key))put(out,key,compacted[key])
  }
  return out
 }
 const entries=new Map(),encoded=new WeakMap(),encoded3=new WeakMap(),encoded4=new WeakMap(),encoded5=new WeakMap();let bytes=0
 function respond(sessionId,view,args={}) {
  const version=projectionVersion(view)
  if(args.ifVersion===version)return{unchanged:true,version}
  const protocol=args.viewProtocol
  if(protocol!==2&&protocol!==3&&protocol!==4&&protocol!==5)return{view,version}
  const cache=protocol===5?encoded5:protocol===4?encoded4:protocol===3?encoded3:encoded
  let bundle=isFrozenJson(view)?cache.get(view):null
  const preparedKey=JSON.stringify([sessionId,protocol])
  if(!bundle){
   const old=prepared.get(preparedKey),previous=old?.view.deref(),priorBundle=old?.bundle.deref()
   if(isFrozenJson(view)&&previous&&priorBundle&&compatible(previous,view)){
    bundle=freezeJson({view:overlay(priorBundle.view,view),aliases:priorBundle.aliases});preparationHits++
   }else{bundle=compact(view,protocol,branches,priorBundle?.aliases.strings);preparations++}
   if(isFrozenJson(view))cache.set(view,bundle)
  }
  const key=JSON.stringify([sessionId,protocol,version]),base=entries.get(JSON.stringify([sessionId,protocol,args.ifVersion])),size=jsonBytes(bundle)
  let result={...bundle,version,viewEncoding:protocol}
  if(base){const patch={baseVersion:args.ifVersion,changes:diffBundle(base.bundle,bundle)};if(jsonBytes(patch)<size)result={patch,version,viewEncoding:protocol}}
  if(size<=maxBytes&&maxEntries>0){const old=entries.get(key);if(old){bytes-=old.size;entries.delete(key)}while(entries.size&&(entries.size>=maxEntries||bytes+size>maxBytes)){const first=entries.keys().next().value;bytes-=entries.get(first).size;entries.delete(first)}entries.set(key,{bundle,size});bytes+=size
   if(isFrozenJson(view)){prepared.delete(preparedKey);while(prepared.size>=maxEntries)prepared.delete(prepared.keys().next().value);prepared.set(preparedKey,{view:new WeakRef(view),bundle:new WeakRef(bundle)})}
  }
  return result
 }
 return{respond,stats:()=>({entries:entries.size,bytes,preparations,preparationHits})}
}
