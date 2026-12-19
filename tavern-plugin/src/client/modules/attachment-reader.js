// The reader only asks for the selected page. Closing never changes chat history.
function TavernAttachmentReader({ sessionId, opener }) {
    const h = React.createElement;
    const [open, show] = React.useState(false);
    const [files, list] = React.useState(null);
    const [id, select] = React.useState("");
    const [query, type] = React.useState("");
    const [pages, setPages] = React.useState([]);
    const [busy, waiting] = React.useState(false);
    const [error, fail] = React.useState("");
    const request = React.useRef();
    React.useEffect(() => () => request.current?.abort(), []);
    const row = pages.at(-1);
    function cancel() {
        request.current?.abort();
        waiting(false);
    }
    async function load(action, offset = 0, previous = [], keyword = query.trim()) {
        cancel();
        const control = request.current = new AbortController();
        waiting(true);
        fail("");
        try {
            const response = await rpc("readPlayAttachment", {
                action, attachmentId: action === "list" ? undefined : id, offset, query: keyword, limit: 4096
            }, sessionId, { signal: control.signal });
            if (control.signal.aborted) return;
            const data = response.attachment;
            if (action === "list") {
                list(data.files);
                select(data.files[0]?.attachmentId || "");
            } else setPages([...previous,{ action, offset, keyword }].map((entry,index) =>
                index === previous.length ? { ...entry, data } : { action:entry.action, offset:entry.offset, keyword:entry.keyword }));
        } catch (cause) {
            if (!control.signal.aborted) fail(cause.message);
        } finally {
            if (!control.signal.aborted) waiting(false);
        }
    }
    const button = (label, onClick, disabled = false) => h("button", { type:"button",disabled,onClick },label);
    function close() {
        cancel();
        show(false);
        list(null);
        setPages([]);
        type("");
    }
    function previousPage() {
        const step = pages.at(-2);
        load(step.action,step.offset,pages.slice(0,-2),step.keyword);
    }
    return h(React.Fragment, null,
        h("button", { type:"button", role:"menuitem", onClick: () => { show(true); load("list"); } }, "查找本局附件"),
        open && ReactDom.createPortal(h(TavernPickerDialog, { label:"本局附件",onClose:close,opener:opener?.current?.firstElementChild },
            h("section", { className:"dsh-tavern-attachment-reader" },
                h("header",null,h("strong",null,"本局附件"),button("关闭",close)),
                error && h("div",{role:"alert"},error, !files && button("重试",()=>load("list"),busy)),
                busy && h("div",{role:"status"},"正在读取附件…"),
                files?.length === 0 && h("p",null,"本局还没有可读取的文件。发送文本附件后，可在这里查找原文。"),
                !!files?.length && h("form",{onSubmit:event=>{
                    event.preventDefault();
                    if (!busy) load(query.trim() ? "search" : "read");
                }},
                    h("select",{"aria-label":"本局文件",value:id,onChange:event=>{
                        cancel(); select(event.target.value);setPages([]);fail("");
                    }},files.map((file,i)=>h("option",{key:file.attachmentId,value:file.attachmentId},
                        (i+1)+" · "+file.name+(Number.isFinite(file.bytes) ? "（"+file.bytes+" 字节）" : "")))),
                    h("input",{type:"search","aria-label":"查找附件关键词",placeholder:"输入关键词或直接阅读",value:query,onChange:event=>type(event.target.value)}),
                    h("button",{type:"submit",disabled:busy},query.trim()?"查找":"阅读")),
                row && h("div",{className:"dsh-tavern-attachment-page",key:row.action+row.offset},
                    row.action === "read" ? h("pre",null,row.data.content || "文件内容为空") :
                    row.data.matches.length ? row.data.matches.map(hit=>h("article",{key:hit.offset},
                        button("第 "+hit.line+" 行 · 读原文",()=>load("read",Math.max(0,hit.offset-100),pages),busy),
                        h("p",null,hit.snippet))) : h("p",null,"没有找到“"+row.keyword+"”。")),
                row && h("footer",null,
                    button("上一页",previousPage,busy||pages.length<2),
                    h("span",null,"共 "+row.data.totalChars+" 字符"),
                    button("下一页",()=>load(row.action,row.data.nextOffset,pages,row.keyword),busy||row.data.nextOffset==null))
            )), document.body));
}
