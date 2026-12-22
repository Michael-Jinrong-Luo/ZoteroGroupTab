# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与语义化版本。

## [0.2.1] - 2026-12-22

### Fixed

- **悬停预览循环闪烁**：v0.2.0 在鼠标移开时会立即卸载“为预览唤醒”的未加载标签；Zotero 的 `unload` 会移除并重建原生标签 DOM，鼠标仍停在原位置就会再次触发悬停，形成「加载 → 卸载 → 重新加载」循环。现在预览唤醒的标签在指针移开后**保持已加载**（由 Zotero 自己的 LRU 卸载机制管理），不再重建标签 DOM。
- **交互平滑**：`mouseout` 后延迟 120ms 再隐藏（`HIDE_GRACE_MS`）。若标签被 Zotero 重新渲染：同一 tab id 的新节点会被采纳并重新定位卡片，不重建预览；`relatedTarget` 为空的 mouseout 会用 `anchor.matches(":hover")` 确认指针是否仍在标签上（Zotero 加载 reader 时会触发这种 mouseout），避免误隐藏；子节点重渲染的 mouseout 直接忽略；锚点断开时短暂等待新节点（最多 1.2s）。窗口 `mouseleave` 立即隐藏。
- **滚动不再误隐藏**：滚动事件只重新定位卡片；只有悬停的标签/侧边栏行滚出视口时才隐藏。阅读器加载触发的无关内容滚动不会再让预览闪烁。
- 移除已无用途的 `TabPort.releaseTabPreview` 与适配器的 `previewLoaded` 追踪，避免死代码。

### Changed

- **明确不再支持 Zotero 7**：只支持并验证 Zotero 9.x / 10.x（`strict_min_version: "9.0"`、`strict_max_version: "10.0.*"` 不变）。移除 README / 路线图 / 产品计划 / 架构 / M4 文档中的 Zotero 7 兼容承诺，新增 ADR-013 取代 ADR-001 中 Zotero 7 部分；不实现旧菜单注入 / 旧 FTL / 7.x 冒烟。能力探测保留用于 9/10 小版本差异与可选功能降级。
- 版本升至 `0.2.1`。

### Tests

- 单测 **68 项**通过（13 文件）。
- 预览未加载标签冒烟更新：强制 `Zotero_Tabs.unload(readerTabId)` → 悬停后台唤醒并截图、不切换选中标签 → 模拟加载时标签 DOM 重渲染的 `mouseout`（无 relatedTarget）后 450ms 内卡片零移除（MutationObserver）→ 正常移开隐藏卡片且标签保持 `reader`（不再 `-unloaded`）。两版本 40 步冒烟通过结果见 DEVLOG。

## [0.2.0] - 2026-12-22

### Added

- **分组重命名入口**：分组右键菜单新增「重命名」，打开窗口内文本输入框（预填当前名称，Enter 保存 / Esc 取消）。原侧边栏双击重命名继续可用；`group.rename` 命令不变，新增 `group.renamePrompt`。
- **分组归档（`group-archive` 功能）**：右键「归档分组」保存分组元数据与成员描述、关闭成员标签并从活动工作区移除；工具中心新增 **归档** 页，可恢复（用原 group id 重新创建、后台重新打开成员并重新绑定，关联的课题笔记 / 收藏夹数据自动保留）或永久删除（带确认，并清理关联数据）。锁定分组会阻止归档。新增 `groupArchive` 服务、`group:beforeArchive` / `group:archived` / `group:unarchived` / `group:archiveDeleted` 事件；`CreateGroupInput` 支持恢复用 `id` / `createdAt`。
- **M4 稳定扩展 API（apiVersion 1）**：`Zotero.GroupTab.api.createExtension({id,name,version})` 返回带作用域的扩展句柄，可注册命令、菜单、插槽、命令面板提供者、设置区段、事件 / 拦截器，并可 `execute` / `toast` / `getWindowIds` / `getSnapshot`；`ext.dispose()` 只移除本扩展贡献。完整文档 [`docs/m4-public-api.md`](docs/m4-public-api.md)。
- **M4 工作区目录同步（`workspace-sync` 功能）**：`sync.configure` 选择目录，`sync.now` 对已保存工作区做三方合并（基于 `base` 内容指纹）：仅本地变更推送、仅远程变更拉取、双方不同修改保留为冲突；删除通过带 revision 的 tombstone 传播；`sync.resolveConflict` 支持 `local` / `remote` / `both`（both 会把远程版本另存为冲突副本并同步）。工具中心新增 **工作区同步** 页显示目录、上次同步、统计与可操作的冲突按钮。共享文件为目录内 `workspace-sync.json`（`formatVersion: 1`）。新增 `workspaceSync` 服务、`workspace-sync:completed` / `workspace-sync:resolved` 事件、`workspace.putSynced` / `workspace.removeSynced` 适配器窗口。
- **M4 第三方参考扩展**：`examples/ai-organizer/` 是独立（不打包进核心 XPI）的示例插件，只通过 `Zotero.GroupTab.api` 注册命令与 `hub.panels` 插槽：默认离线启发式命名建议；用户自行设置 OpenAI 兼容 endpoint / key 后才发起 LLM 请求（不内置密钥、不默认联网）。详见其 README。

