# 03 · 扩展模型：「开放窗口」怎么落地

> 状态：讨论稿 v0.1 · 2026-12-21
> 关联：[架构](02-architecture.md) · [路线图与决策](04-roadmap-and-decisions.md)

## 1. 先把「开放窗口」说清楚

这里把「每个功能都得有开放窗口」理解为两层，并且两层都要在代码里可验证：

1. **功能模块可插拔**：每个功能是一个独立 Feature，声明自己依赖什么、提供什么、往哪些扩展点挂东西；可以单独启用、禁用、替换，不需要改内核。
2. **界面可挂载**：界面预先留好命名插槽（Slot），后续功能把按钮、菜单项、面板区块挂进去，不需要去改已有功能的代码。

不是「每个功能弹一个独立系统窗口」，也不是预留一堆暂时没人用的空函数。**开放窗口必须同时有契约、有注册表、有清理机制、有文档、有测试**，否则就是死代码。

判断标准：新增一个功能时，理想情况下只新增 `src/features/<id>/` 目录 + 在装配清单注册一行；只有需要新贡献点时才动内核，并且要写 ADR。

**第一个验收样本是 `group-collapse`**：折叠不写在 `groups-core` 或 UI 适配器里，而是独立 Feature。它通过 `settings` 暴露「启用 / 模式（native / panel / auto / off）」，通过命令和插槽往分组胶囊挂折叠按钮，通过 `tabbar.overlay` 的上下文控制分组带收缩。关掉它时，核心分组功能完全不受影响，也不显示折叠箭头——这就是「可选功能」而不是「藏在核心里的 if」。

## 2. Feature 模块契约

每个 Feature 默认导出（或具名导出）一个 `FeatureModule`：

```ts
export interface FeatureModule {
  /** 全局唯一，小写短横线；同时是数据命名空间与日志 scope */
  id: string;
  name: string;
  version: string;

  /** 强依赖：缺失或初始化失败则不启用本功能 */
  requires?: string[];
  /** 弱依赖：缺失时本功能需降级运行，通过 ctx.services.tryGet() 判断 */
  optional?: string[];

  /** 默认是否启用；实验性功能默认 false，可在设置中打开 */
  enabledByDefault?: boolean;
  experimental?: boolean;

  /** 本功能的设置项；设置页自动渲染，存储到 extensions.grouptab.features.<id>.* */
  settings?: SettingDefinition[];

  /** 声明式贡献；也可以在 setup 里动态注册（适合依赖运行时条件的情况） */
  commands?: CommandContribution[];
  menus?: MenuContribution[];
  slots?: SlotContribution[];
  events?: EventHookContribution[];

  /** 命令式初始化：注册服务、订阅事件、启动后台任务；返回清理函数或依赖 ctx.disposers */
  setup(ctx: FeatureContext): void | Promise<void>;
}
```

`FeatureContext` 是内核给每个 Feature 的唯一入口，**不暴露内核内部对象**：

```ts
export interface FeatureContext {
  readonly featureId: string;
  readonly logger: Logger;                 // 已带 scope 的日志器
  readonly events: EventBus;               // on / once / before / emit
  readonly commands: CommandRegistry;      // register
  readonly menus: MenuRegistry;
  readonly slots: SlotRegistry;
  readonly services: ServiceContainer;     // provide / get / tryGet
  readonly storage: FeatureStorage;        // 本功能专属命名空间 + 迁移
  readonly settings: FeatureSettings;      // 带 schema 的读写与订阅
  readonly l10n: L10n;                     // formatValue / formatValues
  readonly ui: UiContext;                  // toast / 当前窗口 / 打开面板
  readonly capabilities: Capabilities;     // Zotero 能力探测结果
  readonly disposables: DisposableStore;   // 自动随功能卸载清理
}
```

### 2.1 生命周期规则

- 初始化顺序：按 `requires` 做拓扑排序；检测循环依赖并拒绝启动相关功能（记 error，不崩内核）。
- 每个 Feature 的 `setup` 有 5 秒超时；超时或抛错 → 该功能标记 `failed`，回滚它已注册的贡献点，其他功能继续。
- 卸载：按初始化逆序，先执行 `ctx.disposables`，再执行 `setup` 返回的清理函数；任何清理异常只记日志。
- 禁用某功能后，它的命令、插槽、菜单、服务、事件监听、定时器必须全部消失；状态数据保留在 `ext[featureId]`，重新启用可恢复。
- Feature 之间禁止直接 import；只允许 `ctx.services` 和事件。

