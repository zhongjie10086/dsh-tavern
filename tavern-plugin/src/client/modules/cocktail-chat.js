function tavernCocktailFoldsCode(view){return tavernCocktailChatSettings(view)?.hideCodeBlocks===true}

// Attach controls to the real MarkdownText code elements without rewriting
// Markdown, replacing native copy buttons or evaluating any card HTML.
function installTavernCodeFolding(root) {
  const originals=new Map();
  function register(pre) {
    if(originals.has(pre)||!pre.querySelector('code'))return;
    const attrs=['tabindex','role','aria-label','aria-expanded'];
    originals.set(pre,attrs.map(name=>[name,pre.getAttribute(name)]));
    pre.tabIndex=0;pre.setAttribute('role','button');
    pre.setAttribute('aria-label','展开代码块');pre.setAttribute('aria-expanded','false');
    pre.classList.add('dsh-cocktail-code');
  }
  function restore(pre){
    const attrs=originals.get(pre);if(!attrs)return;
    pre.classList.remove('dsh-cocktail-code');
    for(const [name,value] of attrs){if(value===null)pre.removeAttribute(name);else pre.setAttribute(name,value)}
    originals.delete(pre);
  }
  function visit(node,callback){
    if(node.nodeType!==1)return;
    if(node.matches('pre'))callback(node);
    else for(const pre of node.querySelectorAll('pre'))callback(pre);
  }
  function toggle(event){
    const pre=event.target.closest?.('pre.dsh-cocktail-code');
    if(!pre||!root.contains(pre)||event.target.closest('button,a,input'))return;
    if(event.type==='keydown'&&(event.target!==pre||!['Enter',' '].includes(event.key)))return;
    event.preventDefault();
    const expand=pre.getAttribute('aria-expanded')!=='true';
    pre.setAttribute('aria-expanded',String(expand));pre.setAttribute('aria-label',expand?'收起代码块':'展开代码块');
  }
  visit(root,register);
  const observer=new MutationObserver(changes=>{
    for(const change of changes){
      for(const node of change.removedNodes)if(!root.contains(node))visit(node,restore);
      for(const node of change.addedNodes)visit(node,register);
      if(change.target.matches?.('pre'))register(change.target);
    }
  });
  observer.observe(root,{childList:true,subtree:true});
  root.addEventListener('click',toggle);root.addEventListener('keydown',toggle);
  return ()=>{
    observer.disconnect();root.removeEventListener('click',toggle);root.removeEventListener('keydown',toggle);
    for(const pre of originals.keys())restore(pre);
  };
}

// The imported chat optimizer adds code-block toggles and pages older messages
// through ST's addOneMessage contract. This view owns only the script frame.
function createCocktailChatView(root, getMessages, powerUser) {
  const doc=root.ownerDocument;
  let rendered=[], first=0;
  function addOneMessage(message, {forceId,insertBefore}) {
    if (!Number.isInteger(forceId) || root.querySelector('[mesid="'+forceId+'"]')) return;
    const row=doc.createElement('article'), body=doc.createElement('div');
    row.className='mes';row.setAttribute('mesid',String(forceId));
    body.className='mes_text';body.style.whiteSpace='pre-wrap';
    const text=String(message.mes??'');
    let offset=0;
    // Render literal fenced blocks as text; no chat HTML runs in this view.
    for (const match of text.matchAll(/^\x60{3}[^\n\x60]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gm)) {
      body.append(text.slice(offset,match.index));
      const pre=doc.createElement('pre'),code=doc.createElement('code');
      code.textContent=match[1];pre.append(code);body.append(pre);
      offset=match.index+match[0].length;
    }
    body.append(text.slice(offset));row.append(body);
    const before=Number.isInteger(insertBefore)?root.querySelector('[mesid="'+insertBefore+'"]'):null;
    root.insertBefore(row,before);
    first=Math.min(first,forceId);
  }
  function render(force=false) {
    const messages=getMessages();
    if (!force && messages.length===rendered.length && messages.every((m,i)=>m.mes===rendered[i])) return;
    rendered=messages.map(m=>m.mes);
    const size=Math.max(1,Number(powerUser.chat_truncation)||20);
    first=Math.max(0,messages.length-size);
    root.replaceChildren();
    if(first>0){
      const button=doc.createElement('button');button.id='show_more_messages';button.type='button';button.textContent='载入更早的消息';
      root.append(button);
    }
    for(let i=first;i<messages.length;i++)addOneMessage(messages[i],{forceId:i});
  }
  return {addOneMessage,render};
}
