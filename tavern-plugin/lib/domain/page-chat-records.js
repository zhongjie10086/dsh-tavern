import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {isProxy} from 'node:util/types'
import {readFile,rename,mkdir} from 'node:fs/promises'
import {createB5ShadowPageStore,HISTORY_PAGE_SIZE} from './b5-shadow-page-store.js'
import {createBufferedJsonRecords} from './b5-buffered-json-records.js'
import {createIncrementalJsonState} from './b5-incremental-json-state.js'
import {createChatResourceCodec} from './chat-resource-codec.js'
import {createDurableFilePromotion} from '../durable-file-promotion.js'
import {canonicalChatId} from './chat-mutation-lock.js'
import {requiredChatStorageContract} from './chat-journal-store.js'
import {freezeJson} from './readonly-json.js'
import {immutableJsonSnapshot} from './json-draft.js'

export const pageDigest=value=>createHash('sha256').update(value).digest('hex')
const failure=(message,code='DSH_TAVERN_PAGE_CORRUPT')=>Object.assign(Error(message),{code})
const own=(object,key,value)=>Object.defineProperty(object,key,{value,enumerable:true,writable:true,configurable:true})
const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value))
const summaryPageLimit=256,summaryRecordLimit=32768
// A verified base is already a deep-frozen JSON tree. Let JSON.stringify
// visit the actual input (including getters and toJSON) in native order.
// Only omit a data property at its original path, never a similar-looking
// object or a reference copied to another position. Null holds its key order.
function normalizeUpdate(base,input){
 if(!input||typeof input!=='object'||isProxy(input)||Array.isArray(input)||'toJSON' in input)return clone(input)
 const positions=new WeakMap([[input,{base,path:[]}]]),retained=[]
 const json=JSON.stringify(input,function(key,child){
  if(!child||typeof child!=='object'||child===input||isProxy(child))return child
  const parent=positions.get(this)
  positions.delete(child) // An input object can occur at several JSON paths.
  if(!parent||!Object.hasOwn(parent.base,key))return child
  const previous=parent.base[key]
  if(!previous||typeof previous!=='object'||Object.getOwnPropertyDescriptor(this,key)?.value!==child)return child
  if(previous===child){retained.push({path:parent.path,key,child});return null}
  if(Array.isArray(previous)===Array.isArray(child))positions.set(child,{base:previous,path:parent.path.concat(key)})
  return child
 })
 const value=JSON.parse(json)
 for(const {path,key,child} of retained){
  let target=value
  for(const part of path)target=target[part]
  target[key]=child
 }
 return value
}
// Both trees here are storage-owned JSON. Unlike a structural equality
// check, this also verifies the order used by JSON serialization.
function sameOrderedJson(left,right){
 if(left===right)return true
 if(!left||!right||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false
 if(Array.isArray(left)&&left.length!==right.length)return false
 const keys=Object.keys(left),expected=Object.keys(right)
 if(keys.length!==expected.length)return false
 for(let i=0;i<keys.length;i++){
  const key=keys[i]
  if(key!==expected[i]||!sameOrderedJson(left[key],right[key]))return false
 }
 return true
}
// Reuse only after full resource decoding. A timeline edit can leave all
// checkpoint bodies intact even when the list grows or its metadata changes.
function retainHeader(chat,base){
 for(const key of Object.keys(chat)){
  if(key==='messages'||!chat[key]||typeof chat[key]!=='object'||!Object.hasOwn(base,key))continue
  if(key==='timeline'&&Array.isArray(chat.timeline.checkpoints)&&Array.isArray(base.timeline?.checkpoints)){
   const current=chat.timeline.checkpoints,previous=base.timeline.checkpoints
   for(let i=0;i<current.length;i++){
    const entry=current[i],prior=previous[i]
    if(entry?.before&&sameOrderedJson(entry.before,prior?.before))entry.before=prior.before
    if(sameOrderedJson(entry,prior))current[i]=prior
   }
   if(sameOrderedJson(current,previous))chat.timeline.checkpoints=previous
  }
  if(sameOrderedJson(chat[key],base[key]))chat[key]=base[key]
 }
}
export async function writePageAuthority(files,target,value){
 const bytes=Buffer.from(JSON.stringify(value)+'\n'),result=await files.write(target,bytes)
 if(result.status!=='promoted'){
  // A deferred pending file must not become a later successful commit after
  // this mutation reported failure. Keep the uncommitted bytes for recovery.
  try{await rename(result.recoveryPath,target+'.unpublished-'+randomUUID())}catch(error){throw new AggregateError([failure('Page authority publication deferred','DSH_TAVERN_PAGE_DEFERRED'),error],'Cannot quarantine deferred authority')}
  throw failure('Page authority publication deferred; current authority unchanged','DSH_TAVERN_PAGE_DEFERRED')
 }
 const actual=await readFile(target)
 if(!actual.equals(bytes))throw failure('Published authority bytes differ')
}

/** Immutable encoded Chat graphs below the existing SP/resource/persistence
 * contracts. The per-chat route, not pageStore's construction pointer, is the
 * logical authority; a failed mutation can leave only unreachable graph data. */
export function createPageChatRecords({dataRoot,pageRoot='chats-v4',resourceCodec,promotionOptions={},onMetric,onPageIO}={}){
 const snapshotProofs=new WeakMap(),changeProofs=new WeakMap(),pageReads=new WeakMap()
 const root=path.resolve(dataRoot,pageRoot),codec=resourceCodec===false?null:resourceCodec||createChatResourceCodec({dataRoot,pageReads})
 const store=createB5ShadowPageStore({root,promotionOptions,onIO:event=>{onPageIO?.(event);onMetric?.(event)}}),files=createDurableFilePromotion(promotionOptions)
 const routePath=id=>path.join(root,canonicalChatId(id),'route.json')
 async function route(chatId,{required=false}={}){
  const id=canonicalChatId(chatId),bytes=await files.read(routePath(id))
  if(!bytes){if(required)throw failure('Missing selected page route: '+id);return undefined}
  const value=JSON.parse(bytes)
  if(value?.kind!=='tavern-chat-route-v1'||value.chatId!==id||!Number.isSafeInteger(value.generation)||value.generation<1||!value.revisionRoots||typeof value.revisionRoots!=='object'||Array.isArray(value.revisionRoots))throw failure('Invalid page route')
  if(typeof value.deleted!=='boolean'||!Number.isSafeInteger(value.storageRevision)||value.storageRevision<0||!value.revisionRoots[String(value.storageRevision)]||value.snapshotId!==value.revisionRoots[String(value.storageRevision)])throw failure('Page route current identity mismatch')
  for(const [revision,ref]of Object.entries(value.revisionRoots))if(!/^\d+$/.test(revision)||!Number.isSafeInteger(Number(revision))||!/^([a-f0-9]{64})$/.test(ref))throw failure('Invalid page revision map')
  return value
 }
 function tree(id){
  const records=new Map(),verified=new Set()
  function read(ref){
   if(!records.has(ref))records.set(ref,store.readRecord(id,ref))
   return records.get(ref)
  }
  const project=observe=>createIncrementalJsonState({
   read:ref=>{observe?.(ref);return read(ref)},
   write:()=>{throw Error('Readonly page tree')}
  })
  async function verify(refs){
   const pending=refs.filter(ref=>!records.has(ref)&&!verified.has(ref))
   if(!pending.length)return
   await store.verifyRecords(id,pending)
   for(const ref of pending)verified.add(ref)
  }
  return {get:project().get,verify,project}
 }
 async function pin(chatId,snapshotId){
  const id=canonicalChatId(chatId),head=await store.readHead(id,{snapshotId})
  if(!head||head.metadata?.kind!=='tavern-chat-records-v1'||head.metadata.chatId!==id||!Number.isSafeInteger(head.metadata.storageRevision)||!Array.isArray(head.metadata.keys))throw failure('Missing or invalid selected Chat root')
  return {id,head,snapshotId:head.snapshotCursor.snapshotId,storageRevision:head.metadata.storageRevision}
 }
 async function messageRefs(pinned){
  const pages=[];let cursor={snapshotId:pinned.snapshotId,before:pinned.head.messageCount}
  while(cursor){const page=await store.readHistoryPage(pinned.id,{cursor,limit:500});pages.unshift(page);cursor=page.previousCursor}
  const refs=[];for(const page of pages)for(const row of page.messages){if(row.position!==refs.length||typeof row.message.ref!=='string')throw failure('Noncontiguous page positions');refs.push(row.message.ref)}
  return refs
 }
 function wrapped(pinned,body){return pinned.head.metadata.resourceEncoding===3?{$dshVersionedChat:1,_storageRevision:pinned.storageRevision,value:body}:body}
 async function decode(pinned,body){const value=wrapped(pinned,body);return codec?codec.decodeChat(value):body}
 // Summaries belong to a verified snapshot, never to a mutable route. They
 // describe the exact ordered roots and all records visited by that page.
 // Check every dependency again through this read's record reader before
 // reusing the JSON. External resources are verified separately on each read.
 async function readHistory(reader,refs,messages,prior){
  const summaries=[]
  let remaining=summaryRecordLimit,reusedPages=0,reusedMessages=0
  for(let start=0;start<refs.length;start+=HISTORY_PAGE_SIZE){
   const end=Math.min(refs.length,start+HISTORY_PAGE_SIZE),page=start/HISTORY_PAGE_SIZE
   const track=resourceCodec===undefined&&page<summaryPageLimit&&remaining>0
   const digest=track&&pageDigest(JSON.stringify(refs.slice(start,end)))
   const previous=track&&prior?.summaries[page]
   if(previous&&previous.digest===digest&&previous.records.length<=remaining){
    await reader.verify(previous.records)
    for(let index=start;index<end;index++)messages.push(prior.body.messages[index])
    reusedPages++;reusedMessages+=end-start
    summaries[page]=previous;remaining-=previous.records.length
   }else{
    const records=track?new Set():undefined
    const source=track?reader.project(ref=>{if(records.size<=remaining)records.add(ref)}):reader
    for(let index=start;index<end;index++)messages.push(await source.get(refs[index]))
    if(records&&records.size<=remaining){
     summaries[page]={digest,records:[...records]};remaining-=records.size
    }
   }
  }
  onMetric?.({kind:'history-pages',reusedPages,reusedMessages,decodedMessages:refs.length-reusedMessages})
  return summaries
 }
 // Keep the last digest's message bytes keyed only by private, verified
 // history pages. Rehash all bytes on every pass, including both readbacks.
 let pageBytes=new WeakMap()
 function encodedDigest(encoded,prior,summaries){
  if(resourceCodec!==undefined||!prior?.summaries.length||prior.encoding!==3||encoded.$dshVersionedChat!==1||
     Object.keys(encoded).at(-1)!=='value'||'toJSON' in encoded||'toJSON' in Array.prototype)return pageDigest(JSON.stringify(encoded))
  const body=encoded.value,messages=body.messages,base=prior.body.messages
  if(!Object.hasOwn(body,'messages')||'toJSON' in body||!Array.isArray(base)||!Array.isArray(messages)||
     !messages.length||Object.keys(messages).length!==messages.length)return pageDigest(JSON.stringify(encoded))
  // The built-in v3 envelope ends in value. Split that object's members at
  // messages and let JSON.stringify handle key order and escaping on both sides.
  const prefix={},suffix={}
  let target=prefix
  for(const key of Object.keys(body)){
   if(key==='messages'){own(prefix,key,[]);target=suffix}
   else own(target,key,body[key])
  }
  const head=JSON.stringify({...encoded,value:prefix}),tail=JSON.stringify(suffix)
  const hash=createHash('sha256').update(head.slice(0,-3)) // drop ]}}
  const next=new WeakMap()
  let remaining=32*1024*1024
  for(let start=0;start<messages.length;start+=HISTORY_PAGE_SIZE){
   const page=start/HISTORY_PAGE_SIZE,end=Math.min(start+HISTORY_PAGE_SIZE,messages.length)
   const summary=prior.summaries[page]
   // Reads must have revalidated this exact page's dependencies. On a
   // normalized incremental write require the same encoded rows in place.
   const same=summary&&(summaries?summaries[page]===summary:
    end===Math.min(start+HISTORY_PAGE_SIZE,base.length)&&messages.slice(start,end).every((row,i)=>row===base[start+i]))
   let bytes=same&&pageBytes.get(summary)
   if(!bytes)bytes=Buffer.from(JSON.stringify(messages.slice(start,end)).slice(1,-1))
   // Charge full backing stores, including any pooled buffer space.
   if(same&&bytes.buffer.byteLength<=remaining){
    next.set(summary,bytes)
    remaining-=bytes.buffer.byteLength
   }
   if(start)hash.update(',')
   hash.update(bytes)
  }
  hash.update(']')
  if(tail!=='{}')hash.update(',').update(tail.slice(1,-1))
  pageBytes=next
  return hash.update('}}').digest('hex')
 }
 async function readSnapshot(chatId,snapshotId,baseSnapshot){
  const pinned=await pin(chatId,snapshotId),reader=tree(pinned.id),header=await reader.get(pinned.head.state.headerRef),refs=await messageRefs(pinned),messages=[]
  const source=resourceCodec===undefined?snapshotProofs.get(baseSnapshot):undefined
  const prior=source?.id===pinned.id&&source.encoding===pinned.head.metadata.resourceEncoding&&
    baseSnapshot.timeline?.branchId===header.timeline?.branchId?source:undefined
  const summaries=await readHistory(reader,refs,messages,prior)
  const body={};for(const key of pinned.head.metadata.keys)own(body,key,key==='messages'?messages:header[key])
  const encoded=wrapped(pinned,body)
  if(encodedDigest(encoded,prior,summaries)!==pinned.head.metadata.encodedSha256)throw failure('Encoded Chat closure hash mismatch')
  const resources=resourceCodec===undefined&&pinned.head.metadata.resourceEncoding===3?new Map():undefined
  if(resources)pageReads.set(body,{
   base:baseSnapshot,encoded:prior?.body,previous:prior?.resources,next:resources,
   same:sameOrderedJson,remaining:summaryRecordLimit
  })
  const chat=await decode(pinned,body);requiredChatStorageContract(chat)
  pageReads.delete(body)
  if(chat?._storageRevision!==pinned.storageRevision||canonicalChatId(chat.id)!==pinned.id)throw failure('Decoded Chat identity mismatch')
  if(prior)retainHeader(chat,baseSnapshot)
  let snapshot=freezeJson(chat)
  if(prior&&Array.isArray(snapshot.messages)&&Array.isArray(baseSnapshot.messages)){
   let reusedMessageCount=0
   const retainedMessages=snapshot.messages.map((message,index)=>{
    if(prior.messages[index]?.ref!==refs[index])return message
    reusedMessageCount++;return baseSnapshot.messages[index]
   })
   const sameList=reusedMessageCount===snapshot.messages.length&&snapshot.messages.length===baseSnapshot.messages.length
   if(reusedMessageCount||sameList){
    snapshot=freezeJson({...snapshot,messages:sameList?baseSnapshot.messages:retainedMessages})
   }
  }
  snapshotProofs.set(snapshot,{id:pinned.id,snapshotId:pinned.snapshotId,encoding:pinned.head.metadata.resourceEncoding,headerRef:pinned.head.state.headerRef,body,summaries,resources,messages:messages.map((message,index)=>prior?.messages[index]?.ref===refs[index]?prior.messages[index]:{digest:pageDigest(JSON.stringify(message)),ref:refs[index]})})
  return snapshot
 }
 function captureChanges(baseSnapshot,value){
  if(!snapshotProofs.has(baseSnapshot))return undefined
  const token={};changeProofs.set(token,{baseSnapshot,value:immutableJsonSnapshot(value)});return token
 }
 function captureUpdate(baseSnapshot,input){
  if(resourceCodec!==undefined||!snapshotProofs.has(baseSnapshot))return {changes:captureChanges(baseSnapshot,input),value:clone(input)}
  // Encode and verify the same isolated, normalized value. In particular,
  // a getter or a toJSON method must not be evaluated again for encoding.
  const changes={},value=freezeJson(normalizeUpdate(baseSnapshot,input))
  changeProofs.set(changes,{baseSnapshot,value,normalized:value})
  return {changes,value}
 }
 function sameLogical(snapshot,value,captured){
  if(captured?.normalized===value)return sameOrderedJson(snapshot,codec.logical(value))
  const expected=codec?.serializeLogical?codec.serializeLogical(value):JSON.stringify(codec?codec.logical(value):value)
  return JSON.stringify(snapshot)===expected
 }
 async function prepare(chatId,value,{beforePublish,baseSnapshot,baseSnapshotId,changes}={}){
  const id=canonicalChatId(chatId);requiredChatStorageContract(value)
  if(!value||typeof value!=='object'||Array.isArray(value)||!Number.isSafeInteger(value._storageRevision)||value._storageRevision<0||canonicalChatId(value.id)!==id||Object.hasOwn(value,'messages')&&!Array.isArray(value.messages))throw Error('Invalid complete Chat for page commit')
  const proof=snapshotProofs.get(baseSnapshot),captured=changeProofs.get(changes)
  const reuse=proof?.id===id&&proof.snapshotId===baseSnapshotId&&proof.encoding===(codec?3:0)
  const incremental=reuse&&captured?.baseSnapshot===baseSnapshot&&codec?.encodeChatIncremental
  const encoded=incremental?await codec.encodeChatIncremental(captured.value,baseSnapshot,proof.body):codec?await codec.encodeChat(value):clone(value),body=codec?encoded.value:encoded,keys=Object.keys(body),header={}
  for(const key of keys)if(key!=='messages')own(header,key,body[key])
  const buffered=createBufferedJsonRecords({read:ref=>store.readRecord(id,ref),writeMany:values=>store.writeRecords(id,values)})
  const pointer=key=>'/'+key.replace(/~/g,'~0').replace(/\//g,'~1')
  function diff(before,next,path,ops){
   if(before===next)return
   if(before&&next&&typeof before==='object'&&typeof next==='object'&&Array.isArray(before)===Array.isArray(next)&&JSON.stringify(Object.keys(before))===JSON.stringify(Object.keys(next))){
    for(const key of Object.keys(next))diff(before[key],next[key],path+pointer(key),ops)
   }else ops.push({op:'set',path,value:next})
  }
  let headerRef
  if(incremental){
   const ops=[]
   for(const key of Object.keys(proof.body))if(key!=='messages'&&!Object.hasOwn(header,key))ops.push({op:'remove',path:pointer(key)})
   for(const key of Object.keys(header))diff(proof.body[key],header[key],pointer(key),ops)
   const priorKeys=Object.keys(proof.body).filter(key=>key!=='messages'&&Object.hasOwn(header,key)),nextKeys=Object.keys(header)
   const order=priorKeys.concat(nextKeys.filter(key=>!Object.hasOwn(proof.body,key)))
   headerRef=order.some((key,i)=>key!==nextKeys[i])?await buffered.tree.create(header):(await buffered.tree.apply(proof.headerRef,ops)).nextRoot
  }else headerRef=await buffered.tree.create(header)
  const refs=[]
  for(const [index,message]of (body.messages||[]).entries()){
   const prior=reuse&&proof.messages[index]
   if(prior&&(incremental&&message===proof.body.messages?.[index]||prior.digest===pageDigest(JSON.stringify(message))))refs.push(prior.ref)
   else if(incremental&&prior){const ops=[];diff(proof.body.messages[index],message,'',ops);refs.push((await buffered.tree.apply(prior.ref,ops)).nextRoot)}
   else refs.push(await buffered.tree.create(message))
  }
  await buffered.flush([headerRef,...refs])
  // Only captureUpdate's normalized, frozen input is safe for byte reuse.
  const digestBase=incremental&&captured.normalized===value&&baseSnapshot.timeline?.branchId===body.timeline?.branchId?proof:undefined
  const metadata={kind:'tavern-chat-records-v1',chatId:id,storageRevision:value._storageRevision,keys,resourceEncoding:codec?3:0,encodedSha256:encodedDigest(encoded,digestBase)}
  const previous=await store.readHead(id),verifyBeforePublish=async snapshotId=>{
   const restored=await readSnapshot(id,snapshotId,reuse?baseSnapshot:undefined)
   if(!sameLogical(restored,value,captured))throw failure('Page Chat roundtrip differs')
   await beforePublish?.({snapshotId})
   // A header-only edit leaves the history proof unchanged. Offer the verified
   // new header for the second read, with a fresh reader and no shared I/O.
   if(resourceCodec===undefined&&incremental&&body.messages===proof.body.messages&&
      body.timeline?.branchId===baseSnapshot.timeline?.branchId)baseSnapshot=restored
  }
  let result
  if(!previous)result=await store.create(id,{state:{headerRef},metadata,messages:refs.map(ref=>({ref}))},{verifyBeforePublish})
  else{
   const old=await messageRefs(await pin(id,previous.snapshotCursor.snapshotId)),common=Math.min(old.length,refs.length),edits=[]
   for(let position=0;position<common;position++)if(old[position]!==refs[position])edits.push({position,message:{ref:refs[position]}})
   result=await store.commit(id,{expectedRevision:previous.revision,state:{headerRef},metadata,edits,truncateTo:common,append:refs.slice(common).map(ref=>({ref}))},{verifyBeforePublish})
  }
  // A construction head is not authoritative until the caller publishes route.
  const snapshot=await readSnapshot(id,result.snapshotId,reuse?baseSnapshot:undefined)
  if(!sameLogical(snapshot,value,captured))throw failure('Page Chat final roundtrip differs')
  return Object.defineProperty({...result,storageRevision:value._storageRevision},'snapshot',{value:snapshot})
 }
 async function publish(chatId,value){await mkdir(path.dirname(routePath(chatId)),{recursive:true});await writePageAuthority(files,routePath(chatId),value)}
 async function readField(pinned,pointer){
  const parts=pointer.slice(1).split('/').map(part=>part.replace(/~1/g,'/').replace(/~0/g,'~')),key=parts.shift(),body={}
  own(body,'id',pinned.id);own(body,'_storageRevision',pinned.storageRevision)
  const encoded=await tree(pinned.id).get(pinned.head.state.headerRef,'/'+key.replace(/~/g,'~0').replace(/\//g,'~1'))
  if(encoded===undefined)return undefined
  own(body,key,encoded);let value=(await decode(pinned,body))[key]
  for(const part of parts){if(value===null||typeof value!=='object'||!Object.hasOwn(value,part))return undefined;value=value[part]}
  return value
 }
 async function readMessages(pinned,indices){
  const rows=[],reader=tree(pinned.id)
  // Pin one contiguous window at a time. Sparse slices keep their original
  // order and never require the intervening pages or their resources.
  for(let from=0;from<indices.length;){
   let end=from+1
   while(end<indices.length&&end-from<500&&indices[end]===indices[end-1]+1)end++
   const page=await store.readHistoryPage(pinned.id,{cursor:{snapshotId:pinned.snapshotId,before:indices[end-1]+1},limit:end-from})
   for(let offset=from;offset<end;offset++){
    const index=indices[offset],row=page.messages[offset-from]
    if(row?.position!==index)throw failure('Selected message position mismatch')
    const raw=await reader.get(row.message.ref),decoded=await decode(pinned,{id:pinned.id,_storageRevision:pinned.storageRevision,messages:[raw]})
    rows.push({message_id:index,message:decoded.messages[0]})
   }
   from=end
  }
  return rows
 }
 const api={root,route,routePath,pin,prepare,captureChanges,captureUpdate,publish,readSnapshot,readField,readMessages,store}
 for(const name of ['route','pin','readSnapshot','readField','readMessages']){const operation=api[name];api[name]=(...args)=>store.withRead(async()=>{if(name==='readField'||name==='readMessages')await store.readHead(args[0].id,{snapshotId:args[0].snapshotId});return operation(...args)})}
 api.publish=(...args)=>store.withMutation(()=>publish(...args))
 api.prepare=(...args)=>store.withMutation(async()=>{const result=await store.captureCreated(()=>prepare(...args));return Object.defineProperty(result.value,'createdBlocks',{value:result.refs})})
 return Object.freeze(api)
}
