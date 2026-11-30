# Chat Lens 实现说明

本文规定实现结构、数据模型、DOM 约束与验证要求；产品愿景见 [../DESIGN.md](../DESIGN.md)。
目标平台为 Foundry VTT V13，源码依据为 13.351（`client/applications/sidebar/tabs/chat.mjs`、`client/documents/chat-message.mjs`、`templates/sidebar/chat-message.hbs`）。

## 1. 原生聊天记录的约束

Chat Lens 只拥有呈现层。以下约束决定了“只加属性和子元素、不改列表结构”的做法：

| 约束 | 依据 | 实现规则 |
| --- | --- | --- |
| 日志按批渲染，并可能被裁剪 | `ChatLog#renderBatch` 从 `#lastId` 向前补批；midi-qol 的 `ChatLogMidi` 在滚动到底时把已渲染卡片裁剪到 `batchSize` | 计数、重复分组和“未载入”数量来自 `game.messages`，与已渲染卡片无关 |
| 删除依赖相邻卡片 | `#deleteMessage` 用 `li.nextElementSibling.dataset.messageId` 更新 `#lastId` | 不向 `.chat-log` 插入任何非消息元素；分段标签放在卡片内部 |
| 卡片会被整体替换 | `#rerenderMessage` 用新元素 `replaceWith` 旧卡片，只保留 `hidden` 与透明度 | 用 `MutationObserver` 观察 `.chat-log` 的子节点变化，重新装饰新卡片 |
| 卡片背景占用伪元素 | dnd5e 卡片的 `::before` 以绝对定位覆盖整张卡片，头部与正文用 `position: relative` 叠在其上 | 元信息行同样相对定位；分段标签使用独立元素，不占用伪元素 |
| 界面层默认穿透指针 | 右侧栏容器 `pointer-events: none`，可交互区域单独开启 | 筛选栏显式设置 `pointer-events: auto` |
| 停靠聊天侧栏存在穿透缝隙与滞后 `.overflowed` | `#sidebar-content.active-chat` 设置 `pointer-events: none`，Foundry 只在渲染/增删改时异步切换 `.chat-scroll.overflowed`，且未在激活、展开或本模组隐藏卡片时同步 | 展开的 `#sidebar-content.expanded #chat` 及其 `.chat-scroll` 开启 `pointer-events: auto`，配合 `overscroll-behavior: contain` 与 `overflow-anchor: none`，并在 `apply()`、`ResizeObserver` 与抽屉切换时同步 `.overflowed` |
| 停靠聊天标签右对齐并带上下内边距 | `#sidebar-content #chat` 使用 `align-items: flex-end; width: 100%; padding: 4px 0;` 以为左侧 RTL 滚动条预留空间 | `.chat-lens-bar` 显式设置 `align-self: stretch; width: 100%; box-sizing: border-box;`，并通过 `#sidebar-content #chat:has(> .chat-lens-bar)` 清除停靠栏顶部 `4px` 内边距 |
| 弹出窗口结构不同 | 弹出的 `ChatLog` 把 `.chat-scroll` 包在 `.window-content` 中 | 筛选栏插在 `.chat-scroll` 之前，而非应用根元素的直接子级 |
| 原生滚动顶部阈值会反复拉回 `scrollTop` | `ChatLog##onScrollLog` 在 `pct < 0.01` 时无论滑动方向或是否已全部渲染，都会在 `renderBatch().then()` 里把 `scrollTop` 重设为首个 `li.message`（可能已被本模组隐藏或带 `28px` 分段上边距）的 `offsetTop` | 仅在 `.chat-scroll` 滚动事件同步分发阶段拦截 `renderBatch` 返回空 thenable 阻止强制拉回，并在真正向上滚动且存在未载入匹配时跳过全隐藏批次、按首个可见卡片坐标差锚定 `scrollTop`；视图断开时还原原方法 |
| 应用委托点击 `data-action` | `ApplicationV2` 在根元素上分发 `[data-action]` 点击 | 本模组控件使用 `data-lens-*` 属性；重复计数按钮的点击在日志列表上处理并停止冒泡 |
| 提醒集中在一个公开方法 | `ChatLog#notify` 同时负责通知卡片、标签提示点和提示音 | 侧栏实例包装 `notify` 以跳过重复通知；与 `renderBatch` 滚动护栏同属仅限实例的最小范围拦截 |

