# 记忆胶囊

把一段对话压缩成一条笔记，并带进之后的每个对话。一个可装到任何 DeepSeek Harness 上的 Host-only 插件。

## 触发

- 说 **「提取记忆」**：模型会把**当前整段对话**总结成一条笔记（你要什么、决定了什么、产出了什么、还有什么没做完），调用 `memory_capsule_save` 保存，并在回复里把同一份总结给你看。
- 也可以说「记住这次对话」「存一下」「remember this」。
- 触发词可以改：见下面的 `trigger` 配置。
- 只在你要求时写入，不会后台自动生成。

## 它做什么

- 四个工具：`memory_capsule_save`（保存/更新）、`memory_capsule_search`（检索，省略关键词即列出最近的）、`memory_capsule_read`（读全文）、`memory_capsule_delete`（忘记一条）。工具名带 `memory_capsule_` 前缀，避免和其他记忆插件的 `memory_*` 工具重名。
- 最新笔记的**索引**（每条一行：id · 标题 — 摘要 [标签]）自动出现在每个新会话的上下文里；需要细节时再调 `memory_capsule_read`。索引有上限，老笔记用 `memory_capsule_search` 找。
- 一条笔记一个 JSON 文件，默认存 `$DSH_HOME/memory/`（通常是 `~/.dsh/memory/`）。纯本地，不出设备。

## 装到另一台设备

不需要联网、不需要装依赖、没有构建步骤：

1. 把整个 `dsh-memory-capsule` 文件夹（或 `dsh-memory-capsule-0.2.0.zip` 解压后的文件夹）拷到目标设备：AirDrop、iCloud Drive、U 盘都行。
2. 打开 DSH → **Plugins（插件）** → **Add plugin（添加插件）** → 选择这个文件夹。
3. 首次安装一般热生效；**升级一个已安装的插件后需要重启一次 DSH**。
4. 桌面版也可以用命令行：`dsh plugin install /path/to/dsh-memory-capsule`。

同一套代码适用于 iOS、桌面版和 CLI 版：只用了 Node 内置模块，不引用任何 DSH 包，也不含界面代码（本 App 只运行插件的 Host 部分）。

**记忆数据不跟随插件走**：每台设备的笔记各自存在自己的 `$DSH_HOME/memory/`。要迁移历史，把旧设备的 `~/.dsh/memory/*.json` 拷到新设备同一路径即可。

## 配置

在 profile 的 patch 层里覆盖这一行的 `config`：

```yaml
- id: memory-capsule
  name: '@local/dsh-memory-capsule'
  config:
    trigger: 提取记忆     # 触发词，默认「提取记忆」
    dir: ~/.dsh/memory   # 存储目录，默认 $DSH_HOME/memory
    maxEntries: 24       # 注入索引最多几条
    maxChars: 1600       # 注入索引最多多少字符
```

改配置或改代码后重启一次 DSH 生效。

## 限制

- 记忆是**全局**的，不按工作区分组；所有工作区的笔记共用一个索引。
- 只做子串匹配，没有语义检索或 embedding。
- 索引有上限；更早的笔记需要 `memory_capsule_search`。
- 总结质量取决于当时对话里有多少信息；它可能漏掉你认为重要的细节，这时直接说「把 X 也记下来」。
- 不要存放密码、API key 或其他凭据。
