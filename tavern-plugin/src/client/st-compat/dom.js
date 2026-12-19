// A bounded ST message surface for scripts in their own frame. The message
// document and the real composer retain ownership of rendering and submission.
function installTavernStDom(win, state) {
 const doc=win.document;
 if(!doc?.createElement)return;
 let root;
 const rows=new Map();
 function sync(){
   if(!root)return;
   const messages=state().messages||[],first=Math.max(0,messages.length-30);
   for(const [id,node] of rows)if(id<first||id>=messages.length){node.remove();rows.delete(id)}
   for(let id=first;id<messages.length;id++){
     const message=messages[id];
     let node=rows.get(id);
     if(!node){
       node=doc.createElement('div');
       node.className='mes';
       node.setAttribute('mesid',String(id));
       const label=doc.createElement('span'),text=doc.createElement('div');
       label.className='name_text';text.className='mes_text';
       node.append(label,text);
       node.stParts={label,text};
       rows.set(id,node);root.append(node);
     }
     const {label,text}=node.stParts;
     const raw=String(message.message??'');
     if(node.stSource!==raw){node.stSource=raw;text.textContent=raw}
     label.textContent=message.name||'';
     node.classList.toggle('last_mes',id===messages.length-1);
     node.setAttribute('is_user',String(message.role==='user'));
     node.setAttribute('is_system',String(message.role==='system'));
     node.setAttribute('swipeid',String(message.swipe_id??0));
     node.hidden=!!message.is_hidden;
   }
 }
 function mount(){
   if(doc.getElementById('chat'))return;
   root=doc.createElement('div');root.id='chat';root.hidden=true;
   doc.body.append(root);sync();
 }
 if(doc.body)mount();else doc.addEventListener('DOMContentLoaded',mount,{once:true});
 win.__dshSyncStDom=sync;
 win.addEventListener('pagehide',()=>{
   doc.removeEventListener('DOMContentLoaded',mount);
   root?.remove();root=null;rows.clear();
 },{once:true});
}
