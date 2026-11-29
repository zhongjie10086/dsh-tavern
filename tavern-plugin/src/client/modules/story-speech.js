function speechSegments(rows) {
    const segments = [];
    for (const {role,text} of rows) {
        for (const paragraph of text.split(/\n+/)) {
            let chunk = "";
            for (const char of paragraph.trim()) {
                if (chunk.length + char.length > 220) { segments.push({role,text:chunk}); chunk=""; }
                chunk += char;
                if (chunk.length >= 60 && /[。！？；.!?]/.test(char)) { segments.push({role,text:chunk}); chunk=""; }
            }
            if (chunk.trim()) segments.push({role,text:chunk});
        }
    }
    return segments;
}

async function fetchLocalVoiceAudio(endpoint, voice, text, signal) {
    const url = new URL(endpoint);
    if (!["http:","https:"].includes(url.protocol) || !["localhost","127.0.0.1","[::1]"].includes(url.hostname) || url.username || url.password)
        throw Error("请填写本机回环地址的语音服务");
    const result = await fetch(url.href,{method:"POST",credentials:"omit",redirect:"error",signal,
        headers:{"Content-Type":"application/json"},body:JSON.stringify({model:"tts-1",input:text,voice,response_format:"wav"})});
    if (!result.ok) throw Error("本机语音服务返回 "+result.status);
    return result.blob();
}