### Fixed

- **Preview 一直显示 “Preview unavailable”**：根因是 Zotero 10 会卸载较久未用的 reader / note 标签（`reader-unloaded` / `note-unloaded`），这些 `tab-content` 没有 iframe，旧预览只查找已加载的 frame。现在对悬停的未加载标签调用 `Zotero_Tabs` 自己的 load hook 在后台唤醒它（不切换当前标签），等待 frame 后捕获，指针移开时再让 Zotero 卸载（仅当用户没有选中该标签）；新增 `TabPort.prepareTabPreview` / `releaseTabPreview` 与 `grouptab-preview-loading` 文案。修复适用于后台标签、已选标签与未加载标签。

### Changed

- 工具中心新增归档与同步面板；README / 扩展模型 / M4 API 文档更新；`strict_min_version` 仍为 `9.0`（Zotero 7 实机兼容层与只读共享导出留待下一批，见文档）。
- 版本升至 `0.2.0`。

### Tests

- 单测 **68 项**（13 文件）通过：新增分组归档（归档→恢复→永久删除、锁定阻止归档）、公共 API（作用域注册 / 执行 / 事件 / dispose / 重复 id）、工作区同步（推送→拉取→删除墓碑→冲突→both 解决）。
- Zotero 10.0.11 / 9.0.3 实机冒烟 40 步（含新增 `ui.group_rename_prompt`、`m4.public_api`、`m4.workspace_sync`；预览步骤会强制卸载 reader 标签并验证后台唤醒、不切换选中标签、移开后重新卸载）。

## [0.1.3] - 2026-12-22

### Fixed

- **分组右键菜单所有菜单项点了没反应**：`ContextMenuController` 的外部点击检测使用了 `event.target instanceof Object`；在 chrome / Xray 环境中该判断会失败，菜单在自身 `mousedown` 时就被当作“外部点击”关闭，后面的 `click` 命令处理器永远收不到（日志中没有任何 command 记录）。现改用 `composedPath()` / `contains()` 的跨 compartment 安全判断。另给菜单容器加 `-moz-window-dragging: no-drag`，当菜单顶部覆盖标签栏 / 菜单栏拖动区域时也能点击。
- **`⋯ N` 溢出胶囊选择行为**：点击不再直接展开“下一个”，而是弹出选择菜单，列出所有被收起的折叠分组（颜色点 + 名称 + 数量），点击哪一项就展开哪一组。新增 `ContextMenuController.openActions()` 作为运行时菜单的开放窗口；`grouptab-more-collapsed` 文案同步更新为“点击选择”。
- **“Show panel” 悬浮胶囊挡路**：现在可以按住拖动（4px 阈值区分拖动与点击），位置被限制在窗口内；拖动后的坐标经 `ui.setLauncherPosition` 写入 `core.ui.launcherPosition` 并持久化（窗口尺寸变化时自动夹紧）。拖动不会误触打开面板，普通单击仍然打开；停止拖动后立刻释放拖拽状态。

### Changed

- **悬停预览更轻、并且移开即清空**：单个固定 340×212 的内存 `<canvas>` 直接绘制 `drawSnapshot` 结果的 cover 裁剪（对齐顶部，与原 `<img>` 构图一致），去掉每 900 ms 一次的 canvas→PNG→data URL→`<img>` 解码链路。同一时间只存在被悬停标签的一张预览卡；移开 / 滚动 / 按下鼠标会立刻移除卡片、把 canvas 置 0×0 释放位图、停止刷新定时器，并作废正在 await 的 `drawSnapshot`（返回后直接 `close()` 丢弃）。窗口 / 文档隐藏时跳过捕获；不缓存任何预览画面，只保留条目元数据缓存。
- 宿主 / `UiState` 新增 `launcherPosition`（`{left, top} | null`，缺失或非法时归一化为 `null`）；`normalizeState` 校验它。
- 版本升至 `0.1.3`。

### Tests

