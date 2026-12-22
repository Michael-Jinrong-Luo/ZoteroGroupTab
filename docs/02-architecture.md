# 02 · 整体架构

> 状态：讨论稿 v0.1 · 2026-12-21
> 关联：[产品计划](01-product-plan.md) · [扩展模型](03-extension-model.md) · [路线图与决策](04-roadmap-and-decisions.md)

## 1. 约束与基线（已核对）

- 当前稳定版 **Zotero 10.0.11**（2026-12-16），Zotero 9 与 10 同为 **Firefox 140 ESR** 内核；10.0 于 2026-08-17 发布。
- Zotero 7 起插件为 bootstrapped extension：`manifest.json` + `bootstrap.js`，通过 `startup / shutdown / onMainWindowLoad / onMainWindowUnload` 管理生命周期，禁用 / 卸载不重启。
- Zotero 8 起 Zotero 自身与 Firefox 模块全面 ESM 化，Bluebird 移除；插件仍以 `bootstrap.js` 为入口，可用 `Services.scriptloader.loadSubScript()` 加载打包后的脚本。
- Zotero 8 新增 `Zotero.MenuManager.registerMenu()` 官方菜单 API，支持 `main/tab`（主窗口标签右键菜单）、`main/library/item`、`main/library/collection` 等 target。
- Zotero 10 的插件相关变化：插件操作可接入撤销栈（`saveTx({ undoAction })` / `Zotero.UndoHistory.stageAction()`）；FTL 合并注册并按语言回退；`prefs.js` 默认值禁用脚本缓存；`Zotero.DB` 启用 WAL；集合多选后单数 getter 改为复数 getter；本地 API 支持写请求。
- 原生标签能力（`chrome/content/zotero/tabs.js`）：`Zotero_Tabs.add / close / select / move / getTabInfo / getState / restoreState / setTabData` 在 Zotero 9.0.3、10.0.8、10.0.11 实测均可用；`setPinned / unpin / addLibraryTab / getTabIDsByItemID / moveToWindow / isLibraryTab` 在这三个版本均不存在；`Zotero_Tabs.windowID` 也不存在。标签以普通对象存于 `_tabs`；`getState()` 会把 `tab.data` 一并写入会话，因此可承载插件自定义字段；标签栏由 React `<TabBar>` 渲染到 `#tab-bar-container`，每个标签节点带稳定的 `data-id` 属性；`add / close / select / load` 会通过 `Zotero.Notifier` 的 `tab` 类型广播，但 `move` 不广播。M0 实机结果见本地 `docs/spike-report.md`。
- Zotero 9 没有重大开发者侧变化；Zotero 9 与 10 同为 Firefox 140 ESR，因此**首批同时支持 9.0 与 10.0.x 的边际成本低**。
- Zotero 7 的差异（后期放宽时由兼容层处理）：基于 Firefox 115；没有 `Zotero.MenuManager`（原生右键菜单需手动注入 / 移除）；插件 FTL 注册是旧机制（非 10 的合并注册）；没有 Zotero 10 的撤销栈 API；标签能力（固定、移动、卸载、`tab.data` 行为）需逐项探测，不能假定与 9/10 一致。
- 结论：**首批目标基线为 Zotero 9.0 + 10.0.x**；Zotero 7 作为 M4 之后的兼容目标，所有对 `_tabs`、React 渲染 DOM、`Zotero_Tabs` 非公开细节及版本差异的依赖都必须关进适配器。

调研来源：
- <https://www.zotero.org/support/dev/zotero_7_for_developers>
- <https://www.zotero.org/support/dev/zotero_8_for_developers>
- <https://www.zotero.org/support/dev/zotero_9_for_developers>
- <https://www.zotero.org/support/dev/zotero_10_for_developers>
- <https://www.zotero.org/blog/zotero-7/>
- <https://www.zotero.org/support/changelog>
- <https://github.com/zotero/zotero/blob/main/chrome/content/zotero/tabs.js>

## 2. 设计原则

1. **原生标签是唯一事实来源**：插件不保存标签内容，只保存绑定关系与顺序；原生标签不存在了，绑定即失效或孤儿化。
2. **核心薄、功能厚**：核心只做生命周期、事件、注册表、服务容器、存储与迁移；工作区、规则、快照、命令面板都是 Feature。
3. **依赖倒置**：领域层不 import Zotero、DOM、文件系统；核心通过端口（Port）调用外部能力，适配器实现端口。
4. **失败隔离**：单个 Feature 初始化失败、事件处理器抛错、UI 插槽渲染失败，都不能拖垮内核或丢失数据。
5. **可降级**：Zotero 版本差异用能力探测（Capability）表达；没有能力就走降级路径并记日志，不硬编码版本号判断。
6. **可回滚**：状态写入用「临时文件 + 原子替换 + 备份」；结构迁移前强制快照；迁移失败进入只读安全模式。
7. **可观测**：命令、事件、状态变更、适配器降级都有结构化日志；用户操作另有审计日志。
8. **零全局污染**：CSS 全部带 `.gt-` 前缀或挂在插件根节点下；DOM 节点带 `data-gt-owner`；FTL ID 带 `grouptab-` 前缀；卸载时全部清理。