## 2. 目录结构

```
projects/chat-lens/
  AGENTS.md  DESIGN.md  README.md  package.json
  docs/implementation.md
  module/
    module.json  README.md
    scripts/
      constants.mjs   模块 id、类别与可见范围枚举、图标、分段间隔
      record.mjs      纯逻辑：把一条消息描述为记录（类别、可见范围、签名、检索文本）
      lens.mjs        纯逻辑：筛选、分面计数、重复合并、分段
      format.mjs      绝对时间格式与 Foundry 语言代码到 BCP 47 的映射
      controller.mjs  ChatLens：视图状态、记录缓存、消息模型、重复通知判断
      view.mjs        LogView：筛选栏、卡片元信息、隐藏与分段、载入更早批次
      details.mjs     消息详情的行数据与对话框
      main.mjs        钩子、提醒拦截、右键菜单与调试 API
    styles/chat-lens.css
    lang/en.json  lang/cn.json
  tests/            record、lens 纯逻辑与 view 的 jsdom 夹具测试
  tools/            本地化与语法检查、打包
```

## 3. 领域术语

| 术语 | 含义 |
| --- | --- |
| 记录（record） | 一条对当前用户可见的消息的可观测事实，由 `describeMessage` 生成，按消息修改时间缓存 |
| 类别（kind） | `chat` 对话、`roll` 掷骰、`usage` 使用卡、`notice` 通知 |
| 可见范围（audience） | `public`、`gm`、`blind`、`self`、`whisper`，附收件人列表 |
| 签名（signature） | 通知的身份：显示名与规范化文本；只有通知拥有签名 |
| 重复组（repeat group） | 签名相同的通知，按时间排序，记录首次、最近与代表条目 |
| 合并（merge） | 重复组只显示最近一次出现；展开的组显示全部 |
| 视图状态（lens state） | 类别集合、`excludeNotice`（一键隐藏通知）、查询、可见范围筛选（`all`/`nonpublic`/`gm`/`blind`/`whisper`）、合并开关、已展开的签名；会话内有效，不持久化 |
| 模型（model） | 记录列表、索引、全量重复组与应用视图状态后的结果 |
| 分段（section） | 首条显示消息、跨日或间隔至少两小时之后的第一条消息 |

## 4. 分类规则

`classify` 按以下顺序判定，第一条命中即为结果：

1. 当前系统标记 `flags.<systemId>.messageType === "usage"`：使用卡。使用卡之后会附加攻击、伤害掷骰，因此先于掷骰判断。
2. 含有掷骰：掷骰。
3. 发言者关联角色或标记：对话。
4. 作者已不存在：通知。
5. 显式的 `speaker.alias` 与作者名不同：通知，例如 midi-qol、Dice So Nice! 以自己名义发出的消息。
6. 其余：对话。

只比较显式 `speaker.alias`：`ChatMessage#alias` 在没有别名时会回退到作者的指定角色，用它判断会把玩家的普通发言误判为通知。

可见范围的判断：没有收件人为公开；`blind` 为盲骰；收件人恰好是全部 GM 时为仅 GM，对应核心的 GM 掷骰和模组警告；只有作者本人时为仅自己；其余为私聊并列出收件人。写给某一位 GM 的私聊保持为具名私聊。

`isContentVisible` 为假的消息（他人的私密掷骰）只保留类别、作者与可见范围；正文、风味文字和掷骰结果不进入记录，搜索和详情因此不会泄露内容。

## 5. 视图与刷新