- 单测 61 项通过：新增 `normalizeState` 对 `launcherPosition` 有效值 / 非法值的用例。
- 冒烟新增 `ui.group_menu_click`：派发菜单项的 `mousedown → mouseup → click`，断言 mousedown 后菜单仍在，并验证 `group.lock` 真正执行、菜单关闭，随后解锁；新增 `ui.launcher_drag`：派发 pointerdown/move/up，断言位置持久化、限制在窗口内、拖动后的 click 不误开面板、后续普通单击仍能打开。
- 预览冒烟改为断言 canvas 尺寸 340×212、同一时刻仅一张卡片、鼠标移开后 canvas 为 0×0（位图释放）。
- Zotero 10.0.11 / 9.0.3 的 **37 步**实机冒烟通过；10.0.11 有一次 `ui.preview` 被外部输入干扰失败、重跑通过（9.0.3 一次通过）。
- 隔离用户数据副本真实窗口验证：右键 `Group 1` 胶囊 → 点击 `Lock group`，日志出现 `group.lock` 且分组进入锁定；`⋯ 2` 打开选择菜单，点第二项 `Group 9` 后仅该组展开；悬浮按钮拖动后坐标写入 state。

## [0.1.2] - 2026-12-22

### Changed

- **折叠胶囊移到菜单栏**：原生折叠的分组隐藏全部成员标签，不再占用标签栏的 132px 占位；折叠胶囊显示在窗口菜单栏 Help 右侧。多个折叠分组按分组顺序依次排列，放不下时收进一个 `⋯ N` 胶囊，点击逐个展开下一个折叠组。
- **展开时胶囊前置且更紧凑**：胶囊改为位于本组第一个标签之前（Chrome 标签组风格），通过 `margin-left` 预留空间；高度从 24px 降到 22px，宽度按名称自适应，最大 136px；展开时隐藏数量，折叠时显示数量。
- **开放窗口**：`tabbar.groupChip.after` 插槽上下文新增 `placement: "tabbar" | "menubar"`，继续承载 `group-lock` 锁图标等贡献；右键菜单、命令与 `contextMenu.group` 两种位置均可用。新增 `grouptab-more-collapsed` 中英文文案。
- 位置计算拆分为颜色样式与预留样式两段，避免自身 margin 影响测量；宿主为 `#toolbar-menubar` 增加 ResizeObserver，菜单栏宽度 / 可见性变化时重新排布。
- 版本升至 `0.1.2`。

### Tests

- 单测更新折叠语义：折叠后隐藏全部成员（`t1`、`t2`），不再产生 placeholder；`collapse.mouse_sequence` 实测禁用拖动区域后，折叠胶囊移入菜单栏后也能被 Gecko 完整鼠标序列展开。
- 冒烟新增断言：折叠后全部成员 `display:none`、无 `132px` 占位、胶囊在 `#toolbar-menubar` 行内且位于 Help 右侧；展开后胶囊回到标签栏、位于本组第一个标签前 6px、宽度 ≤136px 且不显示数量。
- 隔离用户数据副本实测：Group 1 / Group 2 同时折叠时在 Help 后并排显示；展开一组后其余胶囊留在菜单栏、展开组以「胶囊 → 标签」顺序回到标签栏；8 个长名折叠分组显示 3 个胶囊 + `⋯ 5`，点击可逐个展开。Windows `WM_NCHITTEST`：菜单栏胶囊为 `HTCLIENT (1)`，空白菜单栏仍为 `HTCAPTION (2)`。
- Zotero 10.0.11 / 9.0.3 35 步冒烟全部通过，`npm run check` 60 项单测通过。

## [0.1.1] - 2026-12-22

### Fixed

- **真实鼠标单击分组胶囊无响应 / 疑似需要双击的根因**：原生标签栏 `#tab-bar-container` 是窗口拖动区域（`-moz-window-dragging: drag`）。分组胶囊覆盖层不在该容器的子树内，之前没有声明 `no-drag`，于是 Windows 在真实鼠标命中测试时把胶囊像素判定为 `HTCAPTION`（标题栏拖动区域），点击被当作拖窗口吞掉，永远到不了页面的 pointerdown/click；`element.click()` / `sendMouseEvent` 等合成事件绕过 OS 命中测试，所以此前冒烟一直通过。现在 `.gt-chip` 及其子元素显式设置 `-moz-window-dragging: no-drag`，真实单击可直达页面；标签栏空白处仍可拖动窗口。
- 顺带修正胶囊的 `aria-expanded` 语义（展开时为 `true`、折叠时为 `false`）。

### Tests

- 冒烟新增 `collapse.mouse_sequence`：通过 `nsIDOMWindowUtils.sendMouseEvent` 发出完整 pointerdown / mousedown / pointerup / mouseup / click 序列，并断言胶囊的 `-moz-window-dragging` 计算值为 `no-drag`、胶囊 / 侧边栏标题 / 折叠提示单击均可折叠与展开；新增单测锁定该 CSS 回归。两平台实机冒烟全部通过。
- 在隔离 profile 用 Windows `WM_NCHITTEST` 实测：修复前胶囊中心返回 `HTCAPTION (2)`，修复后返回 `HTCLIENT (1)`，标签栏空白处仍为 `HTCAPTION (2)`。

