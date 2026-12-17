# 已归档的聊天

为 DSH 0.3.0-rc.3 增加一个 Codex 风格的「已归档的聊天」管理页，并补上真正的本地会话删除。

## 安装

从 GitHub 源码安装到当前 DSH profile：

```powershell
dsh plugin --profile <profile> add github:ElioChen240/dsh-archived-chats#main
```

也可以在 DSH 的插件管理里用本地目录安装；或者把仓库地址交给支持 DSH bundle 的插件市场。

## 在哪里使用

- **设置 → 已归档的聊天**：搜索标题或项目，按项目（Workspace）筛选，按项目分组查看；每一行可以「取消归档」或「删除」。
- **侧栏对话的「…」菜单 → 删除对话**：复用同一套确认框和 Host 删除逻辑。运行中的对话会先停止并归档；Host 随后释放实时会话再落盘删除。若仍无法释放则保留数据并报错，不会半删。

归档、取消归档和侧栏的归档筛选仍是 DSH 原生能力。这个插件不保存额外的归档清单。

## 删除到底删了什么

点「删除」并确认后，由 Host 执行，不是给对话打一个隐藏标记：

1. 会话自己的日志目录——包括所有历史格式代际、锁和临时文件（路径取自 `sessionPersistence.stat(id)`，并校验目录与会话 id 对应）。
2. DSH Workspace 登记：`sessionIds` 成员、`archivedSessionIds`、`pinnedSessionIds`。
3. 该会话的投影缓存文件。
4. 通过现有查询服务对账，让全文搜索索引移除对应条目。

如果有可识别的派生子会话（`parentSession` 关系：子代理、side、rewind，以及仍保留该字段的历史 fork），确认框提供「同时删除 N 个子会话」的选项，默认勾选。普通 fork 在 DSH 的公开 Session header 中不记录来源，无法可靠识别，因此不会自动连带删除。

删除前，界面会调用 DSH 原生的 `archiveSession(id, { stopActivity: true })` 停止工作并归档。0.3.0-rc.3 的归档不会卸载 Host 里的实时 Agent，也没有「按 id 释放会话」的公开 API：`AgentHandle.dispose()` 只属于当时调用 resume 的持有者，而 DSH 自己丢弃了它。因此 Host 在删除文件前会按照该版本 `AgentHandle.dispose()` 的实际步骤释放实时会话：disposed 原因取消 → 等空闲 → 释放 Agent scope → 关闭 SessionData 写入句柄 → 从 Agent / Session 注册表移除。每一步都先校验对象形状；遇到 DSH 升级导致的不匹配时会失败关闭（保留全部文件并报错），不会盲删一个还会被写回的文件。该实时会话释放逻辑是本插件针对 0.3.0-rc.3 的内部适配，`engines.dsh` 已限定为 `^0.3.0-rc.3`。

## 边界

- 不删除你的项目文件、交付物或其他对话。
- **共享的图片附件对象（`DSH_HOME/attachments`）不会随对话删除**：它们是跨会话共享的内容寻址存储，DSH 目前没有安全的引用回收接口；盲目删除可能破坏其他对话或未发送的草稿。删除确认框里会明确写出这条，不把已删说成包括附件。分享、备份出去的副本同理不在控制范围内。（原方案里的「无引用附件回收」未在本版实现，留作后续单独验证的功能。）
- 另一个对话中曾引用它的快照，属于另一个对话自己的日志，不追删。
- 不是反取证擦除：SSD 旧块、系统备份、文件系统快照不在此插件控制范围内。
- 不开放给模型调用；破坏性动作只由用户在确认框里确认。
- DSH 没有官方的会话删除 API；这是针对 0.3.0-rc.3 的插件层扩展，依赖已校验的持久化位置与公开服务。DSH 升级后可能需要适配（`engines.dsh` 限定为 `^0.3.0-rc.3`）。

## 开发与验证

```powershell
cd dsh-archived-chats
node test/removal.test.mjs
node test/http.test.mjs
node test/live-session.test.mjs
```

这里用直接执行测试文件，而不是 `node --test`：当前沙箱不允许 test runner 派生子进程。

本仓库已安装到作者的 DSH desktop profile；其他人可按上面的 GitHub 命令安装。

不修改 DSH 本体或 `app.asar`。卸载插件只移除入口；已经删除的对话不会回来。卸载后，原生侧栏的归档筛选仍可正常使用。
