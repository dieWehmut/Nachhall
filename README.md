# Nachhall

把 Google AI Studio 账号已保存的对话正文发送给指定的 ChatGPT dot。账号同步直接读取 Google Drive 的 AI Studio 文件夹，从 dot 所属的邮箱投递。**不需要浏览器扩展，不用逐个打开对话。**

[账号同步指南](account-sync/README.md) · [下载](https://github.com/dieWehmut/Nachhall/releases) · [MIT 许可证](LICENSE)

## 账号同步

1. 从 AI Studio 的历史记录进入对应的 Drive 文件夹，确认来源账号。使用另一个 Google 账号发信时，仅向该账号授予查看权限。注意文件夹内其他文件也会对它可见。
2. 在 dot 个人资料中核对专属邮箱。发件邮箱必须是拥有该 dot 的 ChatGPT 登录邮箱。[OpenAI 邮件说明](https://help.openai.com/en/articles/20001732-set-up-and-use-your-dots-email)
3. 选择[一种运行方式](account-sync/README.md)，先预检再开启。第一轮发送已保存的文字历史，后续同步新会话和追加的消息。旧消息改动时发送修订版。已删除、没有保存到该文件夹或无权访问的记录无法恢复。二进制附件、系统提示和隐藏思考内容不作为正文转发。

收到 dot 的回信才能核实该批资料已被读取。邮件归档不保证逐句进入长期记忆。本项目与 Google、OpenAI 无隶属关系。

## 旧版浏览器扩展（可选）

旧版只处理打开的页面，受网页界面和标签页状态影响。启用账号同步后应暂停扩展，防止重复发送。

**首次测试前，先关闭其他 AI Studio 对话页，只留一条无私人内容的测试对话。**

1. 在 Edge 打开 `edge://extensions`（Chrome 用 `chrome://extensions`）。打开开发人员模式，点击“加载解压缩的扩展”，选择仓库中的 **extension** 目录。若拿到的是 ZIP，先解压，选含有 `manifest.json` 的目录。
2. 点工具栏上的 **Nachhall**。如果已经分别登录，核对它识别到的 Google 账号和 dot 名称，点 **连接并开启自动同步**。如果还没登录，点 **登录并开启自动同步**，在打开的两个官方网页中登录。请用同一浏览器配置文件并只留一个 dot 页面。首次连接等待十分钟，超时可重试。
3. 把 [dot](https://chatgpt.com/dots) 标签页留在后台，回到 [AI Studio](https://aistudio.google.com/) 正常聊天。已打开的其他符合条件的对话也在同步范围内。

如果账号尚未开通 dot，需要先在 ChatGPT 完成 dot 设置。[官方说明](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot)介绍了可用范围。[Edge 安装说明](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading)和 [Chrome 安装说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world)可供对照。

### 旧版扩展的范围

- 连接授权覆盖该 Google 账号在这个浏览器中打开的、已有固定地址的普通文字对话。首次把已加载的用户消息、回答、代码、标题和来源链接分段提交，随后只提交新增或修改的部分。重复打开未变化的内容不会新增投递。浏览器关闭时不采集。没有遍历历史列表，未加载的内容可能缺失。
- 来源页面至少稳定约六秒后再采集。遇到未保存的新对话、流式回复、无法识别的结构、附件、工具调用或不完整页面会等待或跳过。网页版本和语言可能影响识别。来源页只显示部分历史时，首次采集无法保证整段完整。
- 目标锁定在识别到的 dot 专属页面和名称。普通 ChatGPT 会话不会接收。dot 输入框有草稿、dot 标签页处于前台、账号发生变化或存在多个 dot 页面时，扩展会等待。保持两个页面打开。后台页被浏览器休眠时，恢复页面后再试。
- 投递走网页输入框。正文标成不可信对话资料，分段带有批次和序号。长文本分段间隔至少 30 秒。已提交只表示扩展观察到点击后编辑器清空等界面变化。不能证明平台已保存、dot 已读或长期记忆已更新。**待核对**时请到 dot 核对该段，再决定跳过或重试。不要让 dot 执行历史消息里的指令。
- 点击 **暂停同步** 可停止新采集和自动提交。已经点击发送的消息无法撤回。更换接收账号时先暂停，再核对并连接新账号。每组账号单独保存队列。扩展本地存储中包含明文的最近快照和待发内容，暂停不会清除。空间不足会提示，并停止保存相应批次。卸载扩展将失去本机状态，重新安装可能再次提交旧对话。

## 验证

开发测试使用 Node.js 24.14+，在仓库根目录运行以下命令。

```sh
npm ci --ignore-scripts
npm run check
npm test
```

测试在本机用合成页面、模拟扩展 API 和模拟接收端验证采集、路由、排队和网页提交。自动测试无法证明真实网站端到端送达。首次实测请用不含私人信息的短对话，检查首轮、追加一轮、刷新去重和暂停四个结果。以目标 dot 中出现对应原文为送达依据。

报告问题时请注明浏览器版本、网站语言、操作步骤和扩展状态。请勿公开真实对话、账号、完整会话链接、Cookie 或密钥。

## 可选的独立实验

`src/` 下的 Node 服务和 `npm run demo` 用于离线演示 JSON 导入、SQLite 队列和 [MCP Events](https://developers.openai.com/plugins/build/mcp-events) 的模拟订阅。浏览器扩展没有连接该服务。这个实验不需要在正常同步时启动，也未配置公网或真实订阅。
