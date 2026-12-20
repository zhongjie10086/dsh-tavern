import {createHash} from 'node:crypto'
// Scheduling analysis only. No inferred role ever grants permission to skip failed validation.
import { parse } from 'acorn'

// The possible alias types are fixed. Bit unions avoid allocating a Set for
// every expression, including the many expressions with no relevant type.
const GLOBAL=1, MVU=2, EVENTS=4, EVENT=8, CODE=16, REFLECT=32, OBJECT=64,
      REFLECT_READ=128, WAIT=256, REGISTER=512

const analysisScope=Symbol('scope'), finalTypes=Symbol('types')
function analyzeSource(source) {
  let tree
  try { tree = parse(String(source), {ecmaVersion:'latest',sourceType:'module',allowAwaitOutsideFunction:true}) }
  catch { return {version:1,requiresCore:true,coreStart:'attempt',validation:false,dependsOnMvu:false,analyzed:false,unknown:['parse-failed']} }
  const rows = [], assignments = []
  const scope = (parent, functional=false) => ({parent,functional,bindings:new Map()})
  const root = scope(null,true)
  const find = (current,name) => {for(let at=current;at;at=at.parent)if(at.bindings.has(name))return at.bindings.get(name)}
  function declare(pattern,current) {
    if(!pattern)return
    if(pattern.type==='Identifier'){if(!current.bindings.has(pattern.name))current.bindings.set(pattern.name,{types:0, readers:null});return}
    if(pattern.type==='RestElement')declare(pattern.argument,current)
    else if(pattern.type==='AssignmentPattern')declare(pattern.left,current)
    else if(pattern.type==='ArrayPattern')pattern.elements.forEach(value=>declare(value,current))
    else if(pattern.type==='ObjectPattern')pattern.properties.forEach(value=>declare(value.type==='RestElement'?value.argument:value.value,current))
  }
  function visit(node,current,parent) {
    if(!node||typeof node!=='object'||!node.type)return
    // This Acorn tree belongs only to this analysis. Resolve references after
    // all declarations are known, including ones later in the same scope.
    if(node.type==='Identifier'){
      if(parent.type==='MemberExpression' && parent.property===node && !parent.computed)return
      if(['Property','MethodDefinition','PropertyDefinition'].includes(parent.type) && parent.key===node && !parent.computed && !parent.shorthand)return
      if(['LabeledStatement','BreakStatement','ContinueStatement'].includes(parent.type) && parent.label===node)return
      node[analysisScope]=current
      rows.push(node)
      return
    }
    if(node.type==='FunctionDeclaration'||node.type==='ClassDeclaration')declare(node.id,current)
    if(/Function(?:Expression|Declaration)$/.test(node.type)){
      current=scope(current,true);declare(node.id,current);node.params.forEach(param=>declare(param,current))
    }else if(['BlockStatement','CatchClause','ForStatement','ForOfStatement','ForInStatement','SwitchStatement','ClassExpression','ClassDeclaration'].includes(node.type)){
      current=scope(current);if(node.type==='CatchClause')declare(node.param,current)
      if(node.type.startsWith('Class'))declare(node.id,current)
    }
    if(node.type.endsWith('Expression')||node.type==='ImportDeclaration'||node.type==='ExportNamedDeclaration'||node.type==='ExportAllDeclaration')rows.push(node)
    if(node.type==='VariableDeclaration'){
      let target=current;if(node.kind==='var')while(target.parent&&!target.functional)target=target.parent
      for(const declaration of node.declarations){declare(declaration.id,target);assignments.push({pattern:declaration.id,value:declaration.init,current:target})}
    }
    if(node.type==='ImportDeclaration')node.specifiers.forEach(item=>declare(item.local,current))
    if(node.type==='AssignmentExpression')assignments.push({pattern:node.left,value:node.right,current})
    for(const key in node){
      if(key==='start'||key==='end'||key==='type'||!Object.hasOwn(node,key))continue
      const value=node[key]
      if(Array.isArray(value))for(const child of value)visit(child,current,node)
      else if(value?.type)visit(value,current,node)
    }
  }
  visit(tree,root)
  const staticProperty = node => node?.computed ? node.property?.type==='Literal'?String(node.property.value):null : node?.property?.name
  let requiresCore=false,validation=false,dependsOnMvu=false; const unknown=new Set()
  function property(types,name) {
    if((types&GLOBAL)&&name==='Mvu'){dependsOnMvu=true;return MVU}
    if((types&MVU)&&name==='events'){requiresCore=true;validation=true;return EVENTS}
    if(types&EVENTS)return EVENT
    if((types&GLOBAL)&&['eval','Function'].includes(name))return CODE;
    if((types&GLOBAL)&&name==='Reflect')return REFLECT;
    if((types&GLOBAL)&&name==='Object')return OBJECT;
    if((types&REFLECT)&&['get','getOwnPropertyDescriptor'].includes(name)||(types&OBJECT)&&['getOwnPropertyDescriptor','getOwnPropertyDescriptors'].includes(name))return REFLECT_READ;
    if((types&CODE)&&['bind','call','apply'].includes(name))return CODE;
    if((types&GLOBAL)&&name==='waitGlobalInitialized')return WAIT
    if((types&GLOBAL)&&['eventOn','eventOnce','eventMakeFirst','eventMakeLast'].includes(name))return REGISTER
    return 0
  }
  function types(node) {
    if(!node)return 0
    if(node[finalTypes]!==undefined)return node[finalTypes]
    if(node.type==='Identifier'){
      if(!node[analysisScope])return 0
      const bound=find(node[analysisScope],node.name)
      if(bound){
        if(reader!==null)(bound.readers??=new Set()).add(reader)
        return bound.types
      }
      if(node.name==='Mvu'){dependsOnMvu=true;return MVU}
      if(['window','globalThis','self'].includes(node.name))return GLOBAL
      if(['eval','Function'].includes(node.name))return CODE;
      if(node.name==='Reflect')return REFLECT;
      if(node.name==='Object')return OBJECT;
      if(node.name==='waitGlobalInitialized')return WAIT
      if(['eventOn','eventOnce','eventMakeFirst','eventMakeLast'].includes(node.name))return REGISTER
    }
    if(node.type==='MemberExpression')return property(types(node.object),staticProperty(node))
    if(node.type==='ChainExpression')return types(node.expression)
    if(node.type==='AwaitExpression')return types(node.argument)
    if(node.type==='AssignmentExpression')return types(node.right)
    if(node.type==='SequenceExpression')return types(node.expressions.at(-1))
    if(node.type==='ConditionalExpression')return types(node.consequent)|types(node.alternate)
    if(node.type==='LogicalExpression')return types(node.left)|types(node.right)
    if(node.type==='CallExpression'){
      const callee=types(node.callee),argument=node.arguments[0]
      if(callee&REFLECT_READ){
        const target=types(argument),key=node.arguments[1];
        if(target&(GLOBAL|MVU|EVENTS)){
          unknown.add('reflective-global-read');
          return property(target,key?.type==='Literal'?String(key.value):null);
        }
      }
      if(callee&CODE)return CODE;
      if((callee&WAIT)&&argument?.type==='Literal'&&argument.value==='Mvu'){dependsOnMvu=true;return MVU}
      if(callee&REGISTER){
        if(types(argument)&EVENT)validation=true
        if(argument?.type==='Literal'&&/^mag_(?:variable_|command_parsed|before_message_update)/.test(String(argument.value)))validation=true
      }
    }
    return 0
  }
  // Only assignments which read a changed binding need another evaluation.
  // Keep source order within each pass, including forward edges in this pass
  // and backward edges in the next. A read may appear after an alias changes.
  let reader=null, last=assignments.length-1, nextFirst=assignments.length, nextLast=-1
  function assign(pattern,value,current) {
    if(!pattern||!value)return
    if(pattern.type==='Identifier'){
      const bound=find(current,pattern.name)
      if(!bound||(bound.types|value)===bound.types)return
      bound.types|=value
      if(bound.readers)for(const index of bound.readers){
        assignments[index].dirty=true
        if(index>reader)last=Math.max(last,index)
        else {nextFirst=Math.min(nextFirst,index);nextLast=Math.max(nextLast,index)}
      }
    }else if(pattern.type==='AssignmentPattern')assign(pattern.left,value,current)
    else if(pattern.type==='ObjectPattern'){
      for(const item of pattern.properties){
        if(item.type==='RestElement')continue
        const key=item.computed?item.key.type==='Literal'?String(item.key.value):null:item.key.name??String(item.key.value)
        assign(item.value,property(value,key),current)
      }
    }
  }
  for(let pass=0, first=0;pass<=assignments.length&&first<=last;pass++){
    for(reader=first;reader<=last;reader++){
      const row=assignments[reader]
      if(pass&&!row.dirty)continue
      row.dirty=false
      assign(row.pattern,types(row.value),row.current)
    }
    first=nextFirst;last=nextLast;nextFirst=assignments.length;nextLast=-1
  }
  reader=null
  // Bindings are now stable. Evaluate children before their parents, then
  // report unknown boundaries in the original preorder.
  for(let i=rows.length-1;i>=0;i--)rows[i][finalTypes]=types(rows[i])
  for(const node of rows) {
    // Acquiring a code evaluator is already an unknown boundary: it can escape,
    // be rebound, or be invoked by code not represented in this source graph.
    if(node[finalTypes]&CODE)unknown.add('runtime-code');
    if(node[finalTypes]&REFLECT_READ)unknown.add('reflective-read');
    if(['ImportDeclaration','ExportAllDeclaration'].includes(node.type)||node.type==='ExportNamedDeclaration'&&node.source||node.type==='ImportExpression')unknown.add('module-graph');
    if(['CallExpression','NewExpression'].includes(node.type)&&(types(node.callee)&CODE))unknown.add('runtime-code');
    if(['CallExpression','NewExpression'].includes(node.type)&&node.callee?.type==='Identifier'&&['eval','Function'].includes(node.callee.name)&&!find(node.callee[analysisScope],node.callee.name))unknown.add('runtime-code');
    if(node.type==='MemberExpression'&&node.computed&&node.property?.type!=='Literal'&&(types(node.object)&GLOBAL))unknown.add('runtime-global-property');
    if(node.type==='CallExpression'&&node.callee?.type==='MemberExpression'&&staticProperty(node.callee)==='createElement'&&node.arguments[0]?.value==='script')unknown.add('runtime-script-element');
    if(['CallExpression','NewExpression'].includes(node.type)&&node.callee?.type==='MemberExpression'&&['eval','Function'].includes(staticProperty(node.callee))&&(types(node.callee.object)&GLOBAL))unknown.add('runtime-code');
  }
  // R8 Z86: a confirmed validator waits for a ready core. A script whose role is
  // unknown only waits for this core attempt to end (ready or failed), as in the
  // original helper where it loads beside MVU; a failed core still pauses settlement.
  return {version:1,requiresCore:requiresCore||unknown.size>0,...(!requiresCore&&!validation&&unknown.size>0?{coreStart:'attempt'}:{}),validation,dependsOnMvu,analyzed:true,unknown:[...unknown]}
}