## 3. 技术选型

| 方面 | 选择 | 理由 |
| --- | --- | --- |
| 语言 | TypeScript（`strict: true`） | 契约多、适配器多，类型是长期可维护性的前提 |
| 打包 | esbuild，输出单文件 IIFE `content/index.js` | 启动快、配置少；`bootstrap.js` 只负责加载与转发生命周期 |
| 入口 | `bootstrap.js` 极薄，动态加载 bundle，转调 `GroupTabKernel` | Zotero 生命周期与业务解耦，便于单测 |
| UI | 原生 DOM / XUL + 小型响应式 store + CSS 变量；不引入 React | 避免与 Zotero 自带 React 版本冲突；覆盖层需要精确控制 DOM |
| 本地化 | Fluent（`.ftl`），`zh-CN` + `en-US` | Zotero 10 已统一插件 FTL 注册与回退 |
| 测试 | Vitest（领域 / 服务 / 内核，配内存适配器）+ 手工冒烟清单 | 先保证纯逻辑高覆盖，再做宿主集成测试 |
| 质量 | `tsc --noEmit`、ESLint（或 Biome）、`npm run check` | 提交前一条命令跑完类型、lint、单测 |
| 依赖策略 | 核心零运行时依赖；`zotero-plugin-toolkit` 不进核心 | 工具库更新常滞后于 Zotero 大版本；需要时只在适配器内使用 |

## 4. 分层架构

```
┌─────────────────────────────────────────────────────────────────────┐
│                        Zotero 10 宿主                               │
│  React TabBar / Reader / Note / Library  ·  MenuManager            │
│  PreferencePanes  ·  Notifier  ·  Session  ·  IOUtils / PathUtils   │
└───────────────▲───────────────────────────────────┬─────────────────┘
                │ 调用原生 API                       │ 事件 / DOM
┌───────────────┴───────────────────────────────────▼─────────────────┐
│                  基础设施适配层 infrastructure/zotero               │
│  ZoteroTabAdapter  UIAnchorAdapter  MenuAdapter  ItemAdapter       │
│  PrefsStore  JsonFileStore  ZoteroLogger  Clock  IdGenerator        │
│  （唯一允许出现 _tabs、#tab-bar-container、Zotero_Tabs 的地方）     │
└───────────────▲───────────────────────────────────┬─────────────────┘
                │ Port 接口                          │
┌───────────────┴───────────────────────────────────▼─────────────────┐
│                          内核 kernel                               │
│  Lifecycle  EventBus(拦截器+观察者)  Registry(命令/插槽/菜单/规则)  │
│  ServiceContainer  StateStore  MigrationRunner  CommandBus  Audit   │
└───────────────▲───────────────────────────────────┬─────────────────┘
                │                                   │
┌───────────────┴──────────────┐   ┌────────────────▼─────────────────┐
│      核心领域 core/domain     │   │        功能模块 features/*        │
│  Group  Binding  TabRef      │   │  groups-core  workspaces  rules   │
│  TabBindingService           │   │  snapshots  quick-switcher        │
│  Reconciler  UndoService     │   │  import-export  diagnostics       │
└──────────────────────────────┘   └────────────────┬─────────────────┘
                                                    │ 贡献点 / 插槽
┌───────────────────────────────────────────────────▼─────────────────┐
│                        表现层 ui/*                                   │
│  TabBarGroupLayer(覆盖层)  GroupPanel(分组面板)  CommandPalette       │
│  PrefsPane  DiagnosticsPane  Toast  —  只通过 Slots 接收功能扩展     │
└─────────────────────────────────────────────────────────────────────┘
```

关键规则：

- `core/` 与 `features/*/domain` **禁止** import `infrastructure/zotero` 和 `ui/`。
- 适配器只做「翻译」：把 Zotero 的对象翻译成领域模型，把领域命令翻译成原生调用；不做业务决策。
- UI 不直接调用 `Zotero_Tabs`；它调用服务或派发命令，结果通过 store 订阅回流。
- Feature 之间不直接 import 对方实现；需要协作时依赖对方通过 `ctx.services.provide()` 暴露的接口，或订阅事件。

## 5. 目录结构（规划）

> 以下路径以公开仓库根 `github/` 为根；本地开发日志（`docs/DEVLOG.md`）与工作区记忆位于仓库外，不随 GitHub 发布。

