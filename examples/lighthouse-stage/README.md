# 灯塔值班

在人物卡库选择「导入素材包」，打开《灯塔值班.dshcard》。进入「卡片素材」，选择「雾港信号台」旁的「运行舞台」。已在导入或资源权限中信任这张卡时会直接启动。未授信时可取消、选择「仅此次运行」，或勾选「永久信任这张人物卡」并确认。此项持久授权覆盖整张卡及同来源更新，可在资源授信面板撤销。点亮信号灯后，灯塔会鸣铃。选择「记入交班簿」即可记录本次回音。游玩时也能从「酒馆状态」进入卡片素材。

第一个包是 1.0 版。使用「更新素材包」载入《灯塔值班-1.1.dshcard》后，栈桥、灯号、配图、铃声和剧本都会改变。「撤销上次素材包变更」可恢复 1.0 版。停止舞台或关闭窗口后再次运行，会从值班台开始。

这两份包里的舞台脚本、故事、几何灯塔插画和合成铃声均按 CC0-1.0 提供，可以修改、复制和再分发。作者为 DSH Tavern 示例作者。

## 制作同类舞台

两个示例都是 ZIP 格式的 DSHCARD。打开 `dsh.json` 可查看完整声明。`stage.format` 为 `dsh.stage/1`，`title` 与 `version` 会出现在运行确认框，`author` 和 `license` 会显示在素材详情。脚本固定为 UTF-8 的 `assets/x_dsh_stage/scene.js`。

`stage.media` 将脚本中的简短名称映射到本卡已启用的素材。每个引用包含 `packId`、`kind` 和 `assetId`。有变体时选用默认变体。每个舞台支持最多 16 个名称和总计 8 MiB 的去重媒体。

脚本是一个 JavaScript 函数 `scene(state, action)`。首次运行时两个参数都是空字符串，点击按钮后分别传入上一个场景的状态和按钮标识。可用 `if`、`else`、`===`、`!==`、`&&` 和 `||` 比较两个参数与字符串。每条路径都要返回场景对象，脚本上限为 32 KiB。

```js
function scene(state, action) {
    if (state === "watch" && action === "signal") {
        return {
            state: "lit", caption: "船上传来回音。", image: "coast", sound: "bell",
            actions: [{ id: "reset", label: "返回值班台" }]
        };
    }
    return {
        state: "watch", caption: "雾中有船等待信号。", image: "coast",
        actions: [{ id: "signal", label: "点亮信号灯" }]
    };
}
```

`state`、按钮 `id` 和媒体名称使用小写字母、数字、下划线和连字符，以字母或数字开头，最多 64 字符。`actions` 允许空数组或最多八个按钮。`image` 和 `sound` 可省略。脚本只在本次舞台的隔离页面内执行，当前场景和声音随页面关闭而结束。
