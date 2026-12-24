<div align="center">
  <img src="docs/assets/icon.png" width="96" height="96" alt="Group Tab 图标">
  <h1>Group Tab for Zotero</h1>
  <p><strong>给 Zotero 的标签分组与研究工作区。</strong><br>
  按课题整理 PDF、笔记和文库视图；把一组标签折叠成一枚胶囊；保存完整的研究现场，随时回来继续。</p>
  <p>
    <a href="https://github.com/Michael-Jinrong-Luo/ZoteroGroupTab/releases/latest"><img src="https://img.shields.io/github/v/release/Michael-Jinrong-Luo/ZoteroGroupTab?style=flat-square&label=release&color=3b73d9&logo=github" alt="最新版本"></a>
    <img src="https://img.shields.io/badge/Zotero-9%20%2F%2010-1f9388?style=flat-square&logo=zotero&logoColor=white" alt="支持 Zotero 9.x 与 10.0.x">
    <a href="LICENSE"><img src="https://img.shields.io/github/license/Michael-Jinrong-Luo/ZoteroGroupTab?style=flat-square&color=d97a2b" alt="许可证：GPL-3.0"></a>
    <img src="https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
    <img src="https://img.shields.io/badge/local--first-data-3f8f4f?style=flat-square" alt="本地优先">
    <a href="https://zotero-chinese.com/plugins/Michael-Jinrong-Luo/ZoteroGroupTab"><img src="https://zotero-chinese.com/badges/listed.svg" alt="已收录于 Zotero 中文社区"></a>
    <a href="README.md"><img src="https://img.shields.io/badge/docs-English%20%7C%20%E4%B8%AD%E6%96%87-3f8f4f?style=flat-square" alt="文档语言"></a>
  </p>
  <p>
    <a href="#截图">截图</a> ·
    <a href="#安装">安装</a> ·
    <a href="#功能导览">功能</a> ·
    <a href="#文档">文档</a> ·
    <a href="README.md">English</a>
  </p>
</div>

---

## 截图

![Group Tab 工作区：彩色标签分组、PDF 阅读器与 Group Tab 侧边栏](docs/assets/screenshots/workspace.png)

<p align="center"><sub>真实的 Zotero 窗口：四个彩色分组、原生分组色标签，以及 Group Tab 侧边栏。截图默认使用合成演示文库；折叠分组、原生标签多选与大图预览三张来自真实文库。</sub></p>

### 菜单栏里的折叠分组

![多个折叠分组排列在 Zotero 菜单栏中，溢出胶囊打开分组选择器](docs/assets/screenshots/collapsed-groups.png)

<p align="center"><sub>折叠后的分组离开标签栏，排在 Help 右侧。空间不足时，<code>⋯ N</code> 胶囊会打开选择器，列出被收纳的分组。</sub></p>

### 悬停实时预览

![悬停预览显示笔记实时缩略图、标题、分组与标签](docs/assets/screenshots/hover-preview.png)

<p align="center"><sub>把鼠标停在标签或侧边栏条目上，即可看到实时画面缩略图、完整标题、所属分组、标签和阅读状态——无需切换标签。</sub></p>

### 按住 Tab 查看实时大图预览

![在 Zotero 上方显示 PDF 当前页面的高清大图预览，悬停标签即可打开](docs/assets/screenshots/large-preview.png)

<p align="center"><sub>悬停预览出现时，按住 <strong>Tab</strong>（可配置，例如 <code>Tab+A</code>）即可放大查看当前 PDF 页面或笔记内容，无需切换标签；松开回到小图预览。</sub></p>

### Ctrl / Shift 多选 Zotero 原生标签页

![在 Zotero 原生标签栏上用 Ctrl/Shift 多选，侧边栏显示多选操作条](docs/assets/screenshots/multi-select.png)

<p align="center"><sub>多选直接作用于 <strong>Zotero 原生标签栏</strong>，并不局限于 Group Tab 侧边栏。选中的原生标签会描边高亮，并出现操作条，可把所选标签加入分组、新建分组、移出分组或一起关闭。</sub></p>

![Zotero 原生标签页被蓝色描边选中，同时显示悬停预览](docs/assets/screenshots/native-tab-multiselect.png)

<p align="center"><sub>Ctrl/Cmd + 点击可切换单个普通标签页；Shift + 点击可选择连续区间。建立多选时，悬停预览仍然可用。</sub></p>

### 一个工具中心，收拢工作区与研究工具

![Group Tab 工具中心，当前打开“工作区”面板](docs/assets/screenshots/tools-hub.png)

<p align="center"><sub>保存与恢复工作区、管理只读共享工作区，并从同一处进入阅读队列、规则、归档、恢复中心、诊断等工具。</sub></p>

### 设置就在 Zotero 里

![Zotero 设置中的 Group Tab 设置窗格](docs/assets/screenshots/settings.png)

<p align="center"><sub>全部配置位于 <strong>Zotero 设置 → Group Tab</strong>：侧边栏布局、悬停预览与大图预览快捷键，以及每个功能模块的独立开关。</sub></p>