- `renderChatLog` 为侧栏和弹出窗口各建立一个 `LogView`；侧栏首次渲染时同时为通知栈建立只装饰的视图，并安装提醒拦截。`closeChatLog` 断开对应视图。
- 消息的创建、更新、删除使模型失效，并在下一帧刷新全部视图；用户的创建、更新、删除清空记录缓存，因为名称和 GM 名单会变化。
- `MutationObserver` 只观察 `.chat-log` 的 `childList`，在回调中同步装饰并应用可见性，新卡片不会先以未处理的样子闪现。本模组对卡片内部和属性的修改不会再次触发回调。
- 元信息行以“交互模式、类别、可见范围、收件人、显示名、时间、详情回调与重复组序位/状态”生成键，键不变时不重建。
- 筛选栏平时收起为单行命令条，抽屉开关仅维护当前视图局部状态；状态行与空状态引导条按需显示，不向 `.chat-log` 插入任何非消息元素。
- 卡片颜色与界面外壳颜色分离：筛选栏、分段线与详情弹窗随 Foundry 界面主题（深色默认 / `.theme-light`）切换；卡片内部元信息默认适配羊皮纸底色，在 `.theme-dark` 卡片容器下自动切换为暗底高对比配色。
- 筛选改变时视图滚动到底，显示最新匹配；“载入更早”调用应用的 `renderBatch`，直到最早的匹配消息渲染或连续 10 次（约 1 秒）没有进展，结束后滚动到顶部。
- 通知栈只装饰，不渲染交互按钮，不隐藏、不堆叠、不分段，也不显示时间和重复计数。

## 6. 公开调试 API

`game.modules.get("chat-lens").api` 在 `ready` 后提供。

当前已实现（v0.1.0）：

| 成员 | 用途 |
| --- | --- |
| `model()` | 当前模型：`list`、`records`、`index`、`repeats` 与 `lens` |
| `state` | 当前视图状态，只读使用 |
| `update(change)` | 以函数修改视图状态并刷新全部视图 |

规划中的扩展（低耦合协作，详见第 9 节）：

| 成员 | 用途 |
| --- | --- |
| `focusMessage(messageId)` | 定位并滚动到指定消息卡片且临时高亮；若被筛选或批加载隐藏则按策略处理或提示 |
| `openDetails(messageId)` | 打开指定消息的“消息详情”只读对话框（复用右键菜单实现） |

## 7. 测试要求

- 纯逻辑：分类顺序、可见范围的各分支、私密内容隐藏、检索文本、重复合并、分面计数、`excludeNotice` 与细分可见范围切换、活跃角标计数与重置、分段边界。
- 夹具：单行命令栏常态静默、抽屉展开与收起、元信息内容与卡片反选、重复堆叠与展开序位（含删除后刷新）、可见范围与通知屏蔽筛选、搜索清空按钮与 `Esc`、新卡片和替换卡片的装饰、全量计数与空状态引导条载入更早、无进展时停止、分段标签、通知栈非交互、弹出窗口结构、提醒判断、记录缓存，以及结构化详情检查器（含复制 ID 与 XSS 防护）。
- 实机：在隔离实例中观察侧栏、弹出窗口、通知栈和右键菜单；同时检查 GM 与玩家视角下私密掷骰的隐藏。

### 协作契约测试点（规划）

- 纯逻辑：`peerJumpActions`（或同等纯映射函数）在对端未启用或无 `api` 时返回空列表；`contentVisible` 为假的私密/盲骰消息绝不生成 `rule-lens` 跳转；`flagScopes` 仅含 `core` 或游戏系统 id 时不生成 `runtime-monitor` 跳转，含已知模组时按序生成并携带 `{ moduleId }`；`event-trace` 携带 `{ messageId }`。
- 夹具：`focusMessage(messageId)` 在已渲染卡片、需 `renderBatch` 补载的更早批次、被折叠重复组、被当前筛选隐藏（提示不破坏筛选 / 显式 `{ reveal: true }` 重置定位）及不存在或不可见消息各分支下的行为，以及高亮标记的清理；`openDetails(messageId)` 对可见与不可见消息的返回与展示；详情对话框底部按需按钮在 `DialogV2` `render` 回调下的点击绑定，且不向 `.chat-log` 插入任何非消息元素。
- 实机：单独启用 `chat-lens` 时界面与 v0.1.0 完全一致；与 `event-trace`、`rule-lens`、`runtime-monitor` 同时启用时，验证从消息详情跳转对端与从对端调用 `focusMessage` / `openDetails`（覆盖侧栏、弹出聊天窗口、折叠重复通知、筛选开启及玩家视角私密掷骰）。

## 8. 当前边界

