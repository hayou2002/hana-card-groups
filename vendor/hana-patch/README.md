# hana-patch

Hana 扩展共用的「智能补丁」组件。只做一件事：把扩展自己的脚本挂到 Hana 渲染层，
**不改宿主任何打包代码**。

## 为什么不改写宿主 JS

旧做法是在 `CardShell-*.js` / `PlanModeButton-*.js` 里换变量名、插 React 节点。
Hana 每次升级都会重排 chunk、重命名压缩变量、改 DOM 结构，补丁随即变成悬空引用，
表现就是整页白屏。现在只往聊天页 `</body>` 前插一行 `<script>`，
界面改造由脚本自己在 DOM 上完成，宿主代码一行都不动。

## 不写死路径

补丁不假设渲染器目录名、入口文件名、Hana 安装位置：

- 渲染器目录：扫描 `<HANA_HOME>/artifacts/renderer/*`，按修改时间取最新；
- 聊天页：不认文件名，认页面里的**锚点**——有 `</body>`，且有
  `type="module"` 的 `./assets/<入口>-<hash>.js`；
- 入口前缀可配置，默认 `main`（主窗口）。`mobile` / `pad` 是移动端壳，没有消息操作行；
- `HANA_HOME` 支持 `--home`、`HANA_HOME` 环境变量、`~/.hanako` 依次回退。

## 用法

```bash
node tools/hana-patch/inject-script.mjs \
  --app <app-dir> \
  --source patch/reader-lite.js \
  --script-name voice-reader-icon.js \
  --marker data-hana-voice-reader-icon \
  --version 44 \
  --state <state.json>
```

`--remove` 移除注入与脚本文件。结束时向 stdout 打印一行 `PATCH_RESULT {...}`。

## 幂等与安全

- 已注入：只把 `?v=` 推到新版本，避免浏览器继续用缓存里的旧脚本；
- 写前先算 diff，没有变化就不落盘；
- 写完立刻读回校验标记，校验失败直接报错退出，不留半套补丁；
- 移除时扫全部 HTML，避免旧版本注入在别的页面里留下残行。

## 作为库使用

```js
import { findChatRenderers, injectScriptTag, removeScriptTag } from "./index.mjs";

const renderers = findChatRenderers(hanaHome);
for (const renderer of renderers) {
  const next = injectScriptTag(html, { scriptName, marker, version });
}
```