### Notes

- 版本升至 `0.1.1`。安装后请**完全退出并重启 Zotero**再验证；Zotero 的 profile 启动缓存可能在热安装 / 覆盖 XPI 后继续提供旧版插件脚本（本次排查中复现，清掉 `startupCache` 或完整重启后新代码才生效）。

## [0.1.0] - 2026-12-22

### Added

- **M1 MVP 内核**：`EventBus`（观察者 + 可取消 / 可改写 / 带超时的拦截器）、`Registry`（按 owner 归属的贡献点）、`ServiceContainer`、`StateStore`（单写者、原子写、`.bak` 备份、重试与降级模式、命名空间迁移）、`CommandBus`（opId / 审计 / 事件）、`AuditLog`、`FeatureManager`（运行时启停、依赖拓扑、失败回滚）、`L10nService`（插件 FTL + 内置回退文案）。
- **核心领域与端口**：`Group` / `TabBinding` / `TabDescriptor` / `TabHint` / `StateFile`、`TabPort`、`StatePersistencePort`、`PrefsPort`；`ZoteroTabAdapter`（`data-id` 定位、多窗口 id 分配、多占位符 CSS 隐藏）、`JsonFileStore`（`state.json` / `state.bak.json` / `snapshots/`）、`ZoteroPrefsPort`。
- **功能模块**：
  - `groups-core`：分组创建 / 重命名 / 配色 / 排序 / 删除、标签入组与移出、整组关闭与关闭其他、聚焦分组、撤销关闭 / 删除、跨重启对账（hint → tabId → 指纹匹配，孤儿绑定标记）。
  - `group-collapse`：可选折叠模块，模式 `auto`（默认）/ `native` / `panel` / `off`；原生折叠用隐藏样式 + 104px 占位标签承载折叠胶囊，失败自动降级为仅面板折叠并提示；关闭模块即恢复全部隐藏标签。
  - `group-lock`：通过 `group:beforeClose` / `group:beforeDelete` / `tab:beforeUnbind` / `tab:beforeBind` 拦截器保护已锁定分组，关闭模块即解除限制。
  - `diagnostics`：面板诊断区（环境、能力、状态、功能模块、贡献点、最近日志与操作）+ `diagnostics.export` 诊断包导出到 `<数据目录>/group-tab/diagnostics/`。
  - `core-ui`：标签选择 / 关闭 / 多选批量关闭、面板尺寸、模块启停、悬停预览开关、打开工具中心 / 设置、刷新等应用级命令。
  - `settings-pane`：把插件配置迁入 Zotero「设置」窗口（`Zotero.PreferencePanes` 注册独立窗格）：侧边栏位置 / 显示、悬停预览开关、20 个功能模块启停与各自设置（折叠模式、工作区默认打开方式、快照保留数 / 间隔、批量打开阈值、快捷键开关等），以及诊断包导出、数据 / 日志目录与版本信息；通过 `Zotero.GroupTab.preferences` 桥接脚本与内核。
  - `tab-menu`：原生标签右键菜单（`Zotero.MenuManager` `main/tab`）：加入分组（动态子菜单列出分组 + 「新建分组…」，当前分组 / 已锁定分组禁用并带后缀提示）、用此标签新建分组、移出分组；**支持多选**：Ctrl/Shift 多选后菜单标题显示数量，操作应用到全部选中标签（批量绑定 / 批量移出 / 一次新建分组），锁定分组整体拦截不产生部分修改；固定标签（文库标签）不显示分组项；停用模块即反注册菜单。