- 使用卡识别依赖系统的 `messageType` 标记，目前只对 dnd5e 生效；其他系统的使用卡归入对话或掷骰。
- 通知识别依赖模组以自己的名义发言；以作者本人名义发送的模组消息（例如 CPR 的更新说明）归为对话，其来源可在详情的“写入标记的模组”中看到。
- 视图状态不持久化，重新载入后回到完整视图。
- 详情弹窗（`details.mjs`）已升级为结构化消息检查器，并支持纯逻辑 `peerJumpActions` 按需在底部渲染 `rule-lens`、`event-trace` 与 `runtime-monitor` 跳转按钮；`focusMessage` 与 `openDetails` 公开 API 仍待在 `main.mjs` 中补齐。

## 9. 低耦合协作扩展（规划）

扩展继续沿用既有 `controller.mjs`、`view.mjs`、`details.mjs` 与 `main.mjs` 四个脚本演进，不新增独立模组文件，也不改变 v0.1.0 已实现的记录模型、筛选与装饰结构。

### 9.1 零依赖与 UI 协作边界

- `module/module.json` 不对 `event-trace`、`runtime-monitor`、`rule-lens` 或 `sidebar-layout` 声明任何 `requires` 或包级依赖。
- 所有对端调用只在运行时检查 `game.modules.get(peerId)?.active && game.modules.get(peerId)?.api`；对端缺席或未提供对应方法时静默隐藏跳转入口。
- 对端模组在聊天卡片上的右键菜单入口由对端各自通过 Foundry 13.351 原生钩子 `getChatMessageContextOptions`（`client/applications/sidebar/tabs/chat.mjs` 中 `ChatLog#_onFirstRender` 创建）独立注册；`chat-lens` 不代为代理对端菜单，也不修改 `.chat-log` 的列表结构或替对端改造聊天侧栏。
- `chat-lens` 依托原生 `chat` 侧栏标签运行，不在 `sidebar-layout` 注册 `<moduleId>.open` 动作；跨模组引用仅使用 Foundry 原生标识 `messageId` 与 `moduleId`。

### 9.2 协作扩展涉及的 13.351 原生约束

| 约束 | 依据 | 实现规则 |
| --- | --- | --- |
| 聊天标签与弹出窗口需分别激活 | `AbstractSidebarTab#activate` 在 `isPopout` 时调用 `bringToFront()`，否则切到 `chat` 标签并按需展开侧栏；`ui.chat.popout` 为弹出实例弱引用（`client/applications/sidebar/sidebar-tab.mjs`） | `focusMessage` 优先检查 `ui.chat.popout?.rendered` 并前置弹出窗口，否则调用 `ui.chat.activate()` 聚焦侧栏 `LogView` |
| `DialogV2` 会序列化内容并拦截按钮提交 | `DialogV2#_initializeApplicationOptions` 对无属性 `HTMLDivElement` 取 `innerHTML`，对字符串分支经 `foundry.utils.cleanHTML` 清洗，均按字符串重序列化并丢弃原有事件监听；`buttons` 走 `_onSubmit` 并关闭对话框（`client/applications/api/dialog.mjs`） | 详情底部跳转按钮不在传入 `content` 前绑定事件；改用 `DialogV2.prompt`/`wait` 的 `render(event, dialog)` 回调在 `dialog.element` 上绑定非提交按钮（`type="button"`） |
| 隐藏卡片无法滚入视口 | 被 `[data-chat-lens-hidden]` 标记 `hidden` 的 `<li>` 脱离布局流，浏览器 `scrollIntoView` 无效 | 聚焦前先校验可见状态：折叠重复组自动展开；筛选隐藏时先处理反馈或显式揭示再滚动 |
| 提示消息统一走通知队列 | `Notifications#info` 与 `Notifications#warn` 管理提示排队与生命周期（`client/applications/ui/notifications.mjs`） | 消息不可见、不存在或被筛选隐藏时，通过 `ui.notifications` 发出本地化反馈 |

### 9.3 `focusMessage(messageId)` 与 `openDetails(messageId)`