---

## 为什么是 Group Tab？

Zotero 已经把 PDF、笔记和文库视图放在触手可及的标签页里。Group Tab 补上的是另一层：**研究项目**。

- 按论文、章节、课程或研究问题**给相关标签分组**。
- 把一组标签**折叠成一枚胶囊**，单击即可展开。
- 在打开之前，通过**实时悬停预览**看清标签里是什么；按住 Tab 可展开为清晰大图。
- 用 **Ctrl/Cmd 和 Shift 在原生标签栏上多选**普通标签页，然后一起分组或关闭。
- 把整个工作上下文保存为**工作区**，之后再恢复。
- 让**规则和收藏夹**在你阅读时自动整理新标签。

它本地优先、不复制标签内容，也从不写入 `zotero.sqlite`。

## 功能导览

### 标签与分组

- 创建、重命名、换色、排序、锁定、折叠、聚焦、关闭、归档和恢复分组。
- Zotero 原生标签直接使用分组色；分组胶囊位于标签栏，折叠后移到菜单栏 **Help** 右侧。
- 折叠模式支持 `auto`（默认）、`native`、`panel` 和 `off`；原生隐藏不可用时自动降级为仅在面板内折叠。
- 按住 **Alt** 点击折叠的分组，只展开该组并折叠其他组。折叠分组溢出的 **⋯ N** 选择器同样支持右键打开分组菜单，以及 **Alt + 点击**只展开所选项。
- **Ctrl/Cmd + 点击**切换原生标签页的多选状态；**Shift + 点击**选择连续区间。多选操作条提供**加入分组**、**新建分组**、**移出**和**关闭**；侧边栏也支持同样的多选方式。
- 原生标签右键菜单新增**加入分组**、**用此标签新建分组**、**移出分组**、**折叠 / 展开分组**、**聚焦分组**和**关闭选中的标签**；多选时同样可用。
- 支持撤销关闭 / 删除分组，并在重启后核对标签绑定。

### 阅读与研究

- **悬停实时预览**：显示 reader 或 note 的实时画面缩略图，以及完整标题、作者 / 年份 / 期刊、标签、分组和阅读状态；可开关，并会隐藏 Zotero 原生重复提示。小图预览显示时，按住 **Tab**（可在**设置 → Group Tab → 通用 → 大图预览快捷键**中更改，例如 `Tab+A`）可直接查看当前 PDF 页面或笔记当前位置的清晰大图，无需切换或打开标签；松开即回到小图预览并释放大图占用的内存。空白截图会自动重试（包括后台 / 被唤醒的 reader 标签），不再显示空白缩略图。
- **垂直标签栏侧边栏**：分组卡片可折叠、搜索过滤、拖拽入组与组内排序、未分组 / 固定分区、阅读状态点和分组进度。
- **阅读队列**：按条目的「待读 → 在读 → 已读」状态跨标签、跨工作区共享；提供分组进度和「下一项未读」跳转。
- **课题笔记**：把一条 Zotero 笔记绑定为分组主页；删除分组只解除绑定。
- **收藏夹联动**：分组可关联 Zotero 收藏夹，匹配条目自动入组；把分组写回收藏夹前会先确认，失败则回滚。
- **专注模式**：只显示当前分组的标签和固定标签。
- **批量打开**：从选中条目或收藏夹批量打开到新分组；超过阈值（默认 20）时先确认。
- **重复标签检测**：保留一个、移入同组，或全部保留。

### 工作区、历史与安全

- 把当前窗口的分组保存为**工作区**；打开时可选择替换或追加，并在打开前自动快照、提示缺失条目。
- 支持更新、重命名、删除工作区，以及 JSON 导出 / 导入。
- 支持导出和导入**只读共享工作区**；只读包保留标记，不能从当前窗口更新。
- 可选的**目录式工作区同步**使用你已有的同步文件夹（Dropbox、OneDrive、Nextcloud 等），提供三方合并、带 revision 的删除墓碑和明确的冲突选择；不需要托管账号或服务。
- **恢复中心**保留手动、自动、打开前、恢复前和关闭时快照，检测崩溃标记，并恢复最近关闭 / 删除的分组和已打开的工作区。
- **归档**保存分组元数据与成员描述，支持归档备注和搜索，恢复时沿用原 id 以及课题笔记 / 收藏夹关联。
- **分组锁定**保护分组不被关闭、删除、移入 / 移出或排序。数据保存在本地 JSON 状态文件中，带原子写、备份和迁移。

### 查找、自动化与扩展