- **原生菜单适配器**：`ZoteroNativeMenuAdapter`（`infrastructure/zotero/zotero-menu-adapter.ts`）统一封装 `MenuManager` 的注册 / 反注册、子菜单动态填充、`_key` / `_mainKey` 与 FTL 本地化；内核以 `nativeMenu` 服务提供给各功能，其他功能可自行注册自己的 `main/tab` 菜单。
  - `recovery-center`：快照（手动 / 自动 / 打开前 / 恢复前 / 关闭时，可设保留数）、基于 `session.json` 标记的崩溃检测与提示、恢复中心面板（搜索、快照恢复、关闭 / 删除分组与已打开工作区的选择性恢复）；快照恢复只回滚 `core`（分组 / 绑定 / 布局），缺失的条目标签会按描述重新打开并绑定；提供 `snapshots` 服务供其他功能在打开工作区前做快照。
  - `workspaces`：把当前窗口分组保存为工作区；打开时弹窗选择「替换当前分组标签 / 追加到当前窗口」并可记住选择（也可在面板设置默认方式），打开前自动快照，缺失条目汇总提示；支持更新、重命名、删除、导出 JSON 到 `<数据目录>/group-tab/workspaces/`、导入 JSON（重名自动加序号）。
  - `reading-queue`：按 Zotero 条目保存「待读 / 在读 / 已读」状态（跨标签、跨工作区共享），分组卡片显示进度条与「下一项」跳转，全局队列面板支持加入当前标签、切换状态、移除与下一项（优先跳到「在读」）。
  - `group-sort`：按标题 / 年份 / 添加时间 / 阅读状态一次性排序分组内标签（面板分组卡片内下拉、分组右键菜单、`group.sort` 命令）；锁定分组由 `group:beforeReorder` 拦截器阻止；提供 `groupSort` 服务。
  - `duplicate-tabs`：检测同一窗口内指向同一条目的重复标签，提供保留一个 / 移入同组 / 全部保留（本窗口忽略）；锁定分组内的重复标签会被跳过并提示；提供 `duplicates` 服务。
  - `batch-open`：从选中条目或当前收藏夹批量打开 PDF / 笔记到新分组；超过阈值（默认 20）先弹窗确认，显示进度、可取消，跳过无附件 / 不支持 / 打开失败的条目并汇总；提供 `batchOpen` 服务。
  - `quick-switcher` + `group-hotkeys`：`Ctrl/Cmd+K` 命令面板，搜索标签、分组、命令（`palette: true` 的可选命令）以及通过 `palette` 服务注册的提供者（工作区已接入）；`Alt+1…9` 跳到对应分组、`Ctrl+Shift+←/→` 切换分组，可在面板中开关。
  - `rules`：规则引擎。条件字段 10 种（收藏夹 / 标签 / 条目类型 / 作者 / 年份 / 期刊 / 标题 / 标签页类型 / 是否有批注 / 阅读状态），操作符 11 种（是 / 不是 / 包含 / 不包含 / 正则 / 大于 / 小于 / 属于 / 不属于 / 存在 / 不存在），条件组 `all / any` 与嵌套组 + 逐条件 `not`（API / JSON）；规则支持优先级、启停、目标分组、动作「自动入组 / 仅建议」；新标签出现（防抖 300ms）时自动评估并绑定匹配的自动规则（锁定分组由 `group-lock` 拦截）；面板表单可新建规则（多条条件 + 字段自适应值控件），列表支持启停 / 上移下移 / 删除；命令 `rules.create / update / toggle / delete / move / export / import`；提供 `rules` 服务。
  - `organize-wizard`：扫描未分组标签并按规则优先级给出建议（干跑预览，不修改状态），面板可勾选部分或全部应用；锁定分组的建议会被跳过并提示；命令 `wizard.preview / wizard.apply`；提供 `organizeWizard` 服务；依赖 `rules`（停用规则时级联停用）。
  - `focus-mode`：专注模式（每窗口只显示当前分组标签与固定标签，隐藏其他分组标签与覆盖层胶囊 / 色带；独立样式元素 `grouptab-focus-<windowId>`，与折叠样式互不覆盖）与课题切换（从面板切换到任意工作区：替换模式关闭当前分组标签后打开，或追加模式保留当前标签；切换后自动聚焦新分组）；分组卡片聚焦按钮、分组右键菜单、`focus.enter / exit / toggle / switchWorkspace` 命令；提供 `focusMode` 服务。
  - `group-notes`：给分组绑定一条 Zotero 笔记作为课题主页（`ext['group-notes']`）；支持绑定当前笔记标签、新建课题笔记（写入 Zotero 笔记库并绑定）、打开笔记（复用已打开的笔记标签或新开标签并选中）、解除绑定；在分组卡片（侧栏）展示；删除分组只移除绑定、不删除笔记；命令 `groupNotes.bind / create / unbind / open`；提供 `groupNotes` 服务。
  - `collection-sync`：分组与 Zotero 收藏夹关联（`ext['collection-sync']`）；打开属于已关联收藏夹的条目标签时自动归入对应分组（锁定分组跳过）；从分组写入收藏夹仅在用户确认后执行（新建收藏夹或向已关联收藏夹补充条目，适配器在数据库事务中执行、失败回滚，未确认时不改动收藏夹）；分组卡片内「关联当前收藏夹 / 创建收藏夹 / 写入收藏夹 / 解除关联」与确认弹窗；命令 `collectionSync.link / unlink / list / pushGroup`；提供 `collectionSync` 服务。