```
github/                               # 公开仓库根（可上传 GitHub）
├─ addon/                              # 原样进入 XPI 的静态文件
│  ├─ manifest.json
│  ├─ bootstrap.js                     # 极薄入口：加载 content/index.js，转发生命周期
│  ├─ prefs.js                         # 默认偏好 extensions.grouptab.*
│  ├─ content/
│  │  ├─ index.js                      # esbuild 产物（IIFE）
│  │  └─ icons/
│  ├─ locale/
│  │  ├─ zh-CN/grouptab.ftl
│  │  └─ en-US/grouptab.ftl
│  └─ preferences.xhtml                # 设置页片段（XUL/XHTML）
├─ src/
│  ├─ index.ts                         # 组合根：装配内核、适配器、功能模块
│  ├─ kernel/
│  │  ├─ lifecycle.ts  event-bus.ts  registry.ts  services.ts
│  │  ├─ state-store.ts  migrations.ts  command-bus.ts  audit.ts
│  │  └─ logger.ts  errors.ts  disposables.ts
│  ├─ core/
│  │  ├─ domain/       # group.ts  binding.ts  tab-ref.ts  invariants.ts
│  │  ├─ ports.ts      # TabPort  UiPort  ItemPort  StatePort  LogPort  ClockPort
│  │  └─ services/     # group-service.ts  binding-service.ts  reconciler.ts  undo-service.ts
│  ├─ infrastructure/
│  │  ├─ zotero/       # zotero-tab-adapter.ts  ui-anchor-adapter.ts  menu-adapter.ts ...
│  │  └─ fs/           # json-file-store.ts  atomic-write.ts  log-sink.ts
│  ├─ ui/
│  │  ├─ tabbar/       # group-layer.ts  overlay-layout.ts  group-chip.ts  styles.css
│  │  ├─ panel/        # group-panel.ts  group-tree.ts  drag-controller.ts
│  │  ├─ palette/      # command-palette.ts
│  │  ├─ prefs/        # prefs-pane.ts
│  │  └─ diagnostics/  # diagnostics-pane.ts
│  └─ features/
│     ├─ groups-core/       # M1：分组 CRUD、入组、整组关闭、撤销
│     ├─ group-collapse/    # M1：可选折叠模块（原生视觉 / 仅面板 / 自动降级 / 关闭）
│     ├─ group-lock/        # M1：锁定分组，拦截关闭 / 拖出 / 删除
│     ├─ diagnostics/       # M1：日志查看、能力报告、诊断包导出
│     ├─ workspaces/        # M2：保存 / 重开 / 更新 / 导入导出
│     ├─ snapshots/         # M2：自动与手动快照、崩溃恢复
│     ├─ recovery-center/   # M2：关闭历史、可搜索、选择性恢复
│     ├─ reading-queue/     # M2：阅读状态、分组进度与统计、跳到下一项
│     ├─ batch-open/        # M2：收藏夹 / 选中条目批量打开为标签
│     ├─ duplicate-tabs/    # M2：重复标签检测与整理
│     ├─ group-sort/        # M2：组内一次性排序
│     ├─ quick-switcher/    # M2：命令面板
│     ├─ group-hotkeys/     # M2：组号快捷键
│     ├─ rules/             # M3：规则引擎
│     ├─ organize-wizard/   # M3：一键整理向导（依赖 rules）
│     ├─ focus-mode/        # M3：课题切换 / 专注模式
│     ├─ group-notes/       # M3：分组绑定课题笔记
│     └─ collection-sync/   # M3：分组 ↔ 收藏夹双向联动
├─ tests/
│  ├─ unit/            # 领域、服务、内核（内存适配器）
│  ├─ contract/        # 适配器契约测试（mock Zotero 全局）
│  └─ smoke/           # 发布前手工冒烟清单（Markdown）
├─ scripts/            # build.mjs  pack.mjs  dev.mjs
├─ docs/
├─ package.json  tsconfig.json  esbuild.config.mjs
└─ README.md  CHANGELOG.md
```

## 6. 内核设计

### 6.1 启动顺序

```
bootstrap.startup()
  └─ 加载 content/index.js → GroupTabKernel.boot({ rootURI, pluginID, version, reason })
       1. 读取 manifest / 版本信息，探测 Zotero 能力（Capabilities）
       2. 初始化 Logger（先内存 + Zotero.debug，再挂文件 sink）
       3. 初始化路径与 StateStore，加载 state.json（必要时从 .bak 回退）
       4. 执行迁移（MigrationRunner：核心 + 各 Feature 的迁移列表）
       5. 构造适配器（Tab / UI / Item / Menu / Prefs）
       6. 注册核心服务与命令
       7. 按依赖拓扑排序初始化 Feature；单个失败 → 标记 disabled，记 error，不抛出
       8. 对已打开的主窗口执行 mountWindow(win)；订阅窗口加载 / 卸载
       9. 等 Zotero.initializationPromise 与会话恢复完成 → Reconciler 恢复绑定 → emit('app:ready')
```