- `focusMessage(messageId, options)`（返回 `Promise<boolean>`；对外契约保持单参 `focusMessage(messageId)`，可选 `options = { reveal?: boolean }` 向后兼容）：
  1. **权限与存在性门禁**：查询 `lens.model().records.get(messageId)`。因模型构建阶段已按 `ChatMessage#visible` 过滤，目标不存在与当前用户无权可见的私聊消息走同一失败路径：通过 `ui.notifications.warn` 给出模糊的本地化提示并返回 `false`，不泄露不可见私聊的存在性。
  2. **激活视图**：若 `ui.chat.popout?.rendered` 且对应 `LogView` 已连接，调用 `ui.chat.popout.bringToFront()` 并以弹出窗口的 `LogView` 为目标；否则调用 `ui.chat.activate()` 切回并展开侧栏，以侧栏 `LogView` 为目标。
  3. **处理筛选隐藏与合并折叠**：读取 `let entry = model.lens.entries.get(messageId)`。按 `lens.mjs` 的模型结构，被 `kinds`、`query` 或 `privateOnly` 过滤的消息不会进入 `matched`，在 `entries` 中为 `undefined`（`!entry`）：此时默认保留用户当前筛选，发出本地化 `ui.notifications.info` 说明消息已被当前筛选隐藏并返回 `false`；仅当调用方显式传入 `{ reveal: true }` 时，调用 `lens.update(resetFilters)` 重置筛选并重取 `entry = lens.model().lens.entries.get(messageId)`。若 `entry && !entry.shown`（属于被 `merge` 折叠的旧重复通知，`entry.group && entry.collapsed`），调用 `lens.update(state => state.expanded.add(record.signature))` 展开该分组而不改其他筛选，随后重取 `entry = lens.model().lens.entries.get(messageId)` 确认 `entry?.shown` 为真。
  4. **按批补载与定位高亮**：在目标 `LogView.log.children` 中查找 `li.dataset.messageId === messageId`；若尚未渲染（早于 `#earliestRenderedIndex` 或被 `ChatLogMidi` 裁剪），复用 `LogView` 现有的 `app.renderBatch(batchSize)` 循环（沿用 `LOAD_IDLE_LIMIT = 10` 空转保护，依赖 `MutationObserver` 同步装饰新卡片）直至找到目标或达到上限。找到后不触发滚动到底部，直接将目标卡片滚入可见区域（计算 `.chat-scroll` 滚动位置或调用 `scrollIntoView({ block: "center" })`），并设置临时属性 `data-chat-lens-focused="true"`，在约 2.5 秒后或下次聚焦、`disconnect()` 时清除。
- `openDetails(messageId)`（返回 `Promise<boolean>`）：
  1. 查询 `lens.model().records.has(messageId)`；不存在或当前用户不可见时返回 `false`（同样不区分两类原因）。
  2. 复用右键菜单同一实现 `openDetails(lens, messageId, viewContext())` 打开只读详情对话框并返回 `true`。

### 9.4 详情对话框底部对端跳转（已实现于 `details.mjs`）

`details.mjs` 已抽离纯映射函数 `peerJumpActions(record, peers, context)`（仅依赖传入的对端能力描述与 `MessageRecord`，便于纯逻辑测试），按运行时探测结果在 `.chat-lens-detail-footer` 下方按需渲染 `.chat-lens-details-peers` 按钮行，并在 `DialogV2.prompt` 的 `render` 回调中挂载点击监听与 ID 复制按钮：

| 目标模组 | 出现条件（运行时探测 + 记录条件） | 调用参数 |
| --- | --- | --- |
| `rule-lens` | 对端激活且存在 `api.open`，且 `record.contentVisible && record.rolls.length > 0` | `api.open({ type: "roll", messageId: record.id })` |
| `event-trace` | 对端激活且存在 `api.open` | `api.open({ messageId: record.id })` |
| `runtime-monitor` | 对端激活且存在 `api.open`，且 `record.flagScopes` 中存在非 `"core"`、非当前系统 id 的已知模组命名空间（`game.modules.has(scope)`） | 按对应模组分别触发 `api.open({ moduleId: scope })` |

当 `record.contentVisible` 为假时，即使原始消息带有隐藏掷骰也不渲染 `rule-lens` 按钮，保持第 4 节确立的私密内容不泄露原则。