- **端口与内核扩展**：`TabPort.openTab`（按条目打开 reader / note 标签并等待新标签）、只读 `ItemPort` / `ZoteroItemAdapter` 与 `LibraryPort` / `ZoteroLibraryAdapter`（当前选择、当前收藏夹、条目到可打开 PDF/笔记的解析）、`ItemPort.getFacts`（条目类型 / 作者 / 年份 / 期刊 / 标签 / 收藏夹 / 是否有批注，供规则与后续功能使用）、`LibraryPort` 扩展（收藏夹信息 / 顶层条目解析 / 事务内创建收藏夹与补充条目 / 创建 Zotero 笔记）、`EventBus.emitAsync`（串行等待观察者，用于 `app:shutdown` 关闭前快照与清理标记）、通用窗口内选择弹窗 `ui/modal.ts`、内核级 `PaletteRegistry`（`palette` 服务，功能可注册搜索提供者）、`GroupService.reorderGroupMembers` + `group:beforeReorder`（`group-lock` 同步拦截）、`CommandContribution.palette` 标记。
- **界面（2026-12-22 UI 打磨）**：
  - **侧边栏重做为垂直标签栏**：分组卡片可折叠（折叠状态与 `group-collapse` 同步，折叠后只保留标题行）、标签行（类型图标 / 标题 / 阅读状态点 / 悬停关闭）、未分组与固定分区、搜索过滤、空状态、拖拽入组与组内拖拽排序、多选高亮；`Ctrl/Shift` 多选原生标签与侧边栏行，出现多选操作条（加入分组下拉、新建分组、移出、关闭、清除）。
  - **设置迁入 Zotero 设置**：新增 `settings-pane` 模块注册设置窗格，侧边栏不再堆叠模块开关与配置表单；分组级功能（课题笔记、收藏夹联动、排序）的未绑定 / 未关联状态不再占用侧边栏，操作放入分组右键菜单，已绑定 / 已关联时以紧凑行展示。
  - **工具中心（Hub）**：工作区、阅读队列、规则、整理向导、专注模式、批量打开、重复标签、恢复中心、诊断等交互面板移入模态工具中心（`hub.panels` 插槽，开放窗口：新功能可注册自己的页签），侧边栏保持专注。
  - **悬停预览**：在侧边栏标签或原生标签栏悬停显示预览卡片（标题、类型、分组、作者 / 年份 / 期刊、标签、阅读状态），可在设置中开关；数据经只读端口与服务获取，缓存 60s。
  - **视觉与交互（第二轮打磨，Chrome 风格）**：原生分组标签直接填充分组颜色（非选中 86% 混色 / 选中全色 + 对比文字，不再叠加半透明色带）；分组胶囊为实心圆角胶囊，宽度随名称自适应，折叠时占位宽度 132px；**单击胶囊任意位置即折叠 / 展开**（移除内部独立箭头按钮，单击不再需要双击）；侧边栏分组标题增加常显「⋯」菜单按钮，分组卡片带轻微分组色底；分组级功能未启用时保持简洁。
  - **实时悬停预览**：预览卡片显示标签内容的**实时缩略图**（reader `<browser>` / note 编辑器 `<iframe>`，通过 `browsingContext.currentWindowGlobal.drawSnapshot` 捕获，约每 0.9s 刷新，60s 缓存条目元数据），完整换行显示标题（不再截断）、作者、年份 / 期刊、标签、分组与阅读状态；显示预览时自动隐藏 Zotero 原生标签 title 提示与侧边栏标签 title，避免重复信息；仍可在设置中开关。
  - **原生标签右键菜单修复与增强**：修复「加入分组」子菜单在真实鼠标悬停 / 点击下完全不弹出的问题（根因：MenuManager 创建的空 `<menupopup>` 在 Firefox 中不打开，且动态 `<menu>` 上的 Fluent `data-l10n-id` 会干扰子菜单；适配器在 `updateMenuPopup` 后预填原生子菜单项并改用 `data-gt-menu-id` + 预翻译 label）；子菜单按 Chrome 顺序先列「新建分组…」再列分组，当前分组可点击（聚焦分组），锁定分组禁用；新增「折叠 / 展开分组」「聚焦分组」「关闭选中的 N 个标签」菜单项，多选时批量生效；真实鼠标点击验证 `group.create` / `group.unbindTab` 审计落盘。
  - **第三轮打磨（2026-12-22，实机反馈修复）**：
    - **图标不再依赖外部 PNG**：品牌图标以 base64 data URL 内嵌到脚本（`src/ui/brand.ts`），侧边栏头部、工具中心标题与 Zotero 设置窗格的导航图标全部改用内嵌图标，修复图标空白 / 显示不全。
    - **设置窗格彻底内联**：`settings-pane` 把 XHTML / CSS / 脚本以 data URL 注册到 `Zotero.PreferencePanes`（构建时由 `virtual:pane-assets` 注入编译后的脚本文本），不再依赖 XPI 内额外资源文件能否从 jar 读取；设置脚本顶层与渲染均加异常兜底，避免 `loadSubScript` 抛错导致点击 Group Tab 仍显示上一个插件的内容。
    - **侧边栏折叠去重与单击**：折叠分组的「N tabs hidden」提示不再带第二个三角箭头（纯文字，点击仍可展开）；分组标题与整行头部单击即折叠 / 展开（Chrome 风格，双击标题仍重命名）；折叠时隐藏分组附加行（课题笔记 / 收藏夹 / 阅读进度）。
    - **修复「需要双击」的根因**：折叠切换一律从实时状态读取当前 collapsed，不再使用渲染时捕获的旧值；`GroupLayer` 复用胶囊 DOM（不因刷新重建）、在 pointerdown 即响应并吞掉后续 click、同样读取实时状态；原生胶囊与侧边栏之间快速切换操作不再出现无效点击。
  - **性能与细节**：全套内联 SVG 图标替换 emoji；样式改用 Zotero 主题变量（自动适配深浅色），重写侧边栏 / 弹窗 / 工具中心 / 设置窗格 / 预览 / 命令面板样式；多选即时刷新、侧边栏按结构签名差量更新（仅选中变化时原地更新）、标签栏 DOM 变化只刷新覆盖层几何，避免整面板重建造成的迟缓与输入焦点丢失；移除侧边栏标签 title 属性避免与预览重复。
  - 原生标签栏覆盖层（彩色分组带 + 可点击胶囊，不向 React 树插入节点）、插件自有右键菜单（分组 / 标签）、Toast。
