function useReadingPreference(key, initial) {
    function read() {
        try { return JSON.parse(localStorage.getItem(key)) ?? initial; }
        catch { return initial; }
    }
    const [value, setValue] = React.useState(read);
    function save(next) {
        try { localStorage.setItem(key, JSON.stringify(next)); setValue(next); }
        catch (error) { tavernErrorHub.report("保存本机偏好", error); }
    }
    return [value, save];
}

function CandidateGuidanceShortcuts({guidance, setGuidance}) {
    const h = React.createElement;
    const defaults = ["侧重角色行动", "直接开新场景", "侧重心理描写"];
    const [items, save] = useReadingPreference("dsh-tavern:candidate-shortcuts", defaults);
    const [selected, select] = React.useState("");
    const draft = guidance.trim();
    function commit(next) { save([...new Set(next)]); select(""); }
    return h("div", {className:"dsh-tavern-resource-actions"},
        h("select", {"aria-label":"候选指导快捷项",value:selected,onChange:event=>{
            select(event.target.value); if (event.target.value) setGuidance(event.target.value);
        }}, h("option",{value:""},"选择快捷指导"),items.map(item=>h("option",{key:item,value:item},item))),
        h("button",{type:"button",disabled:!draft || items.includes(draft),onClick:()=>commit([...items,draft])},"保存为新快捷项"),
        h("button",{type:"button",disabled:!selected || !draft || selected===draft,onClick:()=>commit(items.map(item=>item===selected?draft:item))},"更新选中项"),
        h("button",{type:"button",disabled:!selected,onClick:()=>commit(items.filter(item=>item!==selected))},"删除快捷项"),
        h("button",{type:"button",onClick:()=>commit(defaults)},"恢复默认快捷项"));
}

function PlayNovelImport({cardPath,sessionId,running}) {
    const h = React.createElement, input = React.useRef(null);
    const [busy, setBusy] = React.useState(false), [notice,setNotice] = React.useState("");
    const confirm = useTavernConfirm(sessionId);
    async function importFile(file) {
        if (!file || !await confirm("导入《"+file.name+"》并绑定当前人物卡？已有绑定会被替换，使用这张卡的剧本对话也会受到影响。")) return;
        setBusy(true); setNotice("");
        try {
            const payload = await parseTextResourceFile(file);
            const result = await rpc("importScript", {cardPath,payload}, sessionId);
            notifyTavernDataChanged(["scripts","cards","sessions"], "play-import");
            liveTavernView.invalidate(sessionId);
            setNotice("已绑定《"+result.script.title+"》。新开的游玩对话将进入剧本模式。");
        } catch (error) { setNotice(error.message); }
        finally { setBusy(false); }
    }
    return h("section",{className:"dsh-tavern-status-section"},
        h("button",{type:"button",className:"dsh-tavern-btn",disabled:busy||running||!cardPath,onClick:()=>input.current.click()},"导入小说并绑定人物卡"),
        h("input",{type:"file",ref:input,hidden:true,accept:".txt,.md,.epub",onChange:event=>{
            const file=event.target.files[0]; event.target.value=""; void importFile(file);
        }}), notice && h("p",{role:"status"},notice));
}

function ReplySwipeControl({sessionId,row}) {
    const [busy,setBusy]=React.useState(false), h=React.createElement;
    if (!row || row.count < 2) return null;
    async function change(index) {
        setBusy(true);
        try {
            await rpc("selectReplySwipe",{floor:row.floor,index,revision:row.revision},sessionId);
        } catch (error) { tavernErrorHub.report("切换回复",error); }
        finally {liveTavernView.invalidate(sessionId); setBusy(false);}
    }
    return h("label",{className:"dsh-tavern-question-sub"},"其他回复 ",
        h("select",{"aria-label":"切换回复版本",value:row.current,disabled:busy,onChange:e=>change(Number(e.target.value))},
            Array.from({length:row.count},(_,i)=>h("option",{key:i,value:i},"回复 "+(i+1)+" / "+row.count))));
}
