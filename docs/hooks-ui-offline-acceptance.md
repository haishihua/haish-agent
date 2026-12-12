# Hooks UI 离线验收

使用 Vite 本地页面 `tests/fixtures/hooks-settings.html`，Mock fetch，仅内存读写，不连接真实后端或执行命令。

## 执行记录

在 `tests/fixtures/hooks-settings.html` 后添加下列查询参数。用 `locale=zh` 和 `locale=en` 分别检查状态、耗时和错误提示。

| 查询参数 | 验收结果 |
| --- | --- |
| `?chat&activity&locale=zh` | 第一轮显示两次触发，点开可见脚本完成、工具检查失败及退出码。第二轮无钩子入口，展开步骤后也不显示钩子提示或占位。 |
| `?chat&late&locale=en` | 回复结束后从没有入口变为运行中，再变为已完成。计数始终为一。 |
| `?activity&locale=zh` | 同一列表显示全局与项目钩子。历史抽屉显示会话、时间、耗时和结果，点名称仍打开编辑器。 |
| `?activity&repeated&locale=zh` | 连续 8 次成功执行共用会话标题和日期，每次执行只占一行。下一组单独显示超时。标题栏下方间距为 12px。 |
| `?activity&historyError&locale=zh` | 历史读取失败时显示重试按钮。在控制台设置 `window.__hooksFixture.failHistory = false` 后重试可恢复。 |
| `?locale=en` | 没有记录时历史抽屉显示 `No runs yet.`。 |

检查 390 像素宽度下的列表和聊天详情。状态、历史按钮与开关互不重叠。打开和关闭历史不会写入配置，`window.__hooksFixture.writes` 保持为空。界面的已完成表示脚本正常退出，外部系统的接收结果需要单独核对。

## 配置编辑

- 初始读取不产生 PUT，列表显示作用域、事件和智能体。
- 新增空名称被拒绝，不产生 PUT，草稿保留。
- 事件下拉包含六类事件，选 `tool.before` 显示 `Tool pattern`。
- 新增保存 JSON 与 runtime schema 对齐，列表更新。
- 开关即时保存；模拟保存失败后开关保持原值，并显示失败提示。
- 非法 JSON 不保存，编辑器保持打开。
- 取消编辑弹出 Discard / Keep editing 确认；Discard 不保存。
- 删除有二次确认，确认后仅移除目标项。
- 搜索无匹配显示 `No matching items.`，空配置保留新增入口。
- 模拟读取失败显示具体错误，Retry 实际重新 GET，禁止 Add Hook。
- 1470×710 桌面与 390×844 窄屏检查；窄屏无横向溢出，抽屉不越界，底部操作可见。

## 修复

- 表单复用 settings-editor-form，字段统一 20px 间距。
- ErrorState 原先误传 message 导致错误详情不可见；改用 title/detail，补读取重试和抽屉内错误提示。

## 边界

独立组件真实浏览器验收，不代替完整 Electron 导航、远程连接或真实审批端到端验收。fixture 配置与请求均只存在于浏览器内存。