- **中英文文案**：`src/locale/messages.ts` 与 `addon/locale/{en-US,zh-CN}/grouptab.ftl`（397 条，带同步单测）。
- **图标**：替换为新的 Group Tab 图标（48px / 96px）。
- **测试**：内核、状态存储、命令总线、功能模块（基于内存伪 `TabPort` / `ItemPort` / `LibraryPort` / `FakeMenuManager` 的端到端流程）、规则求值与整理向导、专注模式 / 课题笔记 / 收藏夹联动、多选与批量锁定拦截、`SelectionStore`、`PreferencesBridge`、FTL 同步单测，共 59 项（11 个文件）；实机冒烟自检（隐藏 pref `extensions.grouptab.m1.selfTest`，34 步，含胶囊单击折叠、标题 / 提示单击折叠、无第二个箭头、内嵌图标渲染、设置窗格 data URL 加载、实时预览缩略图（笔记 + PDF 阅读器）、分组菜单、真实右键子菜单命令）。

### Changed

- 版本号升至 `0.1.0`；`bootstrap.js` 改为加载新的内核入口 `Zotero.GroupTab`。
- `TabPort.hideTabs` 支持多个占位标签，标签类型解析改为按 `-` 分割首段（兼容 `note-loading` 等加载态）。
- 撤销关闭改为单次 `Zotero_Tabs.undoClose()` 后轮询等待全部标签恢复（与 Zotero 历史条目语义一致）。
- `GroupService.bindTab` 在移出旧分组前先触发 `tab:beforeBind` 拦截，避免移入锁定分组时先把标签从原分组解绑；新增 `bindTabs` / `unbindTabs` 批量操作与 `group.create {tabIds}`，锁定分组时整体拦截、不产生部分修改。
- `ZoteroPreferencePaneAdapter`（`preferencePane` 服务）与 `PreferencesBridge`（`preferences` 服务 / `Zotero.GroupTab.preferences`）；`SelectionStore` 作为内核 `selection` 服务；`SlotId` 新增 `hub.panels`（贡献可带 `title` / `icon`）；`UiContext` 新增 `openHub` / `openSettings`。
- 构建产出第二个入口 `addon/content/preferences.js`（设置窗格脚本），XPI 现含 11 个文件（`content/preferences.{xhtml,css,js}`）。构建脚本先编译设置脚本，再通过 `virtual:pane-assets` 把 XHTML / CSS / 脚本文本注入主包；`settings-pane` 用 data URL 注册窗格与内嵌导航图标。

### Fixed

- 折叠胶囊在窗口失焦 / 后台时因 `requestAnimationFrame` 被节流而不刷新：刷新改为 rAF 与定时器竞速。
- 标签在加载态（如 `note-loading`）被误判为 library 类型，导致撤销后无法重新绑定。
- 主窗口为 XHTML 文档，`element.tagName` 为小写：旧侧边栏用大写 `INPUT / TEXTAREA / SELECT` 判断编辑态，导致每次刷新都重建面板、输入框失焦；已改为忽略大小写判断，并配合结构签名差量更新消除操作迟缓。
- 工具中心里的 `<details>` 面板在 XHTML 文档下因大小写判断未展开而显示空白；已统一按小写 `tagName` 处理并显式写入 `open` 属性。
- 多选操作条按钮读取渲染时的选中集合，快速操作可能用到过期选择；改为点击时读取最新选择，且选择变化即时刷新界面。
- 折叠切换处理器捕获渲染时的 `collapsed`，当侧边栏异步刷新尚未完成时点击会发出无效切换（原生胶囊与侧边栏交叉快速点击时表现为「要点两次」）；改为每次点击读取实时状态，`GroupLayer` 复用胶囊 DOM 并在 pointerdown 响应。
- 设置窗格若 XPI 内资源文件读取失败会使 Zotero `_loadPane` 拒绝、停留在上一个插件窗格；现改为 data URL 内联全部窗格资源并加脚本异常兜底。

