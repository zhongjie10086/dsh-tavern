import {walkSp129,sp129RootNodes} from './sp129-source.js';
// Adapt only the bound logical-turn model invocation. Capture fetches do not
// dispatch, and all original preset selection/transport/cancellation stays intact.
export function adaptSp129Quiet(ctx){
 const forwards=[];sp129RootNodes(ctx).forEach(node=>{if(['FunctionDeclaration','FunctionExpression'].includes(node.type)&&node.id?.name==='forward_ACU')forwards.push(node)});
 if(forwards.length!==1)throw Error('SP 零层真实发送契约改变');
 const forward=forwards[0]
 if(ctx.version==='2.1.9')return adaptMainConnection(ctx,forward)
 const calls=[];walkSp129(forward,node=>{if(node.type==='CallExpression'&&node.callee.name==='callAIWithResolvedPreset_ACU')calls.push(node)});
 if(calls.length!==1||!ctx.text(forward).includes('beforeDispatch()'))throw Error('SP 零层发送前确认契约改变');
 const call=calls[0],args=call.arguments.map(arg=>ctx.text(arg));
 if(args.length!==5||call.arguments[0].type!=='MemberExpression'||call.arguments[0].property.name!=='messages')throw Error('SP 零层最终消息契约改变');
 ctx.replace(call,`getHostWindow().__dshSpQuietRequest(${args[0]},async(__dshQuietMessages)=>callAIWithResolvedPreset_ACU(__dshQuietMessages,${args.slice(1).join(',')}),${args[2]})`);
}

// 2.1.9 forwards the captured ST body through the host's main connection.
// Serial turns persist the dispatch transition first. Concurrent turns release
// the capture lock and forward the same object later, outside st.generate().
function adaptMainConnection(ctx,forward){
 const captures=[],gates=[],claims=[],sends=[]
 walkSp129(forward,node=>{
  if(node.type==='VariableDeclaration'&&node.declarations[0]?.init?.callee?.name==='buildCapturedRequest_ACU')captures.push(node)
  if(node.type!=='CallExpression')return
  if(node.callee.property?.name==='captureOnly')claims.push(node)
  if(node.callee.property?.name==='beforeDispatch')gates.push(node)
  if(node.callee.name==='forwardZeroLayerHostRequest_ACU')sends.push(node)
 })
 const capture=captures[0],name=capture?.declarations[0]?.id?.name
 if([captures,gates,claims,sends].some(list=>list.length!==1)||!name||
    !(capture.end<=claims[0].start&&claims[0].end<gates[0].start&&gates[0].end<sends[0].start)||
    claims[0].arguments[0]?.name!==name||sends[0].arguments[0]?.name!==name||
    gates[0].callee.object.name!==forward.params[1]?.name)
  throw Error('SP 2.1.9 零层捕获或派发许可改变')
 const deliver=ctx.function('forwardZeroLayerHostRequest_ACU')
 const [request,options]=deliver.params
 const dispatches=sp129RootNodes(ctx).filter(node=>node.type==='CallExpression'&&node.callee.name===deliver.id.name)
 const transports=[],parsers=[]
 walkSp129(deliver,node=>{
  if(node.type!=='CallExpression')return
  if(node.callee.name==='pristineFetch_ACU')transports.push(node)
  if(node.callee.name==='readFetchChatTurn_ACU')parsers.push(node)
 })
 if(!deliver.async||!request?.name||!options?.name||dispatches.length!==2||
    !dispatches.some(call=>call.arguments[0]?.property?.name==='captured')||
    transports.length!==1||transports[0].arguments[0]?.value!=='/api/backends/chat-completions/generate'||
    !ctx.text(transports[0]).includes('JSON.stringify('+request.name+'.payload)')||
    parsers.length!==1||parsers[0].start<transports[0].end)
  throw Error('SP 2.1.9 零层正文连接或返回格式改变')
 ctx.insert(capture.end,'getHostWindow().__dshBindSpQuietRequest('+name+');')
 ctx.insert(deliver.body.start+1,'return __dshTrackSpWork(getHostWindow().__dshSpQuietRequest('+request.name+'.messages,async()=>{')
 ctx.insert(deliver.body.end-1,'},'+options.name+'?.signal,'+request.name+'));')
}
