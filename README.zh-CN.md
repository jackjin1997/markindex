# MarkIndex

[![CI](https://github.com/jackjin1997/markindex/actions/workflows/ci.yml/badge.svg)](https://github.com/jackjin1997/markindex/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/markindex)](https://www.npmjs.com/package/markindex)

**面向 Agent 的无向量、结构优先的长篇 Markdown 文档库检索。**

MarkIndex 把每篇 Markdown 按其自身章节解析成树，把树、原文行和中英混排 BM25 索引存进一个 SQLite 文件，
再给 Agent 提供 5 个只读工具，沿"库 → 文件夹 → 文档 → 章节"逐层导航，并带行号读取原文。
不用 embedding、不用向量库、不靠猜测切块；文档自身的结构就是索引，每条证据都能以 `[doc_path, L起-止]` 的格式引用回原文。

![MarkIndex 演示：索引 5 篇长文档、查看中文法规的目录树、中英文检索](https://raw.githubusercontent.com/jackjin1997/markindex/main/docs/assets/demo.gif)

> 受 [VectifyAI/PageIndex](https://github.com/VectifyAI/PageIndex) 启发，MarkIndex 是一个独立、非官方的
> TypeScript 实现，专注 Markdown；与 VectifyAI 无隶属或背书关系。

English: [README.md](README.md)

## 目录

- [评测结果](#评测结果)
- [为什么](#为什么)
- [安装](#安装)
- [CLI](#cli)
- [库用法](#库用法)
- [接入 MCP](#接入-mcp)
- [工具](#工具)
- [安全与信任](#安全与信任)
- [设计要点](#设计要点)
- [评测](#评测)
- [开发](#开发)
- [许可](#许可)

## 评测结果

FinanceBench，150 道关于美国上市公司年报的问题，367 份文件全部放在一个库里，每一行都用同一个评委（[方法、表格与配对检验](eval/financebench/README.md#controlled-baselines-same-model-same-judge)）：

| 方案 | 正确率 | 整次运行的花费 |
|---|---:|---:|
| 向量检索取前 20 页，调用一次模型（Sonnet 5.5） | 67.3% | $21.35 |
| **Agent 加 MarkIndex（Sonnet 5.5）** | **88.0%** | **$8.45** |
| **Agent 加 MarkIndex（Haiku 5.5）**，四次运行 | **84.0% 到 90.7%** | **约 $1.70** |
| Agent 在平铺切块上用 BM25（Sonnet 5.5） | 89.3% | $7.07 |

- **Agent 加关键词索引胜过向量检索**：高 20.7 个百分点，花费是后者的 40%；小模型每题约一美分。
- **起作用的不是章节树**：Agent 在平铺切块上的成绩相同，MarkIndex 去掉导航工具后同样是 88.0%，提升来自让模型自己搜、读、再搜。这个结果我们照实写出来；在 [QASPER](eval/qasper/README.md) 上，一次检索就能找到证据，三种方案没有差别（89%–93%）。
- **循环里换成向量检索也不会更好**：同一个平铺切块 agent，把搜索工具换成向量检索，得 96.7%；同一天 BM25 是 95.3%，MarkIndex 是 94.0%，两两都没有显著差别。换成 GPT-5.6-terra（Codex CLI），平铺切块和 MarkIndex 分别是 88.0% 和 86.7%，同样没有差别。
- **agent 只在同一天内比较**：上表是 2026-11-12 的结果。2026-11-30 原样重跑（其间 agent 运行环境升级了两次），Sonnet 的 agent 各多答对 9 题（94% 到 97%），而单次检索基线仍是 67%。Sonnet 同一天的几次运行最多相差 2 题，Haiku 最多相差 8 题。
- **建索引几乎没有成本**：这 367 份文件（180 万行）在笔记本 CPU 上几分钟建完，不调模型，也没有 embedding 步骤。

**开发语料上的 agent 模式（n = 30，Claude Code sonnet，只开放 MarkIndex 的 5 个 MCP 工具）**：30/30 题都找到了标准答案段落（首位命中 93.3%），平均引用 15 行，其中 88.6% 落在标准答案区间内；同一批问题上 BM25 top-5 命中 73.3%、平均 209 行（精度 12.8%）。Agent 平均每题约 3 轮（[详情与局限](eval/README.md#7-results-agent-mode-via-claude-code)）。

**FinanceBench（公开基准）**：在它的 150 道 SEC 财报公开题上，把基准仓库里全部 367 份财报放进同一个库、用同样的 agent 设置，复核后 **92.0%** 的答案正确（三个判分模型多数票为 88.7%）。作为参照，FinanceBench 论文中 GPT-4-Turbo 共用一个向量库时为 19%，Mafin2.5（PageIndex）自报 98.7%。这个对比没有控制模型和判分方式（[方法、判分与局限](eval/financebench/README.md)）。

## 为什么

- **按作者组织的方式读文档**：长篇专业文档（年报、临床指南、法规、手册）本来就有目录。Agent 浏览和引用的单位是章节，不是任意切块。在我们的评测里，这并没有让正确率高过平铺切块（见“评测结果”）；它带来的是一份可读的目录，和每个答案都能指回的行号范围。
- **建索引确定、不调 LLM**：mdast 解析、建树、token 成本模型优化都不调模型，同一输入结果逐字节一致。LLM 只用于可选的节点摘要、文档描述和内置 `retrieve()`。
- **认真处理 Markdown**：Setext 标题、首个标题前的前言、无标题文档、frontmatter、代码块里的 `#`、标题跳级、BOM/CRLF；每一行原文都恰好属于一个节点，过大的章节按块边界确定性拆成 `chunk` 节点。
- **中文可用的关键词兜底**：基于 `Intl.Segmenter` 分词的 BM25（中文、英文、中英混排，`C++`、`ISO-27001`、`v2.1` 这类标识符），另有 trigram 子串索引补位。
- **响应有预算**：工具从不抛异常，返回带 `next_steps` 指引的 JSON 信封，单次响应不超过 95 000 字符，大目录与长章节自动分段。

## 安装

```bash
npm install markindex          # 库 + CLI（Node.js >= 22.12）
npx markindex --help
```

### 一分钟试用

这几步不需要模型，也不需要 API key。用的是公开的 Obsidian Help 库，181 篇较长的 Markdown 笔记：

```bash
git clone --depth 1 https://github.com/obsidianmd/obsidian-help
npx markindex index obsidian-help/en                                                  # 几秒钟
npx markindex tree obsidian-help/en "Editing and formatting/Basic formatting syntax.md"   # 这篇笔记的大纲
npx markindex search obsidian-help/en "embed a heading from another note"             # 带行号范围的命中
```

大纲里每个章节一行，带节点 id、行号范围和 token 数。请用长文档来试：小于 token 预算的章节会和相邻章节合并，只有几行的文件就是一个节点，`tree` 没有大纲可显示。要在同一个文件夹上提问，按[接入 MCP](#接入-mcp)连接 agent；这一步需要支持 MCP 的 agent 和它的模型。

### 从源码安装

```bash
git clone https://github.com/jackjin1997/markindex.git && cd markindex
npm install && npm run build
node dist/cli.js --help          # 或 `npm link` 得到 `markindex` 命令
```

### 可选：LLM 功能

只有用到 LLM 功能（摘要、`retrieve()`、agent 模式评测）时才需要安装对应的 AI SDK provider，例如 `npm install @ai-sdk/anthropic`，并设置 `ANTHROPIC_API_KEY`。
不在本地安装、直接用 `npx` 时，把 provider 放进同一个临时环境：

```bash
npx -p markindex -p @ai-sdk/anthropic markindex index ./docs --summary-model anthropic:claude-sonnet-5-5
```

## CLI

```bash
markindex index ./docs                                                       # 建立 / 增量更新索引（<root>/.markindex/index.db）
markindex index ./docs --summary-model anthropic:claude-sonnet-5-5 --estimate # 只估算摘要成本，不调 LLM
markindex index ./docs --summary-model anthropic:claude-sonnet-5-5 --summary-rpm 50 --summary-tpm 40000 # 摘要限速
markindex index ./docs --no-setext                                           # 转换器产物里 `---` 是分页符时使用
markindex index ./docs --ignore 'drafts/' --ignore '*.tmp.md'                # 额外的忽略规则（可重复）
markindex tree ./docs 指南/安装.md --depth 3                                  # 查看一篇文档的章节树
markindex search ./docs "离职 补偿" --limit 5 --json                          # 关键词检索
markindex mcp ./docs                                                         # 以 MCP server（stdio，只读）提供给 Agent
markindex mcp ./docs --reindex-on-start                                      # 启动前增量更新索引
markindex mcp ./docs --memory                                                # 索引建在内存里，不落盘（每次启动重建）
markindex eval ./docs --questions questions.jsonl --mode bm25 --out report.json
markindex eval ./docs --questions questions.jsonl --mode agent --model anthropic:claude-sonnet-5-5 --out report.json
markindex eval ./docs --questions questions.jsonl --mode agent --model anthropic:claude-sonnet-5-5 --rpm 50 --tpm 40000
```

### 限速

调用默认受并发数（eval 的 `--concurrency`；摘要为 8）和 AI SDK 重试约束，后者已经会遵循 429 / 5xx 响应里的
`retry-after` / `retry-after-ms`（上限 60 秒）。要压在服务商配额以内，可再加客户端限速：`index` 用 `--summary-rpm` / `--summary-tpm`，
`eval`（agent 模式）用 `--rpm` / `--tpm`。`rpm` 限制任意滑动 60 秒窗口内的请求数，`tpm` 限制窗口内**估算的输入** token 数；
同一次运行的所有文档（index）或所有问题（eval）共用一份额度，排队的调用按先后顺序放行。输入 token 按提示词文本估算
（中日韩字符约 1 个 token 一个字，其余约 4 个字符 1 个 token），请在真实配额下留出余量；输出 token 与工具定义不计入。
单个请求超过 `tpm` 时仍会放行（独占整个窗口）。库 API 中给 `summarizeDocument` / `indexLibrary({ summary })` 或 `retrieve()`
传 `rateLimit: { requestsPerMinute, inputTokensPerMinute }`；复用同一个对象即共用额度。

### 索引文件与忽略规则

所有命令都接受 `--db <file>` 指定索引文件。索引请放在本地磁盘：写锁依赖硬链接，SQLite 使用 WAL 模式，二者在 exFAT、
SMB / NFS 共享或其他网络卷上都不可靠；文档放在这类卷上时，文档原地不动，用 `--db` 指向本地路径
（如 `--db ~/.cache/markindex/docs.db`）。

索引是增量的：按内容哈希比较，只重建新增或改动的文档，删除的文件会被清理，摘要按节点内容哈希缓存。扫描 `.md` 与
`.markdown`（不含 `.mdx`）；以下路径会被忽略：文档库自身各级目录下 `.gitignore` 文件匹配的路径（不读取全局 git excludes 与
`.git/info/exclude`）、库根目录下可选的 `.markindexignore` 文件（语法相同，用于不想写进 `.gitignore` 的规则）匹配的路径，
以及 `--ignore <pattern>` 选项（gitignore 语法，相对库根，可重复；库 API 为 `ignore: string[]`；`mcp --reindex-on-start` 与 `mcp --memory` 同样支持）
匹配的路径（开头的 `./` 会被去掉，开头的 `/` 与 gitignore 一样表示锚定到库根，绝对文件系统路径或 `../` 会报错）。
这几类来源只会增加排除：`.markindexignore` 或 `--ignore` 中的 `!` 规则不能重新包含被 `.gitignore` 排除的路径。
变为被忽略的文档会在下一次运行时从索引中删除。跳过 `.git`、`.markindex` 等点目录，不跟随符号链接。同一时间只允许一个写进程（第二个 `index`
立即失败），MCP server 等读取方不受阻塞。索引由旧版本 MarkIndex 或不同的建树参数生成时，下一次 `index` 会重建全部文档
（输出 `full rebuild: …`，报告中带 `rebuilt`），已缓存的摘要会被复用。

### PDF / HTML 转换产物的分页符

转换器常在一页最后一段之后紧跟一行 `---` 作为分页，CommonMark 会把它读成 setext 标题，
整段文字变成二级标题。`index` 发现文字跨多行或超过 120 个字符的 setext 二级标题时会给出警告（标准输出 `warning <path>: …`，
JSON 报告中的 `warnings`）。这类文档库请加 `--no-setext`（`mcp --reindex-on-start` 与 `mcp --memory` 同样支持；库 API 为 `setext: false`）：
`---` 按分隔线、`===` 按普通文字处理。该设置保存在索引中：之后不带该参数的运行（`index`、`mcp --reindex-on-start`、`mcp --memory`、`Library.index()`）会沿用它；
要重新开启请传 `--setext`（库 API 为 `setext: true`）。改变该设置会重建整个索引。

## 库用法

```ts
import { openLibrary } from 'markindex'

// 建索引（或增量更新），然后以只读方式打开给 Agent 使用。
const writer = openLibrary({ root: './docs', readonly: false })
await writer.index() // { added, updated, removed, unchanged, skipped, summaryErrors, warnings }
writer.close()

const lib = openLibrary({ root: './docs' })
const envelope = await lib.callTool('search_documents', { query: '劳动合同 解除' })
console.log(JSON.parse(envelope)) // { success: true, data: { results: [...] }, next_steps: {...} }
```

### 用 Vercel AI SDK（你的 Agent 驱动工具）

```ts
import { generateText, stepCountIs } from 'ai'
import { anthropic } from '@ai-sdk/anthropic'
import { AGENT_INSTRUCTIONS, createAiSdkTools, openLibrary } from 'markindex'

const lib = openLibrary({ root: './docs' })
const { text } = await generateText({
  model: anthropic('claude-sonnet-5-5'),
  system: AGENT_INSTRUCTIONS, // 先浏览，再读结构，引用 [doc_path, L起-止]
  tools: createAiSdkTools(lib),
  stopWhen: stepCountIs(15),
  prompt: '员工辞职需要提前多久通知？',
})
```

### 内置证据检索

`retrieve()` 用同一批工具跑模型循环，只返回**原文证据**（按行号从索引回读，不是模型生成的文字），并给出用量与停止原因：

```ts
import { anthropic } from '@ai-sdk/anthropic'
import { openLibrary, retrieve } from 'markindex'

const lib = openLibrary({ root: './docs' })
const { evidence, usage, stopReason } = await retrieve(lib, '员工辞职需要提前多久通知？', {
  model: anthropic('claude-sonnet-5-5'),
  maxSteps: 12,
  maxInputTokens: 200_000,
  rateLimit: { requestsPerMinute: 50, inputTokensPerMinute: 40_000 }, // 可选，客户端限速
})
for (const e of evidence) console.log(`${e.docPath} L${e.startLine}-${e.endLine}`, e.titlePath.join(' > '))
```

底层构件同样导出：`parseMarkdown`、`buildTree`、`optimizeTree`、`openStore`、`indexLibrary`、`searchNodes`、`summarizeDocument`、`estimateSummaryCost`、`TOOL_CONTRACT`、`createMcpServer`。

## 接入 MCP

先 `npx markindex index /path/to/docs`，然后注册服务。想完全不落盘，直接用 `--memory` 启动：它在启动时把索引建在内存里，每次启动重建。MarkIndex 也已上架[官方 MCP Registry](https://registry.modelcontextprotocol.io)（`io.github.jackjin1997/markindex`），支持 Registry 的客户端可以直接从那里安装（启动命令为 `npx markindex mcp <docs_dir> --reindex-on-start`）。

- Claude Code：`claude mcp add markindex -- npx markindex mcp /path/to/docs`
- Cursor（`~/.cursor/mcp.json`）：

```json
{ "mcpServers": { "markindex": { "command": "npx", "args": ["markindex", "mcp", "/path/to/docs"] } } }
```

server 会把 `AGENT_INSTRUCTIONS` 作为 MCP instructions 下发，并把所有工具标记为只读。

### 用在 Obsidian 笔记库上

笔记库本身就是一个 Markdown 文件夹，可以直接当作文档库：

```bash
npx markindex index ~/vault
claude mcp add vault -- npx markindex mcp ~/vault --reindex-on-start
```

`--reindex-on-start` 会在每次启动时更新上次之后改过的笔记，没改的跳过。在官方的 [Obsidian Help 库](https://github.com/obsidianmd/obsidian-help)（181 篇英文笔记，1.8 万行）上，笔记本电脑首次建索引约 3 秒，没有改动时启动不到 1 秒。

MarkIndex 不会改动你的笔记。它只生成一个索引文件，默认在 `<vault>/.markindex/index.db`；两条命令都加 `--db <file>` 可以把它放到库外面，库如果用 git 管理，把 `.markindex/` 加进 `.gitignore`。想完全不落盘，用内存模式：`npx markindex mcp ~/vault --memory` 在启动时把索引建在内存里，只存活到这个服务进程结束，因此每次启动都会重建；内存库不取锁、不创建文件。不想让 agent 读到的文件夹（比如日记），写进库根目录的 `.markindexignore`，语法同 gitignore。

Obsidian 自己的语法会怎样：

| 笔记库里 | MarkIndex 里 |
| --- | --- |
| 标题 | 变成 agent 浏览的章节树，引用时带行号范围 |
| 正文里的 `[[双链]]`、`![[嵌入]]`、callout、`#标签` | 作为文字保留，可以搜到；不会顺着链接跳转，不展开嵌入，没有反向链接图 |
| 属性（YAML front matter） | 由 `get_document` 随笔记元数据返回，不参与搜索 |
| `.canvas`、`.base`、PDF、图片 | 不索引，只处理 Markdown |
| Dataview 等插件查询 | 保留为代码块，不执行 |

搜索按关键词匹配，不按语义：能找到和查询有相同词的笔记，中文、英文或混排都可以。agent 会通过换词重搜和浏览文件夹来弥补，所以文件夹和笔记的名字起得清楚会有帮助。

### 可选：重排搜索结果（实验性）

默认关闭。`search_documents` 是关键词搜索，按 BM25 排序。加上 `--rerank jev` 后，server 取关键词命中的前 50 条，让 [Jev](https://docs.typesafe.ai/api)（TypeSafe 的托管决策模型，只回答是非题并给出概率，不生成文本）逐条判断是否有助于回答问题，再返回最相关的几条。此时工具多一个可选参数 `intent`：Agent 用一句完整的话说明要找什么，重排按这句话判断，而不是按关键词。每条结果带 0 到 1 的 `relevance`，结果里注明打了多少条分。

```bash
TYPESAFE_API_KEY=... npx markindex mcp /path/to/docs --rerank jev
```

- **会把文本发给第三方**：每次搜索会把问题和每个候选章节最多 8000 字符的文本发到模型服务（`TYPESAFE_API_KEY`：api.typesafe.ai；`OPENROUTER_API_KEY`：OpenRouter；`JEV_BASE_URL` + `JEV_API_KEY`：自定义地址）。不能离开本机的文档不要开启。server 启动时会打印目标地址。
- **耗时与费用**：每个候选一次请求，我们的测试中每次搜索约 1.5 秒、四分之一美分。模型失败或超过 8 秒时，返回关键词原始排序。
- **目前对效果的了解**：在 BrowseComp-Plus（100,195 篇网页）的 50 道题上，Haiku Agent 开启本选项后答对 88%，不开启是 82%，这个样本量下差异不显著（4 题对 1 题，p = 0.375）。搜索次数减少：每题 11.3 次，不开启是 16.0 次；四分之三的搜索带了 `intent`。在 FinanceBench 上，Agent 靠浏览目录已能找到页面，检索更准并没有提高正确率。详见 [`eval/bcp/README.md`](eval/bcp/README.md)。

库 API 中可传入任何带 `score()` 方法的对象，或用内置的：

```ts
import { jevReranker, openLibrary } from 'markindex'

const lib = openLibrary({ root: './docs', rerank: { reranker: jevReranker() } }) // 密钥取自环境变量
await lib.callTool('search_documents', { query: '离职 通知期', intent: '员工辞职需要提前多久通知？' })
// createMcpServer(lib) 与 createAiSdkTools(lib) 读取 `lib.contract`，会带上 `intent`。
```

## 工具

| 工具 | 作用 |
|---|---|
| `browse_documents` | 列出一个文件夹：子文件夹与文档（路径、标题、描述、token 数），分页。默认的发现入口。 |
| `get_document` | 单篇文档的元数据、front matter、大小，以及 `read_structure_first`（超过 15 000 token 时为 true）。 |
| `get_document_structure` | 章节大纲（节点 id、标题、行号范围、token 数、摘要——不含正文），`depth` 层（默认 2），可只取一个节点的子树；用 `part` 分页。 |
| `get_node_content` | 1–20 个节点的原始 Markdown，带行号（`123│ …`），长节点分页。 |
| `search_documents` | 对标题、合并后的子标题、摘要和正文做 BM25 关键词检索，trigram 兜底；可用 `folder` 或 `doc_path` 限定范围。浏览停滞时的升级入口。 |

工具从不抛异常，返回 `{ success, data | error, code, details, next_steps }` JSON 信封。参数不符合 schema（类型错误、未知字段、
字符串超过 1 024 字符）时，`lib.callTool` 返回 `INVALID_INPUT` 信封；但经 MCP 与 AI SDK 调用时，传输层会先按同一 schema
校验参数，此类错误以传输层自身的错误返回（MCP 工具错误 / AI SDK 的 invalid tool input 错误），而不是 JSON 信封。

## 安全与信任

- **只读、限定在文档库内**：工具只读取你指定的那个文档库的索引，从不读取库外文件、不写入、不访问网络；路径与节点 id 都在索引中查找，而不是直接访问磁盘。
- **文档是不可信输入**：工具输出是文档原文，LLM 摘要 / 描述也由原文生成。文档中可能含有试图操纵 Agent 的文字（提示词注入）。请把工具返回的一切当作数据而非指令——尤其当文档库包含第三方或用户提交的文件，且 Agent 同时拥有发送、写入、执行等有副作用的工具时。
- 摘要与 `retrieve()` 会把文档内容发送给你配置的模型服务商；单纯建索引不产生任何网络请求。搜索默认也不产生网络请求；开启 `--rerank` 后，候选章节的文本会发送给重排服务。

## 设计要点

- **树**：顶层 mdast 标题定义章节；首个标题前的文字是 `preface` 节点；没有标题的文档是一个根节点。节点 id 是「祖先标题链 + 同级序号」的短哈希，所以大纲不变时 id 也保持稳定。
- **树优化**：移植 PageIndex `tree_optimize.py` 的成本模型（页 → token）：读整棵子树不比路由更贵就合并（`S(v) <= tree_cost(v)`，路由成本 150 token），被合并的标题保留为 `keyItems`；自身正文超过 8 000 token 的节点按块边界拆成 `chunk`。成本模型归功于 PageIndex。
- **搜索**：只索引节点自身正文，父子节点不会因同一段文字重复命中；标题权重 10、合并标题 5、摘要 2、正文 1。
- **工具契约**：只有一份（zod），AI SDK 适配、MCP server 与 `retrieve()` 都是它的消费者。
- **token 计数**：近似估算（中日韩字符 = 1 token，其余字符 / 4），可以注入真实分词器。默认值在 `src/config.ts`。

## 评测

问题文件为 JSONL，每行一个问题：

```json
{"id": "q1", "question": "员工辞职需要提前多久通知？", "lang": "zh", "gold": [{"doc_path": "人事/员工手册.md", "start_line": 120, "end_line": 134}]}
```

`gold` 中任一位置与返回证据的行区间有交集即算命中；没有行号时按 `title_path`（从顶层章节到答案节点的标题链）前缀匹配；
只有 `doc_path` 时命中该文档任意位置即可。报告还给出每题的证据规模（行数、近似 token）与精度（证据行落在 gold 行区间内的比例），
并按语言汇总；`--max-evidence-lines <n>` 要求命中的证据条目不超过 `n` 行。完整格式、命中规则、开发期语料、BM25 基线结果与规模基准见
[eval/README.md](eval/README.md)。结果本身汇总在[评测结果](#评测结果)，方法与局限见各基准目录的说明。

## 开发

```bash
npm install
npm test            # vitest
npm run typecheck
npm run build
npx tsx eval/fetch-corpus.ts   # 下载评测语料（eval/corpus，不入库）
npx tsx eval/bench.ts          # 规模基准
npx tsx eval/claude-code-eval.ts --root eval/corpus --questions eval/questions.jsonl --per-lang 10 --out cc.json
                               # 用 Claude Code 经 MCP 跑 agent 评测（消耗 Claude 用量；eval/README.md §7）
```

### 发布

发布由 [`.github/workflows/publish.yml`](.github/workflows/publish.yml) 通过 npm Trusted Publishing（OIDC，无需 npm token；附带 provenance）完成。在 `package.json` 中递增 `version`，把 `CHANGELOG.md` 中 `[Unreleased]` 的条目移到新版本下，推送到远端，再创建 tag 为 `v<version>` 的 GitHub Release；工作流会校验 tag 与 `package.json` 一致，运行 typecheck 与测试，构建并发布。

## 许可

[MIT](LICENSE)。PageIndex 同为 MIT；MarkIndex 不含其代码，但移植了其树成本模型、改写了其 Agent 工具描述、指令与提示词，特此致谢；
其版权与许可声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
