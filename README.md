# 卡片收纳 · hana-card-groups

![卡片收纳：把散落的同类卡片收成一组](assets/readme/hero.svg?v=0.0.4)

给 HanaAgent 原生卡片中心加一层整理能力：同类卡片右键多选后收进一个组，左栏只留一个组标签，卡片内容本身不动。分组关系长期保存，刷新、重启和覆盖升级都不会再被打散。

## 先看效果

![多选合并后的卡片中心](assets/readme/screenshots/card-center-overview.png)

截图来自仓库内的预览页，使用演示卡片，不是用户数据。

## 能做什么

- **右键多选**：保留 Hana 原生右键菜单，在末尾追加「多选」，继续单击卡片增减选中项。
- **合并成组**：顶部工具栏提供「合并」「移动」「解散」；跨应用合并后，左栏收敛成一个组标签。
- **组内浏览**：组卡只露最前 3 张，其余卡片点进组内查看；页头复用 Hana 原生的返回按钮、应用图标、标题和数量结构。
- **自定义外观**：卡片组可改名、换封面、换图标；默认使用网格中第一张卡面作为封面，与内置应用栈顺序一致。
- **分类折叠**：左侧分类行可收起或展开，收起后只保留分类名称与数量。
- **管理卡片**：安装状态、分组列表和操作说明都在「卡片收纳」管理卡里。

## 分组会长期保存

- 分组关系同时写入 `localStorage` 和 `<HANA_HOME>/app-data/hana-card-groups/groups.json`，后者是权威副本。
- 写入带版本号：只有基于最新版本才允许覆盖；冲突时服务端返回 `409`，客户端合并后重试。
- 每次写入前把上一版备份到 `groups.json.bak`，空列表不会覆盖非空分组。
- 卡片渲染稳定后才裁剪组员：刷新时卡片逐张挂载，未上屏的卡不会被误判成已删除。

以上行为从 `0.0.4` 起生效。更早的版本会在渲染中途按部分卡片裁剪组员，刷新或升级时可能把整组写没；升到 `0.0.4` 后重新分组一次，之后不再丢失。

## 安装

这是 Hana v2 App，需要 Hana `1.5.118-beta` 或更高版本；已在 `1.6.22-beta` 验证。

1. 把仓库放到 `<HANA_HOME>/apps/hana-card-groups`，或用 Hana 的 App 导入功能安装打包后的目录。
2. 完全退出并重新打开 Hana，让 App 与卡片出现。
3. 打开「卡片收纳」管理卡，点「安装增强」。
4. **再次完全退出并重开 Hana**。注入脚本在渲染层启动时加载，只重开卡片中心不会读取新版本。

之后打开卡片中心即可使用。管理入口只在卡片中心的「卡片收纳」卡片里，不再往 Hana 全局设置页添加入口。Hana 升级渲染层后，注入可能随旧版本一起被替换；回到管理卡点一次「修复 / 更新」即可。

## 工作方式

这是一个宿主界面增强型扩展，不是卡片数据的另一份数据库。

```
Hana 卡片中心
  ├─ 原生右键菜单
  ├─ 注入脚本在 DOM 上追加多选与分组 UI
  └─ 分组关系写入 localStorage / App 数据目录

卡片本体、卡片实例和宿主 JS 都不复制、不改写
```

补丁只往当前渲染层插入一行自己的 `<script>`，不修改宿主打包代码。Hana 更新后，重新执行一次增强即可。

## 数据与兼容

- 分组权威副本：`<HANA_HOME>/app-data/hana-card-groups/groups.json`，写入前备份为 `groups.json.bak`
- 界面缓存：`localStorage["hana-card-groups:v1"]`，仅作首屏快读，最终以 `groups.json` 为准
- 管理卡补丁记录：`<HANA_HOME>/app-data/hana-card-groups/patch-state.json`
- 注入脚本：`<HANA_HOME>/artifacts/renderer/<当前版本>/hana-card-groups-ui.js`
- 兼容：Hana `1.5.118-beta` 起，已在 `1.6.22-beta` 渲染层验证

### 常见问题

- **刷新后分组还在吗？** 在。`0.0.4` 起刷新只重建界面，不再按渲染中途的卡片列表删组成员。
- **覆盖升级会清掉分组吗？** 不会。升级只替换 App 文件，`app-data` 下的 `groups.json` 保留。
- **分组还是不对怎么办？** 打开「卡片收纳」管理卡点一次「修复 / 更新」，再完全退出重开 Hana；`groups.json.bak` 里保留着上一版分组。

卸载扩展不会删除卡片本体；删除分组状态即可回到原生卡片中心。

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)。

## 开发

```bash
npm test

python -m http.server 8777
python -m pip install -r requirements-dev.txt
python -m playwright install chromium
python test/preview_ui.py
python test/card_ui.py
```

`preview/card-center.html` 是卡片中心的本地静态预览页，不依赖 Hana 运行时。UI 测试截图写入 `test-output/`，不会进入版本库。

## 目录

```text
index.js                  App 路由、安装状态与分组存储
lib/groups-store.mjs      分组持久化：版本校验、写前备份、空写保护
manifest.json             Hana v2 清单与卡片声明
patch/                    注入、还原、状态与管理卡技能安装
vendor/hana-patch/        共用的渲染层注入组件
ui/                       卡片中心增强脚本与管理卡
assets/skill/             Agent 生成卡片组封面/图标的 Skill（安装时复制到 HANA_HOME/skills）
preview/                  本地静态预览页
test/                     模型测试与 Playwright UI 测试
assets/readme/            README hero 与界面预览
```

## License

MIT