`shutdown()` 严格逆序：`app:shutdown` → 卸载窗口 UI → 逆序 dispose Feature → flush 状态与日志 → 注销 Notifier / 定时器 / 样式 / FTL → 关闭文件句柄。**任何路径都不允许抛错阻塞卸载**，异常写入日志后继续清理。

### 6.2 事件总线（两类语义）

- **Observer（观察者）**：`on(event, handler)`，用于副作用（刷新 UI、写日志）。同步派发，但每个 handler 包在 try/catch 中；返回的 Promise 不阻塞其他 handler，rejection 记日志。
- **Interceptor（拦截器）**：`before(event, handler)`，用于修改或取消操作。例如 `group:beforeDelete` 可以检查是否有工作区引用。按 `priority` 从高到低串行执行，可返回 `{ cancel: true, reason }` 或 `{ patch: Partial<Payload> }`；单次拦截超过 200ms 记 warning 并跳过该拦截器，防止功能模块卡死核心。
- 事件名统一 `域:动作` 或 `域:before动作`；Feature 自定义事件必须加前缀 `featureId:event`。完整目录见 [03-extension-model.md](03-extension-model.md)。

### 6.3 注册表与命令总线

- `Registry` 维护 `commands / slots / menus / paletteProviders / rulePredicates / ruleActions / exporters / importers / settingsSections / migrations` 十类贡献点。每个贡献项必须带 `owner`（Feature ID），注册返回 `Disposable`。
- `CommandBus.execute(commandId, args, context)` 统一负责：查找命令 → 权限 / `when` 判断 → 生成 `operationId` → 写审计开始记录 → 执行 → 记录耗时 / 结果 / 错误 → 触发 `command:executed`。Feature 不允许绕过 CommandBus 暴露用户可见操作。
- 命令可声明 `undoable`，由 `UndoService` 记录逆操作；M1 先支持「关闭分组」「删除分组」的撤销，后续扩展。

### 6.4 服务容器

- 每个 Feature 在 `setup(ctx)` 中可 `ctx.services.provide('workspaces', impl)`；其他 Feature 通过 `ctx.services.get('workspaces')` 获取。可选依赖缺失时返回 `undefined`，调用方必须处理。
- 服务 ID 用字符串常量 + TypeScript 声明合并保证类型安全；服务实现必须自己处理内部异常，不把宿主对象泄漏给调用方。

## 7. 数据模型

### 7.1 实体

```ts
type GroupId = string;      // uuid
type TabId = string;        // Zotero_Tabs 的 tab id，仅当前会话有效
type WindowId = string;     // 插件分配的窗口标识（Zotero 9/10 的 Zotero_Tabs 没有 windowID）

interface Group {
  id: GroupId;
  name: string;
  color: string;            // 语义色 token（red/orange/yellow/green/blue/purple/pink/gray）或 #RRGGBB
  icon?: string;            // 内置图标名或 emoji
  parentId?: GroupId;       // 嵌套分组（M2 启用）
  order: number;            // 同级排序
  collapsed: boolean;
  description?: string;
  createdAt: number;
  updatedAt: number;
}

type TabKind = 'reader' | 'note' | 'library';

interface TabDescriptor {
  kind: TabKind;
  itemID?: number;          // reader / note
  title: string;            // 仅展示与兜底匹配
  icon?: string;
  libraryState?: unknown;   // library 标签的集合 / 搜索 / 聚焦状态
}

interface TabBinding {
  windowId: WindowId;
  tabId: TabId;
  groupId: GroupId;
  order: number;            // 组内顺序
  descriptor: TabDescriptor;
  boundAt: number;
  orphaned?: boolean;       // 重启后找不到对应标签
}

interface WorkspaceTab extends TabDescriptor {
  restore?: {
    readerState?: unknown;  // 阅读位置 / 缩放 / 侧栏（尽力而为）
    noteScroll?: unknown;
  };
}

interface Workspace {
  id: string;
  name: string;
  color?: string;
  icon?: string;
  description?: string;
  tabs: WorkspaceTab[];
  createdAt: number;
  updatedAt: number;
  lastOpenedAt?: number;
  openCount: number;
}
```

### 7.2 状态文件结构

```jsonc
{
  "schemaVersion": 1,
  "revision": 42,
  "savedAt": 1790000000000,
  "core": {
    "groups": { "<uuid>": { /* Group */ } },
    "bindings": {
      "<windowId>": { "<tabId>": { /* TabBinding */ } }
    },
    "ui": { "panelWidth": 320, "collapsedWindows": [] }
  },
  "ext": {
    "workspaces": { "schemaVersion": 1, "data": { "items": {}, "order": [] } },
    "rules":      { "schemaVersion": 1, "data": { "rules": [] } },
    "snapshots":  { "schemaVersion": 1, "data": { "index": [] } }
  }
}
```

