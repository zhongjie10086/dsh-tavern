function renderTavernIsolatedFrame(props) {
    return React.createElement("iframe", { ...props, sandbox: "allow-scripts", referrerPolicy: "no-referrer" });
}

// Runs in the isolated document. All scene text goes to textContent and every
// media URL comes from the card's revision-checked media table.
function playCardArchiveStage(bindings, media) {
    const caption = document.querySelector("p"), actions = document.querySelector("nav");
    const image = document.querySelector("img"), audio = document.querySelector("audio");
    let state = "";
    function advance(action) {
        try {
            const next = scene(state, action);
            state = next.state;
            caption.textContent = next.caption;
            const picture = media[bindings[next.image]];
            image.hidden = !picture;
            if (picture) { image.alt = picture.name; image.src = picture.src; }
            else image.removeAttribute("src");
            audio.pause();
            const clip = media[bindings[next.sound]];
            audio.hidden = !clip;
            if (clip) {
                audio.setAttribute("aria-label", clip.name);
                audio.src = clip.src;
                if (action) audio.play().catch(() => {}); // Native controls remain available.
            } else { audio.removeAttribute("src"); audio.load(); }
            actions.replaceChildren(...next.actions.map(choice => {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = choice.label;
                button.onclick = () => advance(choice.id);
                return button;
            }));
            if (action) (actions.firstElementChild || caption).focus();
        } catch (error) {
            audio.pause();
            actions.replaceChildren();
            caption.setAttribute("role", "alert");
            caption.textContent = "舞台运行失败：" + error.message;
        }
    }
    advance("");
}

function buildCardArchiveStage(file) {
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
    const policy = "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce +
        "'; img-src data:; media-src data:; base-uri 'none'; form-action 'none'";
    const payload = JSON.stringify([file.bindings, file.media]).replace(/</g, "\\u003c");
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<meta http-equiv="Content-Security-Policy" content="' + policy + '"><style nonce="' + nonce + '">' +
        ':root{color-scheme:light dark;font:16px/1.6 system-ui,sans-serif}body{margin:0;padding:12px}img{display:block;max-width:100%;max-height:180px;object-fit:contain}p{white-space:pre-wrap;overflow-wrap:anywhere;margin:.6em 0}nav{display:flex;flex-wrap:wrap;gap:.6em}button{font:inherit;min-height:36px;padding:0 .85em;cursor:pointer}audio{max-width:100%;height:32px}[hidden]{display:none}' +
        '</style></head><body><img hidden alt=""><p aria-live="polite" tabindex="-1">正在打开舞台…</p><nav aria-label="舞台选择"></nav><audio controls hidden></audio>' +
        '<script nonce="' + nonce + '" src="data:text/javascript;base64,' + file.script + '"></script>' +
        '<script nonce="' + nonce + '">(' + playCardArchiveStage.toString() + ')(...' + payload + ');<\/script></body></html>';
}