### Notes

- 在隔离 profile 通过 Zotero **9.0.3** 与 **10.0.11** 实机冒烟：34 项步骤全部通过（面板 / 覆盖层挂载、分组标签直接着色且无叠加色带、工具中心 9 个页签与内容渲染、真实 Zotero 设置窗口中的 Group Tab 窗格渲染（4 个区块 / 23 个开关 / 3 个下拉）、侧边栏与原生标签悬停预览（含实时缩略图 340×263、原生 tooltip 抑制与恢复、开关）、原生标签 Shift/Ctrl 多选与多选操作条（新建分组 / 加入分组）、胶囊单击折叠 / 展开、侧边栏同步折叠、分组「⋯」菜单 17 项、建组与入组、真实原生标签右键菜单与子菜单命令（新建分组、真实鼠标点击验证）、原生折叠与展开、锁定拦截、整组关闭、撤销恢复、阅读队列、工作区保存 / 替换打开 / 追加 / 导出导入、快照与历史恢复、分组排序、重复标签检测与保留一个、选中条目批量打开、快捷键与命令面板、规则与向导、专注模式与工作区切换、课题笔记、收藏夹关联 / 确认后写入与创建收藏夹、模块停用 / 重启用、诊断导出、状态落盘、退出前快照与清理标记），日志无 warn/error，路径已脱敏；并在隔离 profile 中人工截图确认侧边栏、工具中心、设置窗格、分组着色标签、实时预览与真实右键子菜单外观。
- M4（公开扩展 API、同步适配器、共享工作区、Zotero 7 兼容层与 AI 参考扩展）按用户 2026-12-22 决定**暂缓**，先完成 UI 打磨；M4 仍然要做，作为下一步。
- 仍未做：多窗口 / 禁用卸载 / 深浅主题的 GUI 手工确认。

## [Unreleased]

### Added

- M0 技术验证骨架：TypeScript + esbuild 构建、bootstrapped `addon/`（manifest、bootstrap、prefs、图标）、带脱敏的 NDJSON 文件日志、只读探测 `Zotero_Tabs` 与标签栏 DOM 并写入 `<数据目录>/group-tab/m0-probe.json`。
- 日志格式 / 脱敏与探测摘要单测；`npm run check` 与 `npm run pack`（生成 XPI）。
- 项目规划与架构讨论稿（2026-12-21）：产品计划、整体架构、扩展模型、路线图与 ADR、开发日志。
- 确立 Feature 模块契约、贡献点 / UI 插槽 / 事件钩子三类扩展机制与三层日志方案。
- 新增中文 README（`README.zh-CN.md`）；`README.md` 改为英文主文档并索引到中文文档。
- 新增 `LICENSE`（GPL-3.0 完整文本）。

### Changed

- 首批目标版本改为 **Zotero 9.0 + 10.0.x**；Zotero 7 后期通过兼容层逐步放宽。
- 折叠改为独立可选功能模块 `group-collapse`，支持 native / panel / auto / off 四种模式，可整体关闭；**默认 `auto` 自动降级**。
- 明确 v1 只做本地存储 + 导入导出；发布路线为先 GitHub、稳定后插件市场；仓库许可证为 **GPL-3.0**。
- 功能扩展（2026-12-21 商讨确认）：M1 锁定分组；M2 阅读队列与状态、批量打开文献、重复标签整理、组内自动排序、恢复中心、组号快捷键；M3 一键整理向导、课题切换 / 专注模式、分组课题笔记、收藏夹双向联动；M4 后 AI 辅助整理作为第三方参考扩展。
- 分组面板停靠位置确认：可配置左侧 / 右侧 / 底部，默认右侧。

### Notes

- M0 骨架已可构建与打包，并在隔离 profile 通过 Zotero **9.0.3 / 10.0.8 / 10.0.11** 实机验证（日志落盘、探测、`tab.data` 跨重启、CSS 折叠隐藏、徽标清理）；尚未发布可安装的正式版本。
- 实机确认：标签栏稳定属性为 `data-id`（非 `data-tab-id`）；首标签在 `.pinned-tabs` 中有一份隐藏克隆；`Zotero_Tabs.windowID` 与 `setPinned / unpin` 等 API 在当前 9/10 中不存在，适配器需按能力探测降级。