### 2.2 设置与数据

- 设置项声明式定义：`key / type / default / label(l10n id) / description / scope('global'|'window')`；值存 `extensions.grouptab.features.<featureId>.<key>`。
- 业务数据走 `ctx.storage`：

```ts
const store = ctx.storage.namespace<WorkspaceData>('workspaces', {
  schemaVersion: 1,
  defaultData: { items: {}, order: [] },
  migrations: [
    { to: 2, migrate: (old) => ({ ...old, archived: [] }) },
  ],
});
store.get();                 // 只读快照
await store.update((draft) => { ... });  // 不可变更新，内核负责校验、持久化、日志
store.subscribe((next) => { ... });      // 变更通知
```

- 内核保证：`update` 串行执行；抛错则丢弃本次变更；成功后统一防抖写盘并记一条 `state.updated` 日志。
- 功能被移除后其 `ext` 数据默认保留（防止用户重装丢数据），在诊断面板可手动清理。

## 3. 贡献点（Contribution Points）

所有贡献点都是 `{ id, owner, priority?, when?, ... }` 结构；`id` 在同类中唯一；`owner` 由注册表自动填入；`when(ctx)` 返回 false 时不展示 / 不参与。注册即返回 `Disposable`。

| 贡献点 | 用途 | 典型注册方 | 落地里程碑 |
| --- | --- | --- | --- |
| `commands` | 可执行命令：标题、图标、`run(args, ctx)`、`when`、快捷键、是否可撤销 | 所有功能 | M1 |
| `menus` | 插件自有菜单（分组胶囊右键、面板右键）；原生菜单走 `ZoteroNativeMenuAdapter` 转接 `Zotero.MenuManager`（内核 `nativeMenu` 服务，各功能可自行注册 `main/tab` 等菜单，如 `tab-menu`） | 分组、工作区、快照 | M1 |
| `slots` | 向命名 UI 插槽渲染内容（见第 4 节）；`hub.panels` 为工具中心页签（贡献可带 `title` / `icon`），`panel.group.header` / `panel.group.sections` 为分组卡片内附加控件 | 工具中心面板、胶囊附加信息 | M1 |
| `events` | 订阅或拦截核心事件（见第 5 节） | 日志、规则、快照 | M1 |
| `settingsSections` | 设置页分区元数据（设置窗格由受保护的 `settings-pane` 功能通过 `Zotero.PreferencePanes` 注册；各功能的配置项在模块 `settings` 中声明后自动进入设置窗格） | 各功能 | M1 |
| `rulePredicates` | 规则条件：字段、操作符、取值来源、求值函数 | 规则引擎、第三方扩展 | M3 |
| `ruleActions` | 规则动作：自动入组、建议入组、打标签（需确认）等 | 规则引擎 | M3 |
| `exporters` / `importers` | 工作区导入导出格式（JSON、Markdown、BibTeX 清单…） | 工作区、第三方扩展 | M2 |
| `paletteProviders` | 命令面板的搜索提供者：给定查询返回可执行条目 | 标签、分组、工作区、命令 | M2 |
| `tabBadges` | 分组胶囊 / 面板标签项上的小徽标（阅读进度、批注数） | 阅读统计 | M3 |
| `migrations` | 数据迁移步骤（通常由 `ctx.storage.namespace` 内部登记，不单独暴露） | 内核 / 各功能 | M1 |

> 设计约束：贡献点类型一旦进入「稳定」级别（见第 7 节），只能加可选字段，不能改已有字段含义。新增贡献点类型必须在 ADR 中登记，并在 [02-architecture.md](02-architecture.md) 的注册表清单同步更新。

## 4. UI 插槽（Slots）

插槽是「界面上的开放窗口」。每个插槽有稳定的名字、明确的上下文类型、确定的渲染位置与排序规则。

