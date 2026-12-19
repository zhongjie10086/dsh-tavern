import {walkSp} from './sp-original-source.js'

// The upstream hard-delete writer creates a second full root. Reuse its
// covered-checkpoint downgrade only after strict replay proves every retained
// assistant boundary unchanged. Keep the original transaction's rollback/save.
export function adaptSpTemplateCheckpoint(ctx) {
 adaptInitialSeedNotification(ctx)
 const fn=ctx.function('commitCurrentFloorTemplateChanges_ACU'),matches=[]
 walkSp(fn,node=>{if(node.type==='LogicalExpression'&&node.left.type==='Identifier'&&node.right.type==='AssignmentExpression'&&node.right.right.type==='CallExpression'&&node.right.right.callee.name==='beginMaterialCheckpointSync_ACU')matches.push(node)})
 if(matches.length!==1||ctx.text(matches[0])!=='N&&(F=beginMaterialCheckpointSync_ACU(C,m.index))')throw Error('SP hard-delete checkpoint boundary changed')
 // The existing full root and the target message's isolated data are
 // distinct objects. Resolve the root in the enclosing commit block.
 const sync=matches[0],roots=[]
 walkSp(fn,node=>{
  if(node.start>sync.start||node.end<sync.end)return false
  if(node.type!=='BlockStatement')return
  for(const stmt of node.body){
   if(stmt.start>=sync.start)break
   if(stmt.type!=='VariableDeclaration'||stmt.kind!=='const')continue
   for(const binding of stmt.declarations)
    if(binding.id.type==='Identifier'&&binding.init&&ctx.text(binding.init)==='"existing_full_checkpoint"===E.kind?E.checkpoint:null')roots.push(binding.id.name)
  }
 })
 if(roots.length!==1)throw Error('SP hard-delete existing checkpoint binding changed')
 const [root]=roots
 ctx.replace(sync,`(N&&${root}&&${root}.index<m.index&&await __dshConvergeHardDeleteCheckpoint_ACU(C,g,${root}.index,m.index),assertTemplateCommitChatContext_ACU(C,t),${ctx.text(sync)})`)
 ctx.insert(ctx.root.start+1,hardDeleteCheckpointProof)
}

// The first generation can materialize template rows after the host has cached
// the header-only view. SQLite may replace the export during its subsequent reload.
function adaptInitialSeedNotification(ctx) {
 const hooks=ctx.rootNodes.filter(node=>node.type==='FunctionDeclaration'&&node.id?.name==='ensureInitialSeedCheckpointBeforeGeneration_ACU')
 if(hooks.length!==1)throw Error('SP 首楼初始化入口不唯一')
 const block=hooks[0].body.body[0]?.block
 const [write,ret]=block?.body.slice(-2)||[]
 const result=write?.declarations?.[0]
 if(result?.init?.argument?.callee?.name!=='ensureInitialSeedCheckpoint_ACU'||result.id.type!=='Identifier'||ret?.type!=='ReturnStatement')throw Error('SP 首楼初始化回执形态改变')
 const name=result.id.name
 if(ctx.text(ret.argument)!==name+'?.success&&isSqliteMode()&&await reloadStorageProvider(),'+name)throw Error('SP 首楼 provider 重载边界改变')
 ctx.insert(write.start,'const __dshSeedChat=currentChatKey_ACU(),__dshSeedKey=getCurrentIsolationKey_ACU();')
 ctx.replace(ret,`if(${name}?.success){
   const loaded=!isSqliteMode()||(await reloadStorageProvider())?.ok===true;
   if(loaded&&__dshSeedChat!==null&&currentChatKey_ACU()===__dshSeedChat&&getCurrentIsolationKey_ACU()===__dshSeedKey&&${ctx.hostName}.AutoCardUpdaterAPI===${ctx.apiName})
    ${ctx.apiName}._notifyTableUpdate({persisted:true});
  }return ${name};`)
}

export const hardDeleteCheckpointProof=`
async function __dshConvergeHardDeleteCheckpoint_ACU(chat,key,rootIndex,targetIndex){
 const roots=collectV2FullCheckpointIndices_ACU(chat,key);
 if(roots.length!==2||roots[0]!==rootIndex||roots[1]!==targetIndex)throw new Error('模板删表 checkpoint 根身份不唯一，已拒绝汇合');
 const boundaries=[];for(let index=rootIndex;index<=targetIndex;index++)if(chat[index]&&!chat[index].is_user)boundaries.push(index);
 const options={updateRuntimeState:false,compatibilityMode:'disabled',allowTemporaryTemplateBaseline:false};
 const stamp=computeReplayHeadRevisionDigest_ACU(chat,key),target=chat[targetIndex];
 const before=await loadTableStatesAtBoundariesFromFramesV2Detailed_ACU(chat,key,boundaries,options),candidate=structuredClone(chat);
 if(!downgradeV2FullCheckpointAtIndex_ACU(candidate,key,targetIndex))throw new Error('模板删表 checkpoint 无法复用原包边界转换');
 const violation=assertSingleActiveFullCheckpointV2_ACU(candidate,key,'hard_delete_convergence');if(violation)throw new Error(violation);
 const after=await loadTableStatesAtBoundariesFromFramesV2Detailed_ACU(candidate,key,boundaries,options);
 for(const index of boundaries){
  const a=before.get(index),b=after.get(index);
  if(!a||!b||a.requiresCheckpointConvergence||b.requiresCheckpointConvergence||a.compatibilityRepairs?.length||b.compatibilityRepairs?.length||getTableDataFingerprint_ACU(a.data)!==getTableDataFingerprint_ACU(b.data))throw new Error('模板删表历史回放不等价，已拒绝汇合：'+index);
  const left=deriveSheetLifecycleFromFramesV2_ACU(chat,key,{maxMessageIndex:index}),right=deriveSheetLifecycleFromFramesV2_ACU(candidate,key,{maxMessageIndex:index});
  if(left.indeterminateSheetKeys?.length||right.indeterminateSheetKeys?.length||JSON.stringify(left.hiddenSheetKeys)!==JSON.stringify(right.hiddenSheetKeys))throw new Error('模板删表隐藏表历史不等价，已拒绝汇合：'+index);
  for(const sheet of left.hiddenSheetKeys)if(getTableDataFingerprint_ACU({[sheet]:left.statusBySheetKey[sheet]?.restoreSourceData})!==getTableDataFingerprint_ACU({[sheet]:right.statusBySheetKey[sheet]?.restoreSourceData}))throw new Error('模板删表隐藏表恢复数据不等价，已拒绝汇合：'+index);
 }
 if(chat[targetIndex]!==target||computeReplayHeadRevisionDigest_ACU(chat,key)!==stamp)throw new Error('模板删表历史在证明期间变化，已拒绝汇合');
 const frame=candidate[targetIndex].TavernDB_ACU_IsolatedData[key].storageFrame;
 chat[targetIndex].TavernDB_ACU_IsolatedData[key].storageFrame=frame;
}
`;