- **核心只拥有 `core`**；Feature 只能通过 `ctx.storage.namespace(featureId)` 读写 `ext[featureId]`，不能改别人的数据。
- 快照正文不进主状态文件，单独存 `snapshots/<id>.json`，主文件只留索引，避免主文件膨胀。
- 不变量（写入前由 `invariants.ts` 校验）：
  1. 每个 `binding.groupId` 必须存在；
  2. 同一窗口同一 `tabId` 最多一条绑定；
  3. 固定标签不绑定分组；
  4. 分组树无环；删除分组时子组与绑定要么级联处理、要么先迁移（由 `group:beforeDelete` 拦截器决定，默认提升为顶级并保留绑定）；
  5. `order` 在同级 / 同组内唯一且连续，写入前归一化。

### 7.3 标签身份与跨重启恢复

原生 `tabId` 是会话内随机值，重启后不可靠，因此采用**三层身份策略**：

1. **主提示**：绑定后调用 `Zotero_Tabs.setTabData(tabId, { groupTab: { groupId, order, v: 1 } })`。`getState()` 会把 `tab.data` 写入会话，重启恢复时通常仍在；`setTabData` 同时触发 `debounceSave()`。
2. **描述兜底**：插件状态文件按 `windowId + kind + itemID + 同 item 出现序号` 匹配；文库标签按窗口内顺序匹配。
3. **人工兜底**：仍无法匹配的绑定标为 `orphaned`，在诊断面板列出，不自动删除，也不阻塞启动。

跨窗口移动（`moveToWindow` / 拖拽分离）时 Zotero 的 `transfer` 钩子只保留它认识的数据，`tab.data.groupTab` 可能丢失；适配器监听标签关闭 + 新窗口标签创建，按 `descriptor` 在短时间内做关联；失败则解绑并提示「标签已移动，分组归属已移除」。

### 7.4 启动协调器（Reconciler）

```
输入：已加载的 state、当前各窗口标签列表
1. 清理已关闭窗口的绑定（可保留为历史快照，不留在活动绑定里）
2. 第一轮：读 tab.data.groupTab，groupId 有效则恢复
3. 第二轮：对剩余标签与剩余绑定按 (windowId, kind, itemID, 序号) 贪心匹配
4. 第三轮：library 标签按窗口顺序匹配
5. 剩余绑定标 orphaned；剩余标签保持未分组
6. 对每个分组做 order 归一化；触发 bindings:reconciled 事件
```

## 8. 持久化与迁移

| 数据 | 位置 | 说明 |
| --- | --- | --- |
| 分组 / 绑定 / Feature 数据 | `<Zotero 数据目录>/group-tab/state.json` | 与 `zotero.sqlite` 同目录，随用户数据目录备份 / 迁移；优先 `Zotero.DataDirectory.dir`，不可写时回退到 profile 目录 |
| 备份 | 同目录 `state.bak.json` | 每次成功写入前保留上一版；解析失败自动回退并记 error |
| 快照 | 同目录 `snapshots/<timestamp>-<kind>-<id>.json` | 保留策略：自动快照默认 20 份、手动快照默认全部保留 |
| 运行日志 | 同目录 `logs/grouptab-YYYYMMDD.log` | NDJSON；单文件上限 2 MB，保留 7 天 |
| 审计日志 | 同目录 `logs/audit-YYYYMMDD.log` | NDJSON；同时保留最近 200 条在内存供面板展示 |
| 设置 | `extensions.grouptab.*`（`prefs.js` 默认值） | 只放轻量配置，不放业务数据 |
| 导出包 | 用户选择路径 `.grouptab.json` | 带 `formatVersion`、`appVersion`、校验和 |

写入策略：

- 单写者队列 + 300ms 防抖 + 关键操作（删除、恢复、迁移、卸载）立即 flush。
- 原子写：写 `state.json.tmp` → `IOUtils.move(tmp, target, { noOverwrite: false })`（先保留 `.bak`）→ 更新内存中的 `lastSavedRevision`。
- 写失败：指数退避重试 3 次；仍失败则进入 `degraded` 模式，UI 顶部提示「状态未保存」，禁止删除类操作，写 error 日志。
- 迁移：`MigrationRunner` 按 `schemaVersion` 顺序执行；迁移前自动生成 `pre-migrate` 快照；任一迁移失败则停止、回滚内存、以只读安全模式启动，保留文件与快照供诊断。
- **不写 `zotero.sqlite`**：Zotero 10 已启用 WAL 且官方不建议外部直接读写；插件数据独立存放，避免损坏主库和同步冲突。

## 9. Zotero 适配层

### 9.1 ZoteroTabAdapter（最关键、最易变）

职责：列出 / 查询 / 选择 / 关闭 / 移动 / 固定标签；读取标签描述；读写 `tab.data.groupTab`；订阅 `tab` 通知；探测能力。