| 插槽 ID | 位置 | 传入上下文 | 里程碑 |
| --- | --- | --- | --- |
| `tabbar.overlay` | 原生标签栏覆盖层内，分组带之上 | `{ windowId, groups, rects }` | M1 |
| `tabbar.groupChip.after` | 分组胶囊内部，名称与计数之后；胶囊展开时位于本组首个标签之前，原生折叠后移动到菜单栏 Help 之后（同一插槽两种位置都会渲染） | `{ windowId, group, members, placement }`，`placement` 为 `"tabbar" \| "menubar"` | M1；v0.1.2 增加 `placement` |
| `panel.group.header` | 分组面板中每个分组的标题行右侧 | `{ windowId, group, members }` | M1 |
| `panel.group.sections` | 分组面板中展开的组内容区底部 | `{ windowId, group, members }` | M2 |
| `hub.panels` | 工具中心（模态弹窗）的左侧页签与内容区；贡献需提供 `title`（FTL ID）与可选 `icon`，按 `priority` 排序 | `{ document, windowId, l10n, services, snapshot, execute, refresh, close }` | UI 打磨 |
| `panel.global.sections` | 旧版侧边栏底部扩展区（已迁移到 `hub.panels`，保留兼容） | `{ windowId }` | M1 |
| `contextMenu.group` | 分组胶囊 / 面板分组项的自有右键菜单 | `{ windowId, group, target }` | M1 |
| `contextMenu.tab` | 分组面板内标签项的右键菜单 | `{ windowId, tab, binding }` | M1 |
| `palette.providers` | 命令面板结果列表 | `{ query, windowId }` | M2 |
| `prefs.sections` | 设置页「Group Tab」面板内的分区 | `{ }` | M1 |
| `statusbar.items` | 主窗口底部状态区（可选，显示当前分组 / 日志告警） | `{ windowId }` | M2 |
| `diagnostics.sections` | 诊断面板分区 | `{ }` | M1 |

渲染契约：

```ts
interface SlotContribution<TContext = unknown> {
  slot: SlotId;
  id: string;
  owner?: string;
  title?: string;                    // hub.panels 页签标题（FTL ID）
  icon?: string;                     // hub.panels 图标名（ui/icons.ts）
  priority?: number;                 // 数字越大越靠前，默认 0；同优先级按注册顺序
  when?: (ctx: TContext) => boolean;
  render(ctx: TContext): SlotContent;
}

type SlotContent =
  | Node
  | string
  | { node: Node; dispose?: () => void };
```

- 插槽宿主负责创建挂载点 `<div class="gt-slot" data-gt-slot="panel.global.sections">`，按 priority 排序渲染；每次上下文变化只重渲染受影响的插槽。
- 插槽渲染异常被宿主捕获 → 该插槽位置显示不可用占位（仅诊断模式可见），记 error 日志，不影响其他插槽。
- 渲染函数拿到的 `ctx` 是只读数据 + 命令 ID；不能直接改 store。需要变更时调用 `ctx.commands.execute('group.rename', ...)`（通过 `UiContext` 提供的 `execute`）。
- 所有样式以 `.gt-` 开头或限定在 `#grouptab-root` / `.gt-panel` 下；禁止全局选择器。
- 文本一律用 FTL ID，不硬编码中文或英文；插槽贡献者自带 FTL 时，ID 必须以 `grouptab-<featureId>-` 开头。
- 其他开放窗口（内核服务）：`selection`（`SelectionService`，按窗口的多选集合与订阅，原生菜单 / 侧边栏 / 后续批量工具共享）、`preferencePane`（`ZoteroPreferencePaneAdapter`，功能可注册自己的 Zotero 设置窗格）、`preferences`（`PreferencesBridge`，设置窗格脚本通过 `Zotero.GroupTab.preferences` 读取本地化模型并修改通用设置 / 模块启停 / 模块设置 / 执行动作）、`palette`（命令面板提供者）、`nativeMenu`（原生菜单适配器）。`UiContext` 提供 `openHub(tabId?)` 与 `openSettings()` 供命令与功能打开工具中心 / 设置窗格。运行时菜单：`ContextMenuController.openActions(items, x, y)`（v0.1.3）接受 `{ id, label, color?, meta?, disabled?, danger?, separatorBefore?, onSelect }[]`，宿主用它渲染数据驱动的选择菜单（当前用于菜单栏“更多折叠分组”选择器）；它复用与注册表菜单相同的外部点击 / Esc / blur 关闭逻辑和 `-moz-window-dragging: no-drag` 样式。

