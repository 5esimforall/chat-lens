# Chat Lens · 消息透镜

面向 Foundry VTT V13 的聊天记录可观测性模组。每条消息标出类别、可见范围和绝对时间；重复的模组通知合并为一条并显示次数；筛选栏按类别、关键词和可见范围筛选，并说明隐藏与尚未载入的数量。

产品目标与成功标准见 [DESIGN.md](DESIGN.md)，实现约束见 [docs/implementation.md](docs/implementation.md)，安装和操作见 [module/README.md](module/README.md)。

## 目录

- `module/`：Foundry 模组源码，可安装到 `Data/modules/chat-lens/`。
- `module/scripts/record.mjs`、`lens.mjs`：消息记录与筛选、合并、分段的纯逻辑。
- `module/scripts/controller.mjs`、`view.mjs`：消息模型、筛选栏与卡片装饰；`details.mjs` 提供消息详情；`main.mjs` 注册钩子。
- `module/styles/`、`module/lang/`：样式与中英本地化。
- `tests/`：纯逻辑测试与 jsdom 夹具测试。
- `tools/`：本地化检查、语法检查与打包；`dist/` 保存打包输出，不纳入版本管理。

## 开发与验证

在项目目录运行：

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm run check
```

`pnpm test` 运行纯逻辑测试与 jsdom 夹具；`pnpm run check` 检查中英本地化键覆盖、未使用的键、脚本语法与 `tsc --noEmit` 类型检查。

界面变更在隔离的 Foundry V13 实例中验证。从工作区根目录运行下列命令，把 `my-test-world` 换成测试世界 id：

```sh
node fvtt/tools/fvtt-dev.mjs --link chat-lens --world my-test-world
```

实机重点检查侧栏与弹出窗口的筛选栏、卡片元信息与分段、重复通知的合并与展开、侧栏收起时的通知卡片、右键菜单中的消息详情，以及 GM 与玩家视角下私密掷骰的隐藏。dnd5e 与 midi-qol 会替换聊天卡片和聊天记录类，验证世界应启用它们。结束后恢复测试视口。

## 打包与部署

```sh
pnpm run package
```

该命令需要 `zip`，输出 `dist/chat-lens-v<version>.zip`。压缩包顶层为 `chat-lens/`，只包含可安装的模组文件。

将顶层目录解压到 Foundry 数据目录的 `Data/modules/`，重启 Foundry，然后在世界的模组管理器中启用 **Chat Lens · 消息透镜**。开发源码、运行副本和世界数据分别管理；仓库修改不会自动同步到日常运行目录。

## 边界

模组只改变聊天记录的呈现与浏览。消息的创建、内容、权限与删除，聊天输入、掷骰模式和卡片按钮保持由 Foundry、游戏系统和各模组负责。筛选与合并不修改任何消息。
