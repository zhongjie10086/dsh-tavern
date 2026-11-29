import {walkSp129} from './sp129-source.js';

// The original UI pauses/clears pending before stopping the host. Its STOPPED
// listener can consequently retain a STARTED claim for the previous attempt.
// A new ordinary STARTED event may replace only that obsolete attempt claim.
export function adaptSp129Continuation(ctx){
 // A first logical module write has no prior frame. The original table-data
 // fingerprint cannot hash undefined; preserve both existence and value CAS.
 const storage=ctx.function('createZeroLayerContinuationAgentStorage_ACU'),frameGuards=[];
 walkSp129(storage,node=>{
  if(node.type==='BinaryExpression'&&node.operator==='!=='&&node.left?.type==='CallExpression'&&
    node.right?.callee?.name===node.left.callee.name&&node.left.arguments[0]?.property?.name==='previous'&&
    node.right.arguments[0]?.object?.property?.property?.name==='index')frameGuards.push(node)
 });
 if(frameGuards.length!==1)throw Error('SP logical continuation frame baseline guard changed');
 const guard=frameGuards[0],assignment=ctx.text(guard.left.arguments[0].object),slot=guard.right.arguments[0]
 ctx.replace(guard,'(Object.prototype.hasOwnProperty.call('+ctx.text(slot.object)+','+ctx.text(slot.property)+')!=='+assignment+'.existed||('+assignment+'.existed&&'+ctx.text(guard)+'))');

 const classes=ctx.root.body.filter(node=>node.type==='ClassDeclaration'&&node.id.name==='ContinuationHostGenerationBridge_ACU');
 if(classes.length!==1)throw Error('SP continuation bridge class changed');
 const method=classes[0].body.body.filter(node=>node.key.name==='onGenerationStarted');
 if(method.length!==1)throw Error('SP continuation started method changed');
 const guards=[];walkSp129(method[0].value,node=>{if(node.type==='IfStatement'&&ctx.text(node.test)==='this.startedByChat.has(s)'&&ctx.text(node.consequent)==='return ignored("sequence_conflict");')guards.push(node)});
 if(guards.length!==1)throw Error('SP continuation sequence claim guard changed');
 ctx.replace(guards[0],`if(this.startedByChat.has(s)){
  const prior=this.startedByChat.get(s),pending=i.readPendingHostTurn()?.pending;
  if(!pending||prior.attemptId===pending.identity.attemptId||prior.sequence===t)return ignored("sequence_conflict");
  this.startedByChat.delete(s);
 }`);
}