## 5. 事件与钩子

### 5.1 核心事件目录（M1 起）

| 事件 | 类型 | 载荷 | 可拦截 |
| --- | --- | --- | --- |
| `app:ready` | 观察 | `{ capabilities }` | 否 |
| `app:shutdown` | 观察 | `{ reason }` | 否 |
| `window:loaded` / `window:unloaded` | 观察 | `{ windowId }` | 否 |
| `group:beforeCreate` | 拦截 | `{ draft: GroupDraft }` | 是（patch / cancel） |
| `group:created` | 观察 | `{ group }` | 否 |
| `group:beforeUpdate` / `group:updated` | 拦截 / 观察 | `{ groupId, patch }` / `{ group }` | 前者可 |
| `group:beforeDelete` | 拦截 | `{ groupId, strategy }` | 是 |
| `group:beforeClose` | 拦截 | `{ groupId, windowId, tabIds }` | 是（`group-lock` 在此拦截） |
| `group:deleted` | 观察 | `{ groupId, affectedBindings }` | 否 |
| `tab:beforeBind` | 拦截 | `{ windowId, tabId, groupId }` | 是 |
| `tab:beforeUnbind` | 拦截 | `{ windowId, tabId, groupId, reason }` | 是（`group-lock` 在此拦截） |
| `tab:bound` / `tab:unbound` | 观察 | `{ binding }` / `{ windowId, tabId, groupId }` | 否 |
| `tab:selected` / `tab:closed` / `tab:added` | 观察 | `{ windowId, tabId, ... }` | 否 |
| `tab:moved` | 观察 | `{ windowId, tabId, from, to }` | 否 |
| `bindings:reconciled` | 观察 | `{ restored, orphaned, unmatched }` | 否 |
| `workspace:beforeOpen` | 拦截 | `{ workspaceId, mode }` | 是 |
| `workspace:opened` | 观察 | `{ workspaceId, opened, skipped }` | 否 |
| `state:beforeSave` / `state:saved` / `state:saveFailed` | 观察 | `{ revision }` / `{ revision, ms }` / `{ error }` | 否 |
| `migration:before` / `migration:after` / `migration:failed` | 观察 | `{ from, to }` | 否 |
| `command:executed` | 观察 | `{ commandId, opId, ok, ms }` | 否 |
| `adapter:degraded` | 观察 | `{ adapter, capability, fallback }` | 否 |

拦截器约定：

```ts
ctx.events.before('group:beforeDelete', async (payload) => {
  const refs = await ctx.services.get('workspaces').findByGroup(payload.groupId);
  if (refs.length && !payload.force) {
    return { cancel: true, reason: 'referenced-by-workspace' };
  }
  return { patch: { strategy: 'keep-bindings' } };
}, { priority: 50 });
```

- 返回 `undefined` 表示放行；`{ patch }` 合并到载荷；`{ cancel: true, reason }` 终止操作，命令返回统一错误 `CANCELLED`。
- 拦截器按 priority 降序串行；单个超时 200ms，超时或抛错只记日志并跳过，不阻塞操作。
- 观察者错误隔离，不向派发方冒泡。

`group-lock` 是拦截器的标准示例：它不修改 `groups-core`，只在 `group:beforeClose`、`group:beforeDelete`、`tab:beforeUnbind` 上检查锁定集合，命中则返回 `{ cancel: true, reason: 'group-locked' }`；解锁后自然放行。关闭 `group-lock` 模块后，所有分组恢复可操作。

### 5.2 Feature 自定义事件

格式 `featureId:event`，例如 `rules:matched`、`workspaces:imported`。必须在自己 Feature 的 README 或 `events.ts` 中声明载荷类型；跨功能消费时只能依赖已声明事件。

## 6. 新增一个功能的标准步骤

以「分组阅读统计」（M3 的 `reading-stats`）为例：

