// Parser-time asset failures must not let MVU evaluate with missing globals.
// Only bundled dependencies are retried; card modules are never replayed.
async function ensureTavernMvuDependencies() {
    for (const [name, file] of [["Vue","vue/vue.runtime.global.prod.js"],["VueRouter","vue-router/vue-router.global.prod.js"]]) {
        for(let attempt=0;!window[name] && attempt<2;attempt++) {
            try { await new Promise((resolve,reject) => {
                const script=document.createElement("script");let settled=false;
                const timer=setTimeout(()=>finish(new Error("内置依赖加载超时："+name)),8000);
                function finish(error){if(settled)return;settled=true;clearTimeout(timer);script.onload=script.onerror=null;script.remove();error?reject(error):resolve();}
                script.src="/api/dsh-tavern/vendor/runtime-assets/"+file;script.async=false;
                script.onload=()=>finish(window[name]?null:new Error("内置依赖未初始化："+name));
                script.onerror=()=>finish(new Error("内置依赖加载失败："+name));
                document.head.appendChild(script);
            }); } catch(error) {if(attempt===1)throw error;}
        }
    }
}
