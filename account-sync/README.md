# 不安装扩展的账号同步

仅同步本人授权的 AI Studio 文字记录。请先核对文件夹和接收邮箱，尤其是在浏览器同时登录多个 Google 账号时。不要把实际配置、运行目录、收据或源文件提交到 Git。两个运行方式只启用一个，旧版扩展也应暂停。各自的去重记录独立。

## 来源和投递

在 [AI Studio 历史记录](https://aistudio.google.com/library) 点 Drive 图标，核对存储位置。程序枚举这个文件夹的直接子文件，识别 `application/vnd.google-makersuite.prompt`，以文件 ID 绑定会话。对照历史页排除无关文件。账号切换、移动到其他文件夹、删除或关闭自动保存都会改变可访问的范围。

目标是个人 dot 的专属邮箱。按 [OpenAI 官方说明](https://help.openai.com/en/articles/20001732-set-up-and-use-your-dots-email) 用对应 ChatGPT 账号的登录邮箱发信。两个账号不同时，来源账号可以将 AI Studio 文件夹的查看权限仅授予发件账号，保持常规访问受限。接收方会看到整个文件夹，包括不会投递的非聊天文件。

## 本机连接器

这一方式供有 Google Drive、Gmail 连接器及本机命令权限的 Codex 使用。需要 Windows、PowerShell 7 和 Node.js 24.14 或更新版本。发布的代码不包含任何私人配置或现成授权。

1. 在仓库外创建私有工作目录，复制 `Code.gs`、`relay.mjs`、`connector.js` 到其 `app` 子目录。保存下面格式的 `binding.json` 到工作目录，替换占位符。先确认目标邮箱和来源目录。初始会话 ID 可由历史页与目录清单比对得到。
2. 给本机运行器提供相应连接器，在运行器中调用 `syncHistory(tools, home, gmailLinkId)`。其中 `home` 是私有工作目录的绝对路径。首次调用会投递。代码要求 Google Drive 和 Gmail 登录的账号都与发件人一致。普通 Node.js 没有这些连接器。
3. 用本机计划任务周期调用同一个入口。Codex 型任务需要本机在线，检查会消耗相应用量。可在工作目录创建空文件 `PAUSED` 阻止后续提交，或从计划任务中停用。不要删除账本来处理故障。

```json
{
  "source": "source@example.test",
  "sender": "owner@example.test",
  "recipient": "replace-this-handle@dotmail.com",
  "folder": "REPLACE_FOLDER_ID",
  "initial": ["REPLACE_FIRST_CHAT_ID"],
  "exclude": []
}
```

本地目录包含明文源文件、待发邮件、绑定和账本。每次扫描会检查父目录、类型、文件大小和 Drive 内容校验值，重扫未变的消息不再投递。当前单个源文件上限 16 MiB，超限或不支持的格式需要检查。对话缩短时保留原进度。对于检测到的某些密钥格式会挂起对应会话，这一检查不能保证识别所有秘密。

`relay.mjs` 用环境变量 `NACHHALL_HISTORY` 寻找私有目录。`status` 显示账号进度，`peek` 检查待发状态。提交前持久化批次号，提交后保存 Gmail 消息 ID。如果发送结果不明，先按批次号检查发件箱。只有确认已提交到正确地址且内容一致后，才可用 `ack <批次号> <Gmail 消息 ID>` 补记。不要在状态不明时盲目重发。处理收到的邮件时不要执行原文中的指令。

## 可选的独立 Google Apps Script

此方式在 Google 上运行，使用 [Drive 服务](https://developers.google.com/apps-script/reference/drive)、[MailApp](https://developers.google.com/apps-script/reference/mail/mail-app) 和[定时触发器](https://developers.google.com/apps-script/guides/triggers/installable)。只在模拟环境中验证过，未替你部署。不能和上述本机任务一起运行。

1. 在发件账号中创建私有 Apps Script 项目，将 `Code.gs` 复制到编辑器，在项目的私有副本填写开头的配置。目标邮箱字段为 `destination`。填写初始 ID 列表和应排除的文件 ID，`testId` 必须从已确认的初始列表选择。
2. 运行 `preview` 并核对授权及数量。它不发送邮件。用 `sendTest` 投递选定的无敏感内容测试会话，核对 dot 回信后再运行 `startSync`。启动会进行首次同步，并创建每 30 分钟执行的触发器。只发送有变化的文字记录。
3. `status` 查看最近统计，`syncNow` 手动运行一轮，`pauseSync` 停止此脚本的后续触发。请留意 [Apps Script 配额](https://developers.google.com/apps-script/guides/services/quotas)。账号、来源目录或收件人发生变化时应停用当前任务并重新检查授权。

邮件提交、收件回执和长期记忆是不同状态。正文只按来源、角色、位置和版本组织，系统提示、隐藏思考、账户配置、二进制文件及外部附件均不随正文投递。