```ts
interface TabPort {
  listWindows(): WindowRef[];
  listTabs(windowId: WindowId): TabSnapshot[];
  getTab(windowId: WindowId, tabId: TabId): TabSnapshot | undefined;
  select(windowId: WindowId, tabId: TabId): Promise<void>;
  close(windowId: WindowId, tabIds: TabId[]): Promise<void>;
  move(windowId: WindowId, tabId: TabId, index: number): Promise<void>;
  setPinned?(windowId: WindowId, tabId: TabId, pinned: boolean): Promise<void>; // 可选：当前 Zotero 9/10 无此 API
  setGroupHint(windowId: WindowId, tabId: TabId, hint: GroupHint | null): void;
  onTabsChanged(cb: (evt: TabChangeEvent) => void): Disposable;
  capabilities: { pin: boolean; unload: boolean; moveToWindow: boolean; tabDataPersist: boolean; hideTabs: boolean };
}
```

实现要点：

- 通过 `win.Zotero_Tabs` 取窗口实例；公开方法优先（`getTabInfo / select / close / move / setTabData / getState`）。`setPinned / unpin` 在 Zotero 9/10 当前版本不存在，固定标签相关功能只能作为可选能力，缺失时关闭入口而不是报错。
- 窗口标识由适配器分配（例如 `WeakMap<Window, WindowId>` + 进程内序号），不依赖 `Zotero_Tabs.windowID`（实测不存在）。多窗口场景下以窗口对象身份为准，持久化绑定不依赖该 ID 跨重启稳定。
- 需要枚举全部标签时，`getTabInfo` 不提供列表，只能读 `_tabs`（私有）；用 `capabilities` 标记，若未来版本结构变化则退化为仅监听 `add` 通知维护镜像列表，启动时通过会话数据补齐。
- `move` 不触发 Notifier：适配器用 `MutationObserver` 观察标签栏顺序（rAF 合并）或包装 `move` 调用后主动补发 `tab:moved` 内部事件，二者都放在适配器内部。
- `unload` 属于原生内部行为（`Zotero_Tabs.unload`），仅在能力探测通过且用户显式触发「挂起分组」时调用；失败则降级为普通关闭 + 工作区保留。
- 不直接调用 `Zotero.Reader` / `Zotero.Notes` 打开标签，统一由 `WorkspaceService` 通过 `ItemPort.openTab()` 调用，便于将来替换打开策略。
- **版本适配表**：`zotero-9.ts` / `zotero-10.ts` 只提供能力差异（如菜单、FTL、撤销栈、标签行为）；后续 `zotero-7.ts` 增加旧菜单注入、旧 FTL 注册与标签能力降级。业务层只读 `capabilities`，不判断版本号。
- `hideTabs` 能力表示能否通过插件样式安全隐藏指定原生标签（折叠用）；实测 Zotero 9.0.3 / 10.0.8 / 10.0.11 均可通过 `.tabs-wrapper .tab[data-id="<tabId>"] { display: none !important; }` 隐藏，且 React 重渲染后仍生效。探测失败或 `group-collapse` 模块被关闭时，该能力保持 `false`，不影响其他功能。

### 9.2 UIAnchorAdapter（标签栏挂载）

- 在 `onMainWindowLoad` 中向主窗口注入：`<link rel="localization">`、插件 `<style>`、一个根容器 `<div id="grouptab-root" data-gt-owner="grouptab">`。
- 原生标签栏由 React 渲染，**不向 React 树内塞节点**。分组覆盖层挂在标签栏外层容器（`#tab-bar-container` 的定位父级）内，`pointer-events: none`；只有分组胶囊可点击。
- 定位：`ResizeObserver` + `MutationObserver` + `window resize` + 标签滚动事件，rAF 合并后读取各标签 DOM 的 `getBoundingClientRect()`，计算每组连续区间，绘制圆角分组带与胶囊。
- 标签 DOM 识别：实测 React `<Tab>` 在 `.tab` 节点上渲染稳定属性 `data-id="<tabId>"`（不是 `data-tab-id`）；全部选择器集中在 `tabbar-selectors.ts`，随 Zotero 版本做适配表。
- **首个标签（library / `zotero-pane`）在 DOM 中有两份**：`.pinned-tabs` 里始终渲染一份隐藏克隆（0×0），`.tabs-wrapper` 里才是可见节点。映射、测量与折叠隐藏必须使用 `.tabs-wrapper .tab[data-id]`；若将来允许隐藏 library 标签，需要同时处理两份节点，默认建议 library 标签不参与分组折叠。
- **降级路径**：若找不到标签栏锚点或布局异常，隐藏覆盖层，改用「分组栏（独立条）」放在主窗口顶部工具栏下方，功能不减，只少 Chrome 式包边视觉；记 warning 日志，诊断面板可见。
- **折叠由 `group-collapse` 模块负责，不在 UIAnchorAdapter 里写死**：模块提供 `native`（样式隐藏成员标签）/ `panel`（仅折叠面板与胶囊）/ `auto`（先尝试 native，失败降级 panel）/ `off`（不注册折叠 UI）四种模式；隐藏用的样式表由该模块生成并在关闭 / 卸载时移除。`UIAnchorAdapter` 只暴露 `hideTabs(tabIds): boolean` 与锚点测量，不决定折叠策略。