1. **建目录**：`src/features/reading-stats/{index.ts, service.ts, domain.ts, ui.ts, grouptab-reading-stats.ftl}`。
2. **声明模块**：`index.ts` 导出 `FeatureModule`，`id: 'reading-stats'`，`requires: ['groups-core']`，`optional: ['workspaces']`。
3. **实现服务**：`setup(ctx)` 中 `ctx.services.provide('readingStats', impl)`；数据用 `ctx.storage.namespace('reading-stats', ...)`。
4. **挂 UI**：`slots: [{ slot: 'panel.group.header', id: 'reading-stats.badge', render: ... }]`，不修改 `group-panel.ts`。
5. **挂命令 / 菜单**：声明 `reading-stats.refresh` 命令与分组右键项；命令经 `CommandBus` 自动写审计与耗时日志。
6. **订阅事件**：`ctx.events.on('tab:closed', ...)` 更新缓存；需要时 `ctx.events.on('app:ready', ...)` 做首次计算。
7. **注册装配**：在 `src/features/index.ts` 的清单加一行；若实验性，`experimental: true`。
8. **补测试与日志**：领域计算单测、服务用内存存储测试、插槽渲染快照测试；关键路径写 `logger.debug/info`。
9. **补文档与记录**：更新本文件插槽表（若新增插槽）、开发日志（DEVLOG）、`CHANGELOG.md`。

验收：删除 `reading-stats` 目录和装配清单那一行后，项目仍能编译运行，核心文件零改动；其余功能不受影响。这就是「开放窗口」是否合格的硬标准。

## 7. API 稳定性分级

| 级别 | 范围 | 承诺 |
| --- | --- | --- |
| **Stable** | `FeatureModule`、`FeatureContext`、`ctx.storage`、`ctx.commands`、`ctx.slots`、`ctx.events.on/before/emit`、核心事件名与载荷、已发布的插槽 ID、`CommandBus.execute`、`Zotero.GroupTab.api`（apiVersion 1，v0.2.0） | 遵循 SemVer；只加可选字段；破坏性变更需大版本 + 迁移说明 |
| **Beta** | 规则贡献点、导入导出贡献点 | 可能小版本调整，变更写 CHANGELOG |
| **Internal** | 内核内部类、适配器实现、`tabbar-selectors.ts`、`state.json` 的 `ext` 内部结构 | 不对外承诺；`state.json` 只保证通过迁移兼容 |

外部插件（M4）只允许访问 `Zotero.GroupTab` 命名空间（`api` / `preferences`），不直接 import 内部模块、不读内部状态文件。`api.createExtension()` 返回带所有权的扩展句柄，`ext.dispose()` 只移除该扩展的贡献。完整接口、归档 / 同步 / 兼容状态见 [`m4-public-api.md`](m4-public-api.md)。

M4 新增开放窗口（v0.2.0）：`groupArchive` 服务与 `group:beforeArchive` / `group:archived` / `group:unarchived` 事件；`workspaceSync` 服务与 `workspace-sync:completed` / `workspace-sync:resolved` 事件；`sync.now` / `sync.configure` / `sync.resolveConflict` 命令；工具中心新增 **Archive** 与 **Workspace sync** 面板（`hub.panels` 插槽）；`workspace.putSynced` / `workspace.removeSynced` 供同步适配器使用。第三方示例 `examples/ai-organizer/` 只使用 Stable 的 `Zotero.GroupTab.api`。

## 8. 防护栏（防止「开放」变成「失控」）

- **所有权**：每个贡献项、每个数据命名空间、每个日志 scope 都带 `owner`；诊断面板可列出「谁注册了什么」，排查冲突。
- **数量上限**：单类贡献点默认上限 200 个；插槽单次渲染节点上限由宿主控制，超限记 warning。
- **无特权**：Feature 不能访问 `Zotero_Tabs`、`_tabs`、文件系统、`Zotero.Prefs` 全局对象；只能通过 `ctx` 暴露的端口。核心代码评审必须检查这一点。
- **可关闭**：每个 Feature 可在设置中单独关闭；实验性功能默认关闭；关闭后若核心依赖它，启动时给出明确错误而不是静默跳过。
- **可观测**：Feature 初始化耗时、事件耗时、插槽渲染错误都进日志与诊断面板。
- **文档同步**：贡献点 / 插槽 / 事件三张表由代码里的常量导出，测试校验文档与代码一致（防止文档漂移）。
