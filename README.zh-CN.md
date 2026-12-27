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

## 评测结果

FinanceBench，150 道关于美国上市公司年报的问题，367 份文件全部放在一个库里，每一行都用同一个评委（[方法、表格与配对检验](eval/financebench/README.md#controlled-baselines-same-model-same-judge)）：

| 方案 | 正确率 | 整次运行的花费 |
|---|---:|---:|
| 向量检索取前 20 页，调用一次模型（Sonnet 5.5） | 67.3% | $21.35 |
| **Agent 加 MarkIndex（Sonnet 5.5）** | **88.0%** | **$8.45** |
| **Agent 加 MarkIndex（Haiku 5.5）**，四次运行 | **84.0% 到 90.7%** | **约 $1.70** |
| Agent 在平铺切块上用 BM25（Sonnet 5.5） | 89.3% | $7.07 |

- **Agent 加关键词索引胜过向量检索**：高 20.7 个百分点，花费是后者的 40%；小模型每题约一美分。
- **起作用的不是章节树**：Agent 在平铺切块上的成绩相同，提升来自让模型自己搜、读、再搜。这个结果我们照实写出来；在 QASPER 上，一次检索就能找到证据，三种方案没有差别。
- **循环里换成向量检索也不会更好**：同一个平铺切块 agent，把搜索工具换成向量检索，得 96.7%；同一天 BM25 是 95.3%，MarkIndex 是 94.0%，两两都没有显著差别。换成 GPT-5.6-terra（Codex CLI），平铺切块和 MarkIndex 分别是 88.0% 和 86.7%，同样没有差别。
- **agent 只在同一天内比较**：上表是 2026-11-12 的结果。2026-11-30 原样重跑（其间 agent 运行环境升级了两次），Sonnet 的 agent 各多答对 9 题（94% 到 97%），而单次检索基线仍是 67%。Sonnet 同一天的几次运行最多相差 2 题，Haiku 最多相差 8 题。
- **建索引几乎没有成本**：这 367 份文件（180 万行）在笔记本 CPU 上几分钟建完，不调模型，也没有 embedding 步骤。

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

从源码安装：

```bash
git clone https://github.com/jackjin1997/markindex.git && cd markindex
npm install && npm run build
node dist/cli.js --help          # 或 `npm link` 得到 `markindex` 命令
```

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
markindex eval ./docs --questions questions.jsonl --mode bm25 --out report.json
markindex eval ./docs --questions questions.jsonl --mode agent --model anthropic:claude-sonnet-5-5 --out report.json
markindex eval ./docs --questions questions.jsonl --mode agent --model anthropic:claude-sonnet-5-5 --rpm 50 --tpm 40000
```

**限速**：调用默认受并发数（eval 的 `--concurrency`；摘要为 8）和 AI SDK 重试约束，后者已经会遵循 429 / 5xx 响应里的
`retry-after` / `retry-after-ms`（上限 60 秒）。要压在服务商配额以内，可再加客户端限速：`index` 用 `--summary-rpm` / `--summary-tpm`，
`eval`（agent 模式）用 `--rpm` / `--tpm`。`rpm` 限制任意滑动 60 秒窗口内的请求数，`tpm` 限制窗口内**估算的输入** token 数；
同一次运行的所有文档（index）或所有问题（eval）共用一份额度，排队的调用按先后顺序放行。输入 token 按提示词文本估算
（中日韩字符约 1 个 token 一个字，其余约 4 个字符 1 个 token），请在真实配额下留出余量；输出 token 与工具定义不计入。
单个请求超过 `tpm` 时仍会放行（独占整个窗口）。库 API 中给 `summarizeDocument` / `indexLibrary({ summary })` 或 `retrieve()`
传 `rateLimit: { requestsPerMinute, inputTokensPerMinute }`；复用同一个对象即共用额度。

所有命令都接受 `--db <file>` 指定索引文件。索引请放在本地磁盘：写锁依赖硬链接，SQLite 使用 WAL 模式，二者在 exFAT、
SMB / NFS 共享或其他网络卷上都不可靠；文档放在这类卷上时，文档原地不动，用 `--db` 指向本地路径
（如 `--db ~/.cache/markindex/docs.db`）。

索引是增量的：按内容哈希比较，只重建新增或改动的文档，删除的文件会被清理，摘要按节点内容哈希缓存。扫描 `.md` 与
`.markdown`（不含 `.mdx`）；以下路径会被忽略：文档库自身各级目录下 `.gitignore` 文件匹配的路径（不读取全局 git excludes 与
`.git/info/exclude`）、库根目录下可选的 `.markindexignore` 文件（语法相同，用于不想写进 `.gitignore` 的规则）匹配的路径，
以及 `--ignore <pattern>` 选项（gitignore 语法，相对库根，可重复；库 API 为 `ignore: string[]`；`mcp --reindex-on-start` 同样支持）
匹配的路径（开头的 `./` 会被去掉，开头的 `/` 与 gitignore 一样表示锚定到库根，绝对文件系统路径或 `../` 会报错）。
这几类来源只会增加排除：`.markindexignore` 或 `--ignore` 中的 `!` 规则不能重新包含被 `.gitignore` 排除的路径。
变为被忽略的文档会在下一次运行时从索引中删除。跳过 `.git`、`.markindex` 等点目录，不跟随符号链接。同一时间只允许一个写进程（第二个 `index`
立即失败），MCP server 等读取方不受阻塞。索引由旧版本 MarkIndex 或不同的建树参数生成时，下一次 `index` 会重建全部文档
（输出 `full rebuild: …`，报告中带 `rebuilt`），已缓存的摘要会被复用。

**PDF / HTML 转换产物的分页符**：转换器常在一页最后一段之后紧跟一行 `---` 作为分页，CommonMark 会把它读成 setext 标题，
整段文字变成二级标题。`index` 发现文字跨多行或超过 120 个字符的 setext 二级标题时会给出警告（标准输出 `warning <path>: …`，
JSON 报告中的 `warnings`）。这类文档库请加 `--no-setext`（`mcp --reindex-on-start` 同样支持；库 API 为 `setext: false`）：
`---` 按分隔线、`===` 按普通文字处理。该设置保存在索引中：之后不带该参数的运行（`index`、`mcp --reindex-on-start`、`Library.index()`）会沿用它；
要重新开启请传 `--setext`（库 API 为 `setext: true`）。改变该设置会重建整个索引。

## 库用法

```ts
import { generateText, stepCountIs } from 'ai'
import { anthropic } from '@ai-sdk/anthropic'
import { AGENT_INSTRUCTIONS, createAiSdkTools, openLibrary, retrieve } from 'markindex'

const writer = openLibrary({ root: './docs', readonly: false })
await writer.index()
writer.close()

const lib = openLibrary({ root: './docs' })
await lib.callTool('search_documents', { query: '劳动合同 解除' }) // JSON 信封字符串

// 方式一：你的 Agent 自己调用工具
await generateText({ model: anthropic('claude-sonnet-5-5'), system: AGENT_INSTRUCTIONS, tools: createAiSdkTools(lib), stopWhen: stepCountIs(15), prompt: '员工辞职需要提前多久通知？' })

// 方式二：内置检索循环，只返回原文证据（按行号从索引回读），不生成答案
const { evidence } = await retrieve(lib, '员工辞职需要提前多久通知？', { model: anthropic('claude-sonnet-5-5') })
```

## 接入 MCP

先 `npx markindex index /path/to/docs`，然后注册服务。MarkIndex 也已上架[官方 MCP Registry](https://registry.modelcontextprotocol.io)（`io.github.jackjin1997/markindex`），支持 Registry 的客户端可以直接从那里安装（启动命令为 `npx markindex mcp <docs_dir> --reindex-on-start`）。

- Claude Code：`claude mcp add markindex -- npx markindex mcp /path/to/docs`
- Cursor（`~/.cursor/mcp.json`）：

```json
{ "mcpServers": { "markindex": { "command": "npx", "args": ["markindex", "mcp", "/path/to/docs"] } } }
```

### 用在 Obsidian 笔记库上

笔记库本身就是一个 Markdown 文件夹，可以直接当作文档库：

```bash
npx markindex index ~/vault
claude mcp add vault -- npx markindex mcp ~/vault --reindex-on-start
```

`--reindex-on-start` 会在每次启动时更新上次之后改过的笔记，没改的跳过。在官方的 [Obsidian Help 库](https://github.com/obsidianmd/obsidian-help)（181 篇英文笔记，1.8 万行）上，笔记本电脑首次建索引约 3 秒，没有改动时启动不到 1 秒。

MarkIndex 不会改动你的笔记。它只生成一个索引文件，默认在 `<vault>/.markindex/index.db`；两条命令都加 `--db <file>` 可以把它放到库外面，库如果用 git 管理，把 `.markindex/` 加进 `.gitignore`。不想让 agent 读到的文件夹（比如日记），写进库根目录的 `.markindexignore`，语法同 gitignore。

Obsidian 自己的语法会怎样：

| 笔记库里 | MarkIndex 里 |
| --- | --- |
| 标题 | 变成 agent 浏览的章节树，引用时带行号范围 |
| 正文里的 `[[双链]]`、`![[嵌入]]`、callout、`#标签` | 作为文字保留，可以搜到；不会顺着链接跳转，不展开嵌入，没有反向链接图 |
| 属性（YAML front matter） | 由 `get_document` 随笔记元数据返回，不参与搜索 |
| `.canvas`、`.base`、PDF、图片 | 不索引，只处理 Markdown |
| Dataview 等插件查询 | 保留为代码块，不执行 |

搜索按关键词匹配，不按语义：能找到和查询有相同词的笔记，中文、英文或混排都可以。agent 会通过换词重搜和浏览文件夹来弥补，所以文件夹和笔记的名字起得清楚会有帮助。

### 作为 Agent Skill 使用（走 CLI，不起 MCP 服务）

能执行 shell 命令的 agent 可以直接装仓库里的 [Agent Skill](https://agentskills.io)：[`skills/markindex`](skills/markindex/SKILL.md)。它教 agent 给文件夹建索引，用 `search` 和 `tree` 定位章节，再从原文件读出对应行，并按 `[doc_path, L<start>-<end>]` 引用。

```bash
npx skills add jackjin1997/markindex
```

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

`browse_documents`（按文件夹浏览，默认发现入口）、`get_document`（元数据与是否需要先看结构）、
`get_document_structure`（不含正文的章节树，默认 2 层，可只展开某节点）、`get_node_content`（带行号原文，长节点分段）、
`search_documents`（BM25 + trigram 兜底，可限定文件夹或文档）。

工具从不抛异常，返回 `{ success, data | error, code, details, next_steps }` JSON 信封。参数不符合 schema（类型错误、未知字段、
字符串超过 1 024 字符）时，`lib.callTool` 返回 `INVALID_INPUT` 信封；但经 MCP 与 AI SDK 调用时，传输层会先按同一 schema
校验参数，此类错误以传输层自身的错误返回（MCP 工具错误 / AI SDK 的 invalid tool input 错误），而不是 JSON 信封。

## 安全与信任

- **只读、限定在文档库内**：工具只读取你指定的那个文档库的索引，从不读取库外文件、不写入、不访问网络；路径与节点 id 都在索引中查找，而不是直接访问磁盘。
- **文档是不可信输入**：工具输出是文档原文，LLM 摘要 / 描述也由原文生成。文档中可能含有试图操纵 Agent 的文字（提示词注入）。请把工具返回的一切当作数据而非指令——尤其当文档库包含第三方或用户提交的文件，且 Agent 同时拥有发送、写入、执行等有副作用的工具时。
- 摘要与 `retrieve()` 会把文档内容发送给你配置的模型服务商；单纯建索引不产生任何网络请求。搜索默认也不产生网络请求；开启 `--rerank` 后，候选章节的文本会发送给重排服务。

## 设计要点

- 树优化移植 PageIndex `tree_optimize.py` 的成本模型（页 → token）：读整棵子树不比路由更贵就合并（`S(v) <= tree_cost(v)`，路由成本 150 token），被合并的标题保留为 `keyItems`；自身正文超过 8 000 token 的节点按块边界拆成 `chunk`。成本模型归功于 PageIndex。
- 只索引节点自身正文，父子节点不会因同一段文字重复命中；标题权重 10、合并标题 5、摘要 2、正文 1。
- 工具契约只有一份（zod），AI SDK 适配、MCP server 与 `retrieve()` 都是它的消费者。

## 评测（供内部验收）

问题文件为 JSONL，每行一个问题：

```json
{"id": "q1", "question": "员工辞职需要提前多久通知？", "lang": "zh", "gold": [{"doc_path": "人事/员工手册.md", "start_line": 120, "end_line": 134}]}
```

`gold` 中任一位置与返回证据的行区间有交集即算命中；没有行号时按 `title_path`（从顶层章节到答案节点的标题链）前缀匹配；
只有 `doc_path` 时命中该文档任意位置即可。报告还给出每题的证据规模（行数、近似 token）与精度（证据行落在 gold 行区间内的比例），
并按语言汇总；`--max-evidence-lines <n>` 要求命中的证据条目不超过 `n` 行。完整格式、命中规则、开发期语料、BM25 基线结果与规模基准见
[eval/README.md](eval/README.md)。

**核心结果（n = 30，Claude Code sonnet，只开放 MarkIndex 的 5 个 MCP 工具）**：30/30 题都找到了标准答案段落（首位命中 93.3%），
平均引用 15 行，其中 88.6% 落在标准答案区间内；同一批问题上 BM25 top-5 命中 73.3%、平均 209 行（精度 12.8%）。Agent 平均每题约 3 轮
（[详情与局限](eval/README.md#7-results-agent-mode-via-claude-code)）。

**FinanceBench（公开基准）**：在它的 150 道 SEC 财报公开题上，把基准仓库里全部 367 份财报放进同一个库、用同样的 agent 设置，
复核后 **92.0%** 的答案正确（三个判分模型多数票为 88.7%）。作为参照，FinanceBench 论文中 GPT-4-Turbo 共用一个向量库时为 19%，
Mafin2.5（PageIndex）自报 98.7%。这个对比没有控制模型和判分方式（[方法、判分与局限](eval/financebench/README.md)）。
在题目用到的 84 份财报上，用同一个模型、同一个判分、同一天各跑一次，PageIndex 0.8.13 为 90.0%，MarkIndex 为 87.3%
（6 题对 2 题，p = 0.29），PageIndex 每题读入的 token 是 2.5 倍
（[细节与局限](eval/financebench/README.md#pageindex-on-the-same-questions-model-and-day)）。

**同模型、同判分的对照**：同样的题目上，MarkIndex agent 在单个判分模型下为 88.0%；同一个模型一次性读入向量检索的前 20 页为 67.3%，
花费是前者的 2.5 倍。提升来自 agent 循环加低成本的关键词索引，而不是章节树：agent 用普通 BM25 分块也能到 89.3%，
MarkIndex 去掉导航工具后同样是 88.0%。在 [QASPER](eval/qasper/README.md) 上，一次性检索本来就能找到证据，各种设置表现相近（89%–93%）。
[表格与检验](eval/financebench/README.md#controlled-baselines-same-model-same-judge)。

## 许可

[MIT](LICENSE)。PageIndex 同为 MIT；MarkIndex 不含其代码，但移植了其树成本模型、改写了其 Agent 工具描述、指令与提示词，特此致谢；
其版权与许可声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