### 9.3 其他适配器

| 适配器 | 封装内容 | 备注 |
| --- | --- | --- |
| `MenuAdapter` | `Zotero.MenuManager.registerMenu` 的 `main/tab`、`main/library/item`、`main/library/collection` | 原生菜单项由 Zotero 在插件卸载时自动清理；插件自己的菜单仍手动 dispose |
| `ItemAdapter` | 条目 / 收藏夹 / 标签 / 批注查询，打开 reader / note / library 标签 | 规则引擎与工作区依赖；遵守 Zotero 10 复数 getter（`getSelectedCollections()` 等） |
| `PrefsAdapter` | `Zotero.Prefs.get/set` + `registerObserver` | 只读写 `extensions.grouptab.*` |
| `JsonFileStore` | `IOUtils` / `PathUtils` 原子读写、目录创建、轮转清理 | 不直接使用已移除的 `OS.File` |
| `ZoteroLogger` | `Zotero.debug` + `Components.utils.reportError` 兜底 | 文件 sink 由 `FileLogSink` 实现 |

## 10. UI 结构

```
主窗口
├─ 原生标签栏  [固定标签] [标签 A][标签 B][标签 C] ...
│    └─ #grouptab-root（覆盖层，pointer-events: none）
│         ├─ .gt-band × N       彩色圆角分组带（按标签位置定位）
│         └─ .gt-chip × N       分组胶囊：箭头 + 名称 + 成员数（可点击 / 右键 / 拖拽）
├─ 分组面板（右侧可折叠，宽度可拖拽，默认 320px）
│    ├─ 头部：搜索框 + 新建分组 + 保存工作区
│    ├─ 分组树：分组 / 未分组 / 已固定；组内标签列表，可拖拽
│    └─ 扩展区：slot "panel.global.sections"（工作区 / 规则 / 快照 / 诊断）
├─ 命令面板（Ctrl/Cmd+K，居中浮层）
├─ 设置页（PreferencePanes.register）
└─ 诊断面板（独立 XUL 窗口或面板内 tab）：日志、能力探测、孤儿绑定、导出诊断包
```

- 所有颜色通过 CSS 变量 `--gt-group-*` 定义，自动适配 Zotero 浅色 / 深色主题；分组色 token 映射到主题变量，自定义色计算对比度选择前景色。
- 折叠按钮、分组带收缩等 UI 由 `group-collapse` 模块通过插槽 / 命令注入；关闭该模块时，分组胶囊不显示折叠箭头，面板始终展开。
- 不引入全局 CSS reset；不覆盖 Zotero 原生标签栏样式，只做覆盖层。
- 拖拽：M1 先实现面板内拖拽（HTML5 drag events），标签栏内拖拽在 M0 验证 DOM 结构后再做；两者最终都调用 `TabBindingService`，不各自写业务逻辑。
- 无障碍：胶囊和面板项可 Tab 聚焦，`aria-label` 走 FTL；快捷键冲突检测（避开 Zotero 原生 Cmd/Ctrl+W、Cmd/Ctrl+Shift+T 等）。

## 11. 日志与可观测性

### 11.1 运行日志（诊断）

```ts
logger.info('tab.bound', { opId, windowId, tabId, groupId, ms });
```

- 级别：`trace / debug / info / warn / error`；默认 `info`，可在设置中改，`debug` 仅对当前会话生效（避免长期写盘膨胀）。
- 记录字段：`ts, level, scope, event, msg, data, opId, pluginVersion, zoteroVersion, windowId`。
- Sink：`ZoteroDebugSink`（始终开启，开发期可见）、`FileSink`（NDJSON，按天 + 2 MB 轮转 + 7 天清理）、`MemorySink`（最近 500 条，供诊断面板）。
- 隐私模式：默认 `safe`，只记录条目 ID 不记录标题 / 路径全名；`full` 才记录标题，设置页明确提示。
- 审计日志：用户可见操作单独写 `audit-*.log`，字段 `ts, opId, action, targetType, targetId, summary, ok`；与诊断日志分开，便于「最近操作」展示与问题回溯。
- 诊断包：`state.json`（脱敏可选）+ 最近日志 + 能力探测 + 环境信息，打包为 zip 由用户手动导出，不自动上传。

### 11.2 开发日志（项目记忆）

