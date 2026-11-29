# SillyTavern 提示词后处理

`st-prompt-post-processing.js` 的 `PROMPT_PROCESSING_TYPE`、`postProcessPrompt`、`mergeMessages` 来自本机 SillyTavern `src/prompt-converters.js`，对应原项目 https://github.com/SillyTavern/SillyTavern 。

许可证：GNU Affero General Public License v3；完整文本保留在 `sillytavern-macros/LICENSE`。本文件仅提取以上函数，将运行时占位符配置固定为原默认值，供用户在 Izumi 附加参数中选择后处理模式。

扩展设置面板按需使用 Handlebars 4.7.9（Yehuda Katz，MIT）和 DOMPurify 3.4.2（Cure53，Apache-2.0 或 MPL-2.0）。本目录的 runtime-assets/handlebars/LICENSE 和 runtime-assets/dompurify/LICENSE 保留各项目的完整许可。