// The entire graph is gated before its entry script element is inserted. Static
// imports execute before the entry body; injecting an await into that body is
// insufficient. Missing/dynamic graphs stay unknown and never imply optionality.
const cache=new Map();let cacheBytes=0;
export function analyzeMvuInitialization(source) {
  source=String(source||'');
  if(cache.has(source))return structuredClone(cache.get(source).plan);
  const digest=createHash('sha256').update(source).digest('hex');
  let analysis;
  try{analysis=analyzeSource(source)}catch{analysis={version:1,requiresCore:true,coreStart:'attempt',validation:false,dependsOnMvu:false,analyzed:false,unknown:['analysis-failed']}}
  const plan={...analysis,sourceDigest:digest};
  cachePlan(source,plan);
  return structuredClone(plan);
}
// Internal to the private compiler channel. Bind the plan to the final text,
// including host edits. Never read startup hints from imported script metadata.
export function rememberCompiledMvuPlan(source,plan) {
  if(!cache.has(source)&&plan?.version===1&&Array.isArray(plan.unknown)&&plan.sourceDigest===createHash('sha256').update(source).digest('hex'))cachePlan(source,structuredClone(plan))
}
function cachePlan(source,plan) {
  const bytes=Buffer.byteLength(source);
  if(bytes<=16*1024*1024){
    while(cache.size&&(cache.size>=128||cacheBytes+bytes>16*1024*1024)){const [key,row]=cache.entries().next().value;cache.delete(key);cacheBytes-=row.bytes;}
    cache.set(source,{plan,bytes});cacheBytes+=bytes;
  }
}
export function prepareMvuScriptStartup(script) {
  if(['official-mvu','card-mvu'].includes(script?.system))return {...script,mvuSourceDigest:script.sourceDigest||createHash('sha256').update(String(script.content||'')).digest('hex')};
  if(typeof script?.content==='string'&&script.content.length)return {...script,mvuInitialization:analyzeMvuInitialization(script.content)};
  const plan=script?.mvuInitialization;
  if(script?.sourceDigest&&plan?.version===1&&plan.sourceDigest===script.sourceDigest)return script;
  return {...script,mvuInitialization:{version:1,requiresCore:true,coreStart:'attempt',validation:false,dependsOnMvu:false,analyzed:false,unknown:['source-unavailable']}};
}
export function prepareMvuStartupView(view) {
  if(!view||!Array.isArray(view.tavernHelperScripts))return view;
  return {...view,tavernHelperScripts:view.tavernHelperScripts.map(prepareMvuScriptStartup)};
}
