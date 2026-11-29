function CardArchiveButton(props) {
    const h = React.createElement;
    const askConfirm = useTavernConfirm("card-archive:" + (props.cardPath || ""));
    const input = React.useRef(null);
    const locked = React.useRef(false);
    const [open, setOpen] = React.useState(false);
    const [busy, setBusy] = React.useState(false);
    const [materials, setMaterials] = React.useState(null);
    const [preview, setPreview] = React.useState(null);
    const [error, setError] = React.useState("");
    const cardPath = props.cardPath;

    async function perform(action) {
        if (locked.current) return;
        locked.current = true;
        setBusy(true);
        setError("");
        try { await action(); }
        catch (cause) { setError(String(cause?.message || cause)); }
        finally { locked.current = false; setBusy(false); }
    }

    function refresh() {
        setPreview(null);
        setMaterials(null);
        return rpc("getCardArchiveMaterials", { cardPath }).then(setMaterials);
    }

    async function importFile(file) {
        if (!file) return;
        await perform(async () => {
            if (file.size > (32 * 1024 * 1024 - 4096) * 3 / 4) throw Error("素材包超过上传上限（约 24 MiB）");
            const inspected = await rpc("inspectCardArchive", {
                name: file.name, fileB64: bytesToBase64(new Uint8Array(await file.arrayBuffer())), cardPath
            });
            const action = cardPath ? "更新「" + props.cardName + "」" : "导入「" + inspected.name + "」";
            let message = action + "？\n文件：" + file.name + "\n素材：" + inspected.assets.length + " 项";
            for (const notice of inspected.notices || []) message += "\n" + notice;
            if (inspected.preserveTrust) message += "\n沿用此卡的现有权限，可在资源权限中调整。";
            const choice = await askConfirm(message, { resourceImport: !inspected.preserveTrust });
            if (!choice) return;
            setPreview(null);
            const result = await rpc("applyCardArchive", { inspectionId: inspected.inspectionId, trustResource: choice.trustResource === true });
            if (cardPath) await refresh();
            await props.onChanged(result);
        });
    }

    async function undo() {
        const accepted = await askConfirm("撤销「" + props.cardName + "」的上次素材包变更？更新过的卡将恢复到上个版本。首次导入且没有游玩记录的卡将从卡库移除。");
        if (!accepted) return;
        setPreview(null);
        const result = await rpc("undoCardArchive", { cardPath, revision: materials.revision });
        if (!result.removed) await refresh();
        else setOpen(false);
        await props.onChanged(result);
    }

    async function downloadArchive() {
        const file = await rpc("downloadCardArchive", {cardPath, revision:materials.revision});
        const bytes = Uint8Array.from(atob(file.data), character => character.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], {type:"application/zip"}));
        const link = document.createElement("a");
        link.href = url; link.download = file.name;
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function showAsset(asset) {
        if (asset.type === "stage") {
            const request = { cardPath, id: asset.id, revision: materials.revision };
            try {
                if (!materials.stageTrusted) {
                    const choice = await askConfirm("运行「" + asset.name + "」" + asset.version +
                        "？脚本可响应你在舞台内的选择，展示本包图片和音频。", { stageRun: true });
                    if (!choice) return;
                    if (choice.trustResource) {
                        const grant = await rpc("trustCardArchiveStage", request);
                        setMaterials(current => ({...current,...grant}));
                        request.revision = grant.revision;
                    } else request.runStageOnce = true;
                }
                const file = await rpc("readCardArchiveMaterial", request);
                setPreview({ id: asset.id, html: buildCardArchiveStage(file) });
            } catch (cause) {
                // Another surface may have revoked trust or replaced the pack.
                // Show the new state before the next click without replaying consent.
                await refresh();
                throw cause;
            }
            return;
        }
        setPreview(null);
        const file = await rpc("readCardArchiveMaterial", { cardPath, id: asset.id, revision: materials.revision });
        if (asset.type === "text") {
            setPreview({ id: asset.id, text: file.text });
            return;
        }
        setPreview({ id: asset.id, src: "data:" + file.mime + ";base64," + file.data });
    }

    function button(label, onClick, disabled = false) {
        return h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || disabled, onClick }, label);
    }

    return h(React.Fragment, null,
        button(cardPath ? "卡片素材" : "导入素材包", () => {
            if (cardPath) { setOpen(true); perform(refresh); }
            else input.current.click();
        }, props.disabled),
        !props.readOnly && h("input", { type: "file", ref: input, accept: ".charx,.dshcard", hidden: true, onChange: event => {
            const file = event.target.files[0];
            event.target.value = "";
            importFile(file);
        } }),
        !open && error ? h("span", { className: "dsh-card-error", role: "alert" }, error) : null,
        open ? h(TavernPickerDialog, { label: "卡片素材", busy, onClose: () => { setOpen(false); setPreview(null); } },
            h("div", { className: "dsh-tavern-mobile-import-panel" },
                h("h3", null, props.cardName + " · 卡片素材"),
                materials ? h("div", { className: "dsh-tavern-mobile-import-list" },
                    (materials.notices || []).map((notice, i) => h("p", { key: i }, notice)),
                    materials.assets.length ? materials.assets.map(asset => h("div", { key: asset.id },
                        h("span", null, asset.name + (asset.type === "stage" ? " · 互动舞台 " + asset.version : asset.type === "text" ? (asset.role === "script" ? " · 剧本 " : " · 文风参考 ") : asset.type === "audio" ? " · 音频 " : " · 图片 ")),
                        asset.type === "stage" && preview?.id === asset.id
                            ? button("停止舞台", () => setPreview(null))
                            : button(asset.type === "stage" ? "运行舞台" : "查看", () => perform(() => showAsset(asset))),
                        asset.attribution ? h("small", { className: "dsh-tavern-question-sub", style: { display: "block" } }, asset.attribution) : null,
                        preview?.id === asset.id ? asset.type === "stage"
                            ? renderTavernIsolatedFrame({title:asset.name + " · 互动舞台", srcDoc:preview.html,
                                style:{display:"block",width:"100%",height:"min(360px, 50vh)",border:0}})
                            : asset.type === "text"
                            ? h("pre", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "40vh", overflow: "auto" } }, preview.text)
                            : asset.type === "audio"
                            ? h("audio", { controls: true, src: preview.src, "aria-label": asset.name, style: { maxWidth: "100%" } })
                            : h("img", { alt: asset.name, src: preview.src, style: { display: "block", maxWidth: "100%", maxHeight: "40vh", objectFit: "contain" } }) : null
                    )) : h("p", null, "此卡暂无可查看的素材。")) : busy ? h("p", { role: "status" }, "正在读取素材…") : null,
                error ? h("p", { className: "dsh-card-error", role: "alert" }, error) : null,
                h("div", { className: "dsh-tavern-library-head-actions" },
                    button("导出当前卡包", () => perform(downloadArchive), !materials || props.disabled),
                    !props.readOnly && button("更新素材包", () => input.current.click(), props.disabled || !materials),
                    !props.readOnly && materials?.canUndo ? button("撤销上次素材包变更", () => perform(undo), props.disabled) : null,
                    !materials && !busy ? button("重新读取", () => perform(refresh)) : null,
                    button("关闭", () => { setOpen(false); setPreview(null); }))
            )) : null
    );
}
