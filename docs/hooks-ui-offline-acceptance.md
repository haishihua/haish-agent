# Hooks UI 离线验收

使用 Vite 本地页面 `tests/fixtures/hooks-settings.html`，Mock fetch，仅内存读写，不连接真实后端或执行命令。

## 浏览器实测通过

- 初始读取不产生 PUT；列表显示项目路径、事件、命令、Background 类型。
- 新增空名称被拒绝，不产生 PUT，草稿保留。
- 事件下拉包含六类事件；选 tool.before 显示 Blocking 与 Tool pattern。
- 新增保存 JSON 与 runtime schema 对齐，列表更新。
- 开关即时保存；模拟保存失败后开关保持原值，并显示失败提示。
- 非法 JSON 不保存，编辑器保持打开。
- 取消编辑弹出 Discard / Keep editing 确认；Discard 不保存。
- 删除有二次确认，确认后仅移除目标项。
- 搜索无匹配显示 No matching Hooks；空配置显示新增引导。
- 模拟读取失败显示具体错误，Retry 实际重新 GET，禁止 Add Hook。
- 1470×710 桌面与 390×844 窄屏检查；窄屏无横向溢出，抽屉不越界，底部操作可见。

## 修复

- 表单复用 settings-editor-form，字段统一 20px 间距。
- ErrorState 原先误传 message 导致错误详情不可见；改用 title/detail，补读取重试和抽屉内错误提示。

## 边界

独立组件真实浏览器验收，不代替完整 Electron 导航、远程连接或真实审批端到端验收。fixture 配置与请求均只存在于浏览器内存。
