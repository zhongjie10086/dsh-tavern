import {walkSp129} from './sp129-source.js'

// 1.4.2 reads the native world-info module dynamically. The isolated host
// supplies the same live catalog and bindings through its scoped Helper API.
// Keep the original read guards, native entry conversion and error handling.
export function adaptSp142Worldbook(ctx) {
 if(!ctx.since142)return
 const reader=ctx.function('createFreshWorldbookReader_ACU')
 const statements=reader.body.body
 const load=statements.flatMap(node=>node.declarations||[]).find(node=>node.id.name==='loadModule')
 const capability=statements.find(node=>node.id?.name==='canLoadModule')
 const capture=statements.find(node=>node.id?.name==='captureScope')
 const modules=[],primaries=[]
 // 2.1.9 captures just the current character's additional books. Its helper
 // holds the module binding, while captureScope has a shadowing character.
 const extras=ctx.version==='2.1.9'?statements.find(node=>node.id?.name==='captureCurrentCharExtraBooks'):capture
 if(ctx.version==='2.1.9'&&(!capture||!ctx.text(capture).includes('captureCurrentCharExtraBooks(')))throw Error('SP 2.1.9 世界书作用域检查改变')
 if(extras)walkSp129(extras,node=>{
  if(node.type==='MemberExpression'&&node.property.name==='world_info')modules.push(node.object)
 })
 walkSp129(reader,node=>{
  if(node.type==='ChainExpression'&&node.expression.property?.name==='world'&&node.expression.object.property?.name==='extensions'){
   const character=node.expression.object.object.object
   if(character?.type==='Identifier')primaries.push({node,character})
  }
 })
 if(load?.init?.type!=='ArrowFunctionExpression'||!capability||modules.length!==1||modules[0].type!=='Identifier'||primaries.length!==2)
  throw Error('SP '+ctx.version+' 世界书读取协议与已验证原包不符')
 ctx.replace(capability.body,`{
  const win=host();
  return typeof win?.getWorldbookNames==='function'&&typeof win?.getCharWorldbookNames==='function';
 }`)
 ctx.insert(reader.body.start+1,`
  function __dshCurrentBookBinding(){
   if(typeof host()?.getCharWorldbookNames!=='function')throw new WorldbookReadError_ACU('api_unavailable','bindings');
   return host().getCharWorldbookNames('current');
  }
 `)
 for(const {node,character} of primaries)ctx.replace(node,`(${character.name}?__dshCurrentBookBinding().primary:undefined)`)
 ctx.replace(load.init,`async()=>{
  if(!canLoadModule())throw new WorldbookReadError_ACU('api_unavailable','bindings');
  return ${modules[0].name}??={
   get world_names(){return host().getWorldbookNames()},
   get world_info(){
    const api=context(),character=api.characters?.[api.characterId??api.this_chid];
    const charLore=typeof character?.avatar==='string'?[{name:character.avatar.replace(/\\.[^/.]+$/,''),extraBooks:__dshCurrentBookBinding().additional}]:[];
    return {charLore};
   }
  };
 }`)
}