function StorySpeechPlayer({sessionId}) {
    const h=React.createElement;
    const [voices,setVoices]=React.useState([]), [opened,setOpened]=React.useState(false);
    const [config,save]=useReadingPreference("dsh-tavern:speech",{provider:"system",endpoint:"",assistant:"",user:"",endpointAssistant:"",endpointUser:"",rate:1});
    const [position,setPosition]=React.useState(0), [total,setTotal]=React.useState(0);
    const [status,setStatus]=React.useState("idle"), [error,setError]=React.useState("");
    const playback=React.useRef({id:0,parts:[],audio:null,url:null,controller:null,paused:false,index:0}).current;
    const rateRef=React.useRef(config.rate); rateRef.current=config.rate;
    function release() {
        playback.id++;
        playback.controller?.abort(); playback.controller=null;
        if (playback.audio) {
            playback.audio.onended=null; playback.audio.onerror=null; playback.audio.pause(); playback.audio=null;
        }
        if (playback.url) URL.revokeObjectURL(playback.url);
        playback.url=null;
    }
    React.useEffect(()=>()=>release(),[sessionId]);
    React.useEffect(()=>{
        if (!opened || config.provider!=="system") return;
        let active=true;
        rpc("listLocalSpeechVoices",{},sessionId).then(result=>{
            if(active){setVoices(result.voices); if(!result.voices.length)setError("未找到已安装的中文声音；可选择本机语音服务。");}
        }).catch(cause=>{if(active)setError(cause.message);});
        return ()=>{active=false;};
    },[opened,config.provider,sessionId]);
    function stop() { release(); playback.paused=false; setStatus("idle"); }
    function configure(patch) { stop(); setError(""); save({...config,...patch}); }
    async function playSegment(index) {
        release(); playback.paused=false;
        if (index>=playback.parts.length) { setStatus("done"); return; }
        const id=playback.id, part=playback.parts[index];
        playback.index=index; setPosition(index); setStatus("loading"); setError("");
        const controller=new AbortController(); playback.controller=controller;
        try {
            let blob;
            if (config.provider==="endpoint") {
                const voice=part.role==="user"?config.endpointUser:config.endpointAssistant;
                if (!voice?.trim()) throw Error("请填写本机服务的声音名称");
                blob=await fetchLocalVoiceAudio(config.endpoint,voice,part.text,controller.signal);
            } else {
                const voice=config[part.role]||voices[part.role==="user" && voices.length>1?1:0]?.id;
                if (!voice) throw Error("请选择已安装的中文声音");
                const file=await rpc("synthesizeLocalSpeech",{voice,text:part.text},sessionId,{signal:controller.signal});
                blob=new Blob([Uint8Array.from(atob(file.audio),char=>char.charCodeAt(0))],{type:file.mime});
            }
            if (id!==playback.id) return;
            playback.url=URL.createObjectURL(blob);
            const audio=new Audio(playback.url); playback.audio=audio; audio.playbackRate=Number(rateRef.current)||1;
            audio.onended=()=>{if(id===playback.id)void playSegment(index+1);};
            audio.onerror=()=>{if(id===playback.id){stop();setError("无法播放本地音频");}};
            if (!playback.paused) {
                await audio.play();
                if(id===playback.id && !playback.paused)setStatus("playing");
            }
        } catch (cause) { if(id===playback.id && !(playback.paused && cause.name==='AbortError')){stop();setError(cause.message);} }
    }
    async function start() {
        stop(); playback.parts=[]; setTotal(0); setPosition(0); const id=playback.id; setStatus("loading"); setError("");
        try {
            const result=await rpc("getSpeechRows",{},sessionId);
            if (id!==playback.id) return;
            playback.parts=speechSegments(result.rows); setTotal(playback.parts.length);
            if(!playback.parts.length)throw Error("本局还没有可朗读的正文");
            await playSegment(0);
        } catch (cause) { if(id===playback.id){stop();setError(cause.message);} }
    }
    async function pauseResume() {
        const id=playback.id;
        if (!playback.paused) { playback.paused=true; playback.audio?.pause(); setStatus("paused"); return; }
        playback.paused=false;
        if(!playback.audio){setStatus("loading");return;}
        try {await playback.audio.play(); if(id===playback.id&&!playback.paused)setStatus("playing");}
        catch(cause){if(id===playback.id){stop();setError(cause.message);}}
    }
    const button=(label,action,disabled=false)=>h("button",{type:"button",className:"dsh-tavern-btn",disabled,onClick:action},label);
    const active=["loading","playing","paused"].includes(status);
    return h("details",{className:"dsh-tavern-status-section dsh-tavern-story-speech",onToggle:e=>setOpened(e.currentTarget.open)},
        h("summary",null,"连续朗读正文"),opened && h(React.Fragment,null,
            h("label",null,"语音来源 ",h("select",{value:config.provider,onChange:e=>configure({provider:e.target.value})},
                h("option",{value:"system"},"Windows 本地中文语音"),h("option",{value:"endpoint"},"自选本机语音服务"))),
            config.provider==="endpoint" && h("label",null,"本机语音地址 ",h("input",{value:config.endpoint,placeholder:"http://127.0.0.1:端口/v1/audio/speech",onChange:e=>configure({endpoint:e.target.value})})),
            ...["assistant","user"].map((role,i)=>{const label=i?"玩家声音":"旁白声音",field=i?"endpointUser":"endpointAssistant";
                return h("label",{key:role},label+" ",config.provider==="endpoint"
                    ?h("input",{value:config[field],onChange:e=>configure({[field]:e.target.value})})
                    :h("select",{value:config[role]||voices[i%Math.max(voices.length,1)]?.id||"",onChange:e=>configure({[role]:e.target.value})},voices.map(v=>h("option",{key:v.id,value:v.id},v.name))));
            }),
            h("label",null,"语速 ",h("select",{value:config.rate,onChange:e=>{
                const rate=Number(e.target.value); save({...config,rate}); if(playback.audio)playback.audio.playbackRate=rate;
            }},[0.75,1,1.25,1.5,2].map(r=>h("option",{key:r,value:r},r+"×")))),
            h("div",null,button("从头朗读",start,active),button(status==="paused"?"继续":"暂停",pauseResume,!active||!playback.parts.length),
                button("停止",stop,!active),button("上一段",()=>playSegment(position-1),!total||position<1),button("下一段",()=>playSegment(position+1),position+1>=total)),
            total>0 && h("p",{role:"status"},({playing:"正在朗读",paused:"已暂停",done:"已读完",loading:"正在合成",idle:"已停止"}[status])+" · 第 "+(position+1)+" / "+total+" 段"),
            active && total>0 && h("p",{className:"dsh-tavern-speech-passage"},playback.parts[position]?.text),
            error && h("p",{role:"alert"},error)));
}