- **命令面板**（`Ctrl/Cmd+K`）搜索标签、分组、命令与工作区。
- **分组快捷键**：`Alt+1…9` 跳转分组，`Ctrl+Shift+←/→` 切换分组；均可在设置中开关。
- **规则引擎**：10 种条件字段、11 种操作符、all/any 条件组、嵌套组与逐条件取反；可自动入组或仅建议。
- **整理向导**：预览未分组标签的规则建议，应用部分或全部建议。
- **排序**：按标题、年份、添加时间或阅读状态整理分组内标签。
- **公开扩展 API**（`Zotero.GroupTab.api`，版本 1）：带作用域的命令、菜单、插槽、命令面板提供者、设置区块和事件。详见 [API 指南](docs/m4-public-api.md) 与 [AI 整理参考扩展](examples/ai-organizer/README.md)。
- **诊断**导出环境、能力、状态摘要、模块状态和最近日志 / 审计记录。运行日志为 NDJSON，支持轮转与脱敏；审计日志记录用户可见操作。

### 为 Zotero 而设计

- 界面支持 English 与简体中文。
- 跟随 Zotero 主题变量自动适配深浅色。
- 设置窗格、工具中心和首次使用指南都融入 Zotero 现有窗口。
- 不内置网络服务、遥测或 AI 密钥。可选的 AI 整理是独立示例扩展，只在你配置端点后才会联网。

## 安装

**要求：** Zotero **9.x** 或 **10.0.x**。不支持 Zotero 7。

1. 从 [GitHub Releases](https://github.com/Michael-Jinrong-Luo/ZoteroGroupTab/releases/latest) 下载最新的 `grouptab-*.xpi`。
2. 在 Zotero 中打开 **工具 → 插件**（Tools → Plugins）。
3. 点击右上角齿轮，选择 **从文件安装插件…**（不同 Zotero 版本的措辞可能略有差异）。
4. 选择下载的 `.xpi` 并确认。
5. 按提示重启 Zotero。如果升级没有生效，请完全退出后重新打开。

升级时，直接用新的 `.xpi` 覆盖安装并重启。卸载时，在插件窗口中移除 Group Tab。

## 快速上手

1. 在 Zotero 中打开几篇 PDF 或笔记。
2. 右键原生标签选择**用此标签新建分组**，或在侧边栏把标签拖到分组上。
3. 点击分组胶囊或侧边栏分组标题即可折叠 / 展开；按住 **Alt** 再点击，只展开该组。
4. **Ctrl/Cmd + 点击**原生标签页可逐个切换选择，**Shift + 点击**可选择连续区间；用操作条新建分组、加入分组、移出或一起关闭。
5. 悬停标签可预览内容；小图预览出现时按住 **Tab** 可查看当前内容的清晰大图，无需打开标签（快捷键可更改）。点击侧边栏头部的工具中心入口，可保存工作区、查看阅读队列、创建规则或恢复快照。

## 兼容性与数据

| 项目 | 说明 |
| --- | --- |
| Zotero 版本 | 9.x 与 10.0.x；已在 9.0.3 与 10.0.11 测试 |
| Zotero 7 | 不支持 |
| 界面语言 | English、简体中文 |
| 存储 | Zotero 数据目录下的本地 JSON 状态；不写入 `zotero.sqlite` |
| 同步 | JSON 导入导出、只读共享包、可选的目录同步；不提供托管同步服务 |
| 许可证 | GPL-3.0 |

当前版本：**v0.4.0**（2026 年 12 月）。M4 功能集已完成；现阶段重点是体验打磨、兼容性与真实环境验证。详见 [CHANGELOG](CHANGELOG.md)。

## 文档

| 文档 | 内容 |
| --- | --- |
| [产品规划](docs/01-product-plan.md) | 定位、与 Chrome Tab Groups 的对比、功能地图、MVP 边界 |
| [架构](docs/02-architecture.md) | 分层、模块目录、数据模型、Zotero 适配、持久化、日志、测试 |
| [扩展模型](docs/03-extension-model.md) | 功能契约、贡献点、UI 插槽、事件钩子、新增功能的标准步骤 |
| [路线图与决策](docs/04-roadmap-and-decisions.md) | 里程碑、验收标准、ADR、待定事项 |
| [公开 API](docs/m4-public-api.md) | `Zotero.GroupTab.api`、共享工作区、归档、目录同步与兼容性说明 |
| [CHANGELOG](CHANGELOG.md) | 面向用户的变化与发布说明 |
| [English README](README.md) | 英文主文档 |

## 开发

```bash
npm install
npm run check   # 类型检查 + 单元测试 + 构建
npm run pack    # 构建 XPI 到 dist/
```

源码位于 `src/`，Zotero 插件骨架位于 `addon/`，单元测试位于 `tests/`。扩展 API 见 [docs/m4-public-api.md](docs/m4-public-api.md)。

## 参与贡献

欢迎提交 issue 和 pull request。报告 bug 时，请尽量附上：

- Zotero 版本与操作系统
- 复现步骤
- 预期结果与实际结果
- 如有可能，附上 **Group Tab → 诊断** 导出的诊断包

较大的改动建议先开 issue 对齐范围。

## 许可证

[GPL-3.0](LICENSE)。你可以在 GNU General Public License v3.0 的条款下使用、修改和分发 Group Tab。

<div align="center"><sub>献给读很多标签页的人。</sub></div>
