function TavernMessageVisibility({ sessionId, opener }) {
    const h = React.createElement;
    const [open, show] = React.useState(false);
    const [page, display] = React.useState(null);
    const [bounds, navigate] = React.useState([]);
    const [busy, wait] = React.useState(false);
    const [error, fail] = React.useState("");
    const [notice, announce] = React.useState("");
    const active = React.useRef(false);
    async function load(next, row) {
        if (active.current) return;
        active.current = true;
        wait(true);
        fail("");
        announce("");
        try {
            const result = await rpc(row ? "setMessageHidden" : "listMessageVisibility", {
                chatId: page?.chatId,
                before: next.at(-1),
                ...(row ? { index: row.index, role: row.role, hidden: !row.hidden, revision: page.revision } : {})
            }, sessionId);
            display(result.visibility);
            navigate(next);
            if (row) {
                announce("第 #" + row.index + " 层已" + (row.hidden ? "恢复发送" : "隐藏"));
                liveTavernView.invalidate(sessionId);
                tavernCoordination.invalidate(sessionId);
            }
        } catch (cause) {
            fail(cause.message || "操作未确认，请刷新核对楼层状态。");
        } finally {
            active.current = false;
            wait(false);
        }
    }
    function close() {
        if (active.current) return;
        show(false);
        display(null);
        navigate([]);
    }
    const button = (label, action, disabled) => h("button", { type: "button", disabled: busy || disabled, onClick: action }, label);
    return h(React.Fragment, null,
        h("button", { type: "button", role: "menuitem", onClick: () => { show(true); load([]); } }, "隐藏或恢复楼层"),
        open && ReactDom.createPortal(h(TavernPickerDialog, {
            label: "楼层上下文", onClose: close, busy, opener: opener.current?.firstElementChild
        }, h("section", { className: "dsh-tavern-attachment-reader" },
            h("header", null, h("strong", null, "楼层上下文"), button("关闭", close)),
            h("div", null, "隐藏后，模型不再收到该层对话。原文仍可查看，已结算的变量与记忆保留，授权脚本仍可读取。"),
            error && h("div", { role: "alert" }, error),
            h("div", { role: "status" }, busy ? "正在更新…" : notice),
            page && !page.rows.length && h("div", null, "本局暂无可操作的楼层。"),
            page && h("div", { className: "dsh-tavern-visibility-list", key: bounds.length },
                page.rows.map(row => {
                    const title = "#" + row.index + " · " + (row.role === "user" ? "玩家" : "正文");
                    const action = row.hidden ? "恢复发送" : "隐藏";
                    return h("article", { key: row.index, "data-hidden": row.hidden },
                        h("div", null, h("b", null, title, row.hidden ? " · 已隐藏" : ""),
                            h("p", null, row.preview || "（无文字内容）")),
                        h("button", { type: "button", "aria-label": action + " " + title,
                            disabled: !!error, "aria-disabled": busy, onClick: () => load(bounds, row) }, action));
                })),
            h("footer", null,
                button("较新楼层", () => load(bounds.slice(0, -1)), !bounds.length),
                button("刷新", () => load([])),
                button("较早楼层", () => load([...bounds, page.next]), page?.next == null))
        )), document.body));
}
