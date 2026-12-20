import {createHash} from 'node:crypto'
import {boundDisplayCaptures,checkedDisplayCaptureBytes} from './display-capture-budget.js'

export function displayMessageIdentity(chat,message){
 return JSON.stringify([chat.id,chat.sessionId,chat.timeline?.branchId||'',Number(chat.tavernHelperLifecycleRevision)||0,
  message.turn,message.tavernHistoryKey||'',message.id??'',
  createHash('sha256').update(JSON.stringify([message.text,message.sourceText,message.displayText,message.swipeId])).digest('hex')])
}
const locator=frame=>JSON.stringify([Number(frame.partIndex)||0,String(frame.panelId||'')])
function copyFrame(frame){
 const available=Object.hasOwn(frame,'dom')||Object.hasOwn(frame,'console')||Object.hasOwn(frame,'errors')||Object.hasOwn(frame,'network')
 return {...structuredClone(frame),...(available?{}:{status:'仅保留定位信息；运行证据已过期或服务已重启，请重新打开页面采集。'})}
}

/** Captured DOM is diagnostic evidence, not a durable part of the story. */
export function createDisplayDiagnostics({maxBytes=16*1024*1024,maxFrames=128}={}){
 const rows=new Map(),pending=new Map();let bytes=0
 function remove(key){const row=rows.get(key);if(row){bytes-=row.bytes;rows.delete(key)}}
 function stageFrame(identity,frame){
  const copy=structuredClone(frame),size=checkedDisplayCaptureBytes(copy)
  const key=JSON.stringify([identity,locator(copy)])
  // Keep only unresolved tickets, never evidence, outside the cache. Publishing
  // supersedes earlier tickets for this locator even if the row is later evicted.
  const tickets=pending.get(key)??new Set(), ticket=Symbol()
  tickets.add(ticket);pending.set(key,tickets)
  function discard(){
   if(tickets.delete(ticket)&&!tickets.size)pending.delete(key)
  }
  function publish(){
   if(!tickets.has(ticket))return
   for(const earlier of tickets){
    if(earlier===ticket)break
    tickets.delete(earlier)
   }
   discard()
   remove(key)
   if(size>maxBytes)return
   rows.set(key,{identity,frame:copy,bytes:size});bytes+=size
   while(rows.size>maxFrames||bytes>maxBytes)remove(rows.keys().next().value)
  }
  publish.discard=discard
  return publish
 }
 function put(chat,message,frame){stageFrame(displayMessageIdentity(chat,message),frame)()}
 function visibleFrames(identity,message){
  const frames=new Map((message.displayRuntime?.frames||[]).map(frame=>[locator(frame),frame]))
  for(const row of rows.values())if(row.identity===identity)frames.set(locator(row.frame),row.frame)
  return frames.size?boundDisplayCaptures([...frames.values()]):[]
 }
 function read(chat,message){
  const frames=visibleFrames(displayMessageIdentity(chat,message),message)
  return frames.length?{version:2,sourceActivityAt:message.displayRuntime?.sourceActivityAt,frames:frames.map(copyFrame)}:null
 }
 // Bind one observation to its original snapshot. Apply the same eviction
 // rules as a full debug read, then copy only the frame this panel compares.
 function prepareCapture(chat,message,partIndex,panelId){
  const identity=displayMessageIdentity(chat,message)
  const matches=frame=>Number(frame?.partIndex)===partIndex&&String(frame.panelId??'')===panelId
  const frame=visibleFrames(identity,message).find(matches)
  return {identity,matches,existingFrame:frame&&copyFrame(frame),stage:value=>stageFrame(identity,value)}
 }
 return {put,read,prepareCapture,stats:()=>({frames:rows.size,bytes})}
}