- 开发日志 `DEVLOG.md`：只追加，每次提交 / 完成一个可交付步骤就写一条（日期、做了什么、为什么、影响文件、下一步、遗留问题）。它属于本地开发记录，不随公开仓库发布。
- `docs/04-roadmap-and-decisions.md` 的 ADR 区：架构决策记录，改决策追加新 ADR，不删除旧 ADR。
- `CHANGELOG.md`：面向用户，Keep a Changelog 格式。
- 项目每日记录：本地维护，记录当天决策、进展与遗留，不随公开仓库发布。
- **完成定义（DoD）**：新功能必须同时具备代码、单测、日志埋点、扩展点声明（若引入新贡献点）、DEVLOG 条目、CHANGELOG 条目；缺一不算完成。

## 12. 测试与发布

- **单元测试**：领域不变量、绑定服务、协调器匹配算法、迁移、事件总线（拦截器取消 / 超时 / 异常隔离）、命令总线。全部用内存适配器，不依赖 Zotero。
- **契约测试**：为 `TabPort` / `StatePort` 写可复用契约套件，分别跑内存实现与 mock Zotero 实现；Zotero 升级时先跑契约测试定位破坏点。
- **手工冒烟清单**（每个发布候选）：全新安装、覆盖升级、禁用 / 启用、卸载、重启恢复、多窗口、固定标签、`group-collapse` 四种模式（native / panel / auto / off）、整组关闭 + 撤销、200 标签性能、深浅主题、中英文、只读数据目录、损坏状态文件、旧版本状态迁移。**9.x 与 10.x 各跑一遍**；Zotero 7 兼容层上线后追加 7.x 清单。
- **构建**：`npm run build` → esbuild + 复制 `addon/` → `dist/`；`npm run pack` → 生成 `grouptab-<version>.xpi`；`npm run check` → typecheck + lint + test。
- **版本**：插件 SemVer；`schemaVersion` 独立递增。首批 `manifest.json` 设 `strict_min_version: "9.0"`、`strict_max_version: "10.0.*"`；Zotero 7 兼容层实测通过后再放宽 `strict_min_version`，不提前写未验证的兼容声明。
- **发布渠道**：先自用 + **GitHub Releases** 分发 `.xpi`；稳定后再上架插件市场（渠道与审核要求届时调研）。`updates.json` 在 GitHub 发布渠道确定后启用（候选托管：GitHub Pages 或仓库 raw 地址），更新前先在 Zotero 9/10 实机验证。
- **仓库文档**：`README.md` 英文在前，顶部显著链接 `README.zh-CN.md` 与中文 `docs/`；`README.zh-CN.md` 保留完整中文说明并链接回英文版。仓库许可证为 **GPL-3.0**，根目录 `LICENSE` 为完整许可证文本。

## 13. 主要风险与对策

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| Zotero 原生标签栏 DOM / React 结构变化 | 覆盖层错位或消失 | 选择器集中 + 能力探测 + 独立分组栏降级；每次 Zotero 大版本跑冒烟与契约测试 |
| `_tabs` 等私有 API 变动 | 无法枚举标签 / 排序 | 只在一个文件使用；提供「仅 Notifier 镜像」退化实现；启动时日志记录能力探测结果 |
| 折叠需要隐藏原生标签 | 原生视觉折叠不稳定 | 折叠做成可选模块 `group-collapse`：`native` 用插件样式隐藏成员标签，失败按模式降级为 `panel` 或提示；用户可整体关闭，不阻塞标签使用 |
| Zotero 7 兼容层滞后 | 放宽版本时返工 | 业务层只读能力探测，不判断版本号；7 的旧菜单注入、旧 FTL 注册、标签能力差异集中在 `zotero-7.ts`，M4 后单独实测 |
| 标签跨窗口 / 重启后身份丢失 | 分组归属错乱 | `tab.data` 提示 + 描述指纹 + 孤儿标记三层层；永不自动删除无法匹配的用户数据 |
| 状态文件损坏 / 迁移失败 | 用户丢失分组 | 原子写 + `.bak` + 迁移前快照 + 只读安全模式 + 诊断包 |
| 同步需求被低估 | 后期改造成本高 | 从 M1 起 `StatePort` 就按「可替换后端 + revision」设计，工作区导入导出先行；同步单独立项 |
| 功能增多导致核心膨胀 | 维护困难 | Feature 契约 + 贡献点 + 数据命名空间隔离；核心不出现 `if (featureX)`；用「只读统计功能」作为扩展性验收 |
| 日志泄露隐私 | 标题 / 路径进入诊断包 | 默认脱敏模式；诊断包导出前展示内容清单；不自动上传 |
| 与其它 Zotero 插件冲突（同样改标签栏） | UI 重叠 / 报错 | 插件根节点独立、CSS 命名空间；诊断面板列出已装插件与冲突提示；不 monkey-patch `Zotero_Tabs` 公共方法 |
