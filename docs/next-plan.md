# dsh-cmdk 下一步计划（0.13.2 → 1.0）

> 写于 2026-12-01。基线是实测值，不是回忆值：每个数字都在第 1 节标了怎么来的。
> 上一版这份稿子覆盖 0.12.1 → 1.0；0.12.1、0.13.0、0.13.1 都已发出，所以这一版从 0.13.2 起算。
> 更早的战略稿 `docs/upgrade-plan.md` 是 0.4 时代写的，只当能力清单看。

---

## 0. 一句话判断

功能面已经够宽（会话 / 全文 / 文件 / 插件 / 外观 / 计算器 / 预览），**接下来不铺新面**。

上一轮补的是「缺的链路」（文件能看一眼）。这一轮要补的是**已经写了一半、但没接完的线**——面板里现在有四处代码躺在那里，看起来能用，实际没接到用户手上：

1. 使用统计页把内部键名 `cmd:settings` 当标题显示，而且整行点不动；
2. 帮助页的「最常用的 12 项」里那个 12 是手写常量，不是 `buildUsage` 真正切的条数；
3. provider 行允许带 `preview`，`normalizeProviderRow` 也老老实实留了字段，但 `providerItem` 从不投递，`Space` 按了没反应；
4. 文档承诺「provider `search` 超过 150 ms 丢弃本次结果」，这条最脆的降级路径**一个断言都没有**。

四个都是小改动，但都属于「用户按了没反应」那一类，比新功能更该先修。

修完之后才轮到记忆层（历史 + 收藏）和可编排（参数化命令 + `/ask`）。生态项（SDK / host tool / 虚拟列表）仍然等接口稳定——现在做等于把接口冻在错误形状上。

---

## 1. 基线（2026-12-01 实测）

| 项 | 值 | 怎么来的 |
| --- | --- | --- |
| 版本 | `0.13.1`（npm `latest` 也是 0.13.1） | `package.json`、`npm view dsh-cmdk version` |
| 发布状态 | tag `v0.13.1` 已推；GitHub Release 已建；HEAD CI 绿 | `git tag --sort=-creatordate`、`gh release list`、`gh run list` |
| 测试 | 13 个文件 / 318 条断言，全 PASS | `npm run verify` |
| 代码量 | `client.js` 4855 行、`index.js` 1021 行 | `wc -l` |
| Host 路由 | 九条：`/cmdk/{info,sessions,message,workspaces,files,file,open-profile,plugins,plugin}` | `grep "path: ROUTE"` in `index.js` |
| 配置项 | 10 个：`contentDepth / fullText / snippets / resultLimit / previewLines / calc / frecency / pluginCommands / hotkey / disabledProviders` | `DEFAULT_CONFIG` in `client.js:570` |
| 本地存储键 | 5 个：`/recent`、`/file-root`、`/files`、`/config`、`/font-text` | `grep "dsh-cmdk/"` in `client.js` |
| i18n | `STRINGS.zh` 与 `STRINGS.en` 各 240 键，键集完全一致 | `tests/i18n.test.cjs` |
| 已知遗留 | 无 TODO / FIXME；GitHub 无 open issue | `grep`、`gh issue list` |
| 路线图进度 | P0 全交付；P1 交付 #7 #8；P2 未开始 | `docs/upgrade-plan.md` 第九节 |

### 1.1 已交付（本轮之前）

| 版本 | 内容 | 落点 |
| --- | --- | --- |
| `0.12.1` | 删重复函数声明、追问引用逐行 `>`、重复声明守卫测试 | commit `616d982` |
| `0.13.0` | 文件预览 + 插件 README（`GET /cmdk/file`、统一查看面板、`Space` 入口、预览行数档位） | commit `f1fe216` |
| `0.13.1` | 「最近使用」排序不再抖（`byFrecency` 全序比较器）、补英文界面缺的 5 个 `jump*` 键、新增 `tests/i18n.test.cjs` | commit `ac0492c` |
| `0.13.2` | 第 2 节四处「写了一半」全部接完：统计页显示真名字且可回车回填、`USAGE_LIMIT` 双处共用、provider `preview` 真正投递、150 ms 超时等四条降级补断言；外加 CI actions v7、`cordis.patch.yml` 注释、`flow-usage` 第五条验收流程 | 见本文件 3.1 的交付记录 |

`0.13.1` 的起因值得记一笔：0.13.0 推上去之后 CI 是**红的**（run `46418526760`，`FAIL usage is weighted, not alphabetical`），约每 20 次错 1 次。根因是 `bumpRecent` 连打三次落在同一毫秒，`at` 与 `count` 全相等 → `frecency` 相等 → 比较器返回 0 → `sort` 保留 `Object.keys` 的插入序。断言靠「碰巧的插入顺序」通过，所以测试和被测行为都很脆。

---

## 2. 体检发现：四处「写了一半」（先修）

### 2.1 使用统计页显示内部键名，且行点不动

`buildUsage()`（`client.js:2438`）里：

```js
return item('usage:' + entry.key, 'system', entry.key, sub, null, null, { badge: String(count) });
```

第三个参数是行标题，直接用了 `entry.key`。实测输出：

```
{"key":"usage:cmd:settings","title":"cmd:settings","run":"object","badge":"3"}
{"key":"usage:ext:alpha:go","title":"ext:alpha:go","run":"object","badge":"2"}
```

用户看到的是 `cmd:settings` 这种内部键名，不是「打开设置」。第五个参数 `run` 传 `null`，所以 `↵` 什么都不做，整行是死的。

**处理**：`bumpRecent` 写入时把 `title` 一起存（`{ count, at, title }`）；读取时旧数据没有 `title`，回退到「按 key 在当前 catalog 里查标题」，再查不到才显示 key。零迁移、旧记录不会炸。

行的 `run` 改成**把该项填回搜索框**（不是直接执行）——统计页的目的是「我又想用它了」，误触执行比多点一次更贵。与 0.14.0 历史组的交互保持同一语义。

### 2.2 帮助页的条数是硬编码

`client.js:2197`：

```js
item('help:usage', 'system', t.usageOpen, t.usageSub.replace('{n}', '12'), () => ({ ... }))
```

而 `usageSub` 文案是「最常用的 {n} 项（只存在本机）」，`buildUsage` 实际 `slice(0, 12)`。两个 12 现在是巧合对上的，改任一处就会说谎。

**处理**：提 `var USAGE_LIMIT = 12;`，`buildUsage` 的 `slice` 和帮助页的 `{n}` 都引它。断言：改动 `USAGE_LIMIT` 后两处同步（喂一个替代值跑一遍）。

### 2.3 provider 的 `preview` 被静默丢弃

`normalizeProviderRow()`（`client.js:840`）认真保留了字段：

```js
preview: typeof row.preview === 'function' ? row.preview : null,
```

但 `providerItem()`（`client.js:2168`）从头到尾没有读它。实测：`normalized keeps preview: function` → `entry.preview: undefined`。

也就是说第三方 provider 声明了 `preview` 也永远按不出预览。全仓真正挂了 `preview` 的只有两处：文件行（`client.js:2537`）和 `action:preview`（`client.js:1692`）。

**处理**：`providerItem` 里补

```js
if (row.preview) entry.preview = () => row.preview(ctx);
```

`runPreview()`（`client.js:3808`）已经有 try/catch 和 Promise 支持，不用改。README 的 v2 示例补一行 `preview` 的说明——**先投递，再写文档**，顺序别反。

> 注意措辞：README 目前没承诺过 provider `preview`，所以这不算「对外的欠账」，是内部协议支持了一半。修它成本 3 行，不修等于留一个「以为能用」的坑。

### 2.4 「150 ms 超时」零覆盖

`client.js:723`：

```js
var PROVIDER_TIMEOUT = 150;
```

README `README.md:175` 写着「`search` 超过 **150 ms** 未返回就丢弃本次结果，抛错只影响该 provider」。而 `grep -rn "PROVIDER_TIMEOUT" tests/` 是 **0 命中**——超时、abort、抛错、返回非数组，四条降级路径一条断言都没有。这是整个 provider 协议里最容易坏的路径，也是唯一会让面板卡住不动的路径。

**处理**：

1. `runProviderSearch()` 的超时值改成可选参数，默认 `PROVIDER_TIMEOUT`：`function runProviderSearch(text, signal, limit, onlyId, timeout)`。生产调用点不传，行为不变；测试传 5 ms，不用真等 150 ms。
2. `tests/extensions.test.cjs` 补 4 条：超时后 resolve 且不含该 provider 结果、abort 后不再写入、`throw` 只丢自己、返回非数组当空。
3. 顺带断言「超时也 resolve 不 reject」——reject 会冒到 `Promise.all`，整屏空掉。

### 2.5 顺手记两条小账（同一版里处理，不值得单独发版）

- `.github/workflows/ci.yml` 的 `actions/checkout@v4` / `actions/setup-node@v4` 每次跑都留一条 Node 20 弃用 annotation（上游已到 v7.x）。升上去，让绿就是干净的绿，别让真警告淹没在噪音里。
- `cordis.patch.yml` 头注释还写「two small host routes (profile directory lookup + native folder open)」，实际九条。改注释。

---

## 3. 版本排期

### 3.1 `0.13.2` — 把写了一半的接完（patch，约 0.5 天）

**范围就是第 2 节，五个小件，不夹带任何新功能。**

1. `bumpRecent` 存 `title` + `buildUsage` 三级回退（存的值 → catalog → key）；usage 行 `↵` 填回搜索框；
2. `USAGE_LIMIT` 常量，`buildUsage` 与 `help:usage` 共用；
3. `providerItem` 投递 `preview`；
4. `runProviderSearch` 超时参数化 + 4 条降级测试；
5. CI actions 升级、`cordis.patch.yml` 注释订正。

**验收**

- `npm run verify`：318 条旧断言全过，总数只增不减（预计 +10 左右）；
- 新断言覆盖：旧格式 `recent`（无 `title`）渲染不炸、catalog 里查不到的 key 回退成原字符串、`USAGE_LIMIT` 改动后帮助页同步、provider `preview` 能按出面板、超时/abort/throw/非数组四条；
- `npm pack --dry-run` 清单仍是 20 个文件（本版不加文件）；
- CHANGELOG「修复」段写清「用户可见变化」：统计页显示中文名、能按回填、provider 预览生效；
- 发布四件套：`npm publish` → commit（`fix:` 前缀）→ push → tag `v0.13.2` → push tags → GitHub Release。

**交付记录（2026-12-04）**

五件全做完，实测口径：

| 项 | 计划 | 实际 |
| --- | --- | --- |
| 断言总数 | 318 → 约 +10 | **345**（14 个文件；新增 `tests/provider-contract.test.cjs` 16 条，`first-screen` 30 → 41） |
| 验收流程 | 四条 | **五条**（新增 `flow-usage`，五条全 PASS，报告 `ui-check-report/20261204-091840/`） |
| 打包清单 | 20 个文件 | 20 个（`tests/ui/flow-usage.template.json` 与 `tests/provider-contract.test.cjs` 不进产物） |
| 兼容面 | 旧 `recent` 不带 `title` 必须能读 | 已覆盖：渲染不炸、按 key 回退、副标题注明「旧记录」，并写进 `flow-usage` 的 `initScripts` |

两处与计划的偏差，都写在这里免得下次重踩：

1. **`providerItem` 没有做「provider 级 `preview` 兜底」**。写的时候顺手加过一版，随后整段撤掉——patch 版不夹带新 API，留给 0.15.0。降级路径只补 `runProviderSearch` 的超时参数化。
2. **`tests/ui/run.sh` 从 `127.0.0.1` 换到 `localhost` + 固定端口**。这是验收环境的问题，不是插件的问题：dsh web 每次启动按「主机 + 端口」下发一个 `dsh-auth-*` cookie，浏览器 profile 跨运行保留；端口每次都变，cookie 只增不减，攒到 62 个 / **16678 字节**时 Cookie 头越过 Node 的 **16 KB** 请求头上限，五条 flow 在页面脚本执行前一起收到 **431**。换 cookie 域 + 固定端口（`CMDK_UI_PORT`，默认 39871）后同名覆盖，实测两次连跑都 PASS、`localhost` 域下 cookie 恒为 1–2 个。

**风险**：`recent` 存储格式加了字段。旧数据必须能读——这是本版唯一的兼容面，测试里要显式喂一份 0.13.1 格式的 JSON。

### 3.2 `0.14.0` — 记忆层：搜索历史 + 收藏（约 1 天）

**为什么**：面板每天开几十次，但只记得「你点过哪一行」（frecency），不记得「你搜过什么词」。同一个查询每天重打一遍，是当前最频繁的浪费。0.13.2 已经把统计页的「填回」语义打通，历史组可以直接复用。

**范围**

1. `dsh-cmdk/history`：最多 30 条 `{ q, at, mode }`，同词去重（保留最近时间），只在「查询非空且真的执行了某一行」时写入——不能把每次按键记成历史。
2. 空查询首屏新增「最近搜索」组（最多 5 条）：`↵` 把词填回输入框（不直接执行，避免误触），`→` 提供「删除这条 / 清空历史」。
3. `dsh-cmdk/pins`：最多 20 条 `{ key, title, sub, group, at }`。任意行 `→` 菜单加「收藏 / 取消收藏」；首屏「收藏」组置顶；目标不存在时显示灰行并在 `↵` 时说明原因（会话被归档、插件被卸载）。
4. 设置 → 搜索：新增「搜索历史」「收藏」两个开关 + 「清空记忆」。
5. 与外接 provider 的边界：收藏 key 以 `providerId:commandId` 存，provider 未注册时按第 3 条的灰行处理。

**首屏顺序**（定死，写进断言）：收藏 > 最近搜索 > 最近使用 > 会话。

**验收**：历史写入/去重/上限/清空、只在执行时写入、收藏往返、失效目标降级、首屏顺序、设置开关生效；`tests/memory.test.cjs`（新文件，`tests/run.cjs` 按 `/\.test\.(cjs|mjs)$/` 自动发现，不用改 runner）；`ui-check` 四条 flow。

**风险**：又多两个存储键，和 `/recent` 一样要防「JSON 坏了就当空」。清空必须是真删（`removeItem`），不是写空数组——空数组会让「记忆已清空」和「从没用过」长得一样。

### 3.3 `0.15.0` — 可编排：参数化命令 + 追问入口（约 2 天）

**范围**

1. `registerProvider` 的结果项支持 `input: { name, type: 'text' | 'number' | 'choice', choices, optional, placeholder }`；`run` 可以返回 `{ input }`，面板进入第二段输入并支持返回上一层（`Esc`）。README 的 `run` 返回值表已经有 `{ input: { title, value, submit } }` 这一行，本版把它从「一个自由文本」扩成「结构化参数」，属于兑现已有约定。
2. 先只给三个内置命令用，验证协议够不够：新建会话（预设 + 工作区）、导出 Markdown（目录）、插件启停（按名字）。
3. `/ask <问题>`：回车新建会话并把问题作为 prompt 预填；空 `/ask` 显示用法。与现有「就此追问」共用同一个 `startSession` 封装。当前 `client.js` 里 `/ask` 完全没实现（`grep -c "'/ask"` = 0）。
4. 顺带做单位换算 / 时间戳转换（挂在 `=` 计算器模式里，`calc` 开关控制），这两项是 P1 #12 里唯一没有隐私成本的部分。
5. 文档补「带参数的命令」一节，第三方照抄即可。

**不做**：每命令自定义快捷键。现有 `⌘1–9` 是位置语义、模式前缀是首字符语义，再叠一层用户键位只会制造冲突。

### 3.4 `1.0.0` — 生态与性能（约 3–4 天）

按依赖顺序，前一项不为后一项让路：

1. **SDK 包** `@dsh-cmdk/sdk`：`registerProvider` 的类型定义（JSDoc + `.d.ts`）、运行时校验、10 行接入示例。0.15.0 把参数协议定死之后才能冻结类型。
2. **Host `cmdk` 工具**：给 agent 一个 `search` / `run` 能力，复用同一套 `sessionQuery`，不新开索引。
3. **零代码接入**：扫描其它插件 `package.json` 的 `dsh.cmdk` 字段，生成命令清单并进 `?` 帮助页。
4. **性能：先看基线，再决定做不做。** 已测：`buildRoot` 在 5000 会话 + 5000 命中的目录下 **0.1346 ms/次**（10 次平均）。离 16 ms/帧差两个数量级，**虚拟列表暂时不做**——真到万级、或加了「最近搜索 / 收藏」两组之后复测超过 8 ms，再按基线决定上不上。Worker 匹配同理，没有大于 8 ms 的主线程实测就不碰。
5. **源文件拆分**：`client/` 五六个文件 + 一段 30 行拼接脚本（不引 bundler），产物仍是单文件 `client.js`。拆文件放在最后，是因为 SDK 落地后接口才稳定，早拆只会拆错边界。

---

## 4. 明确不做（附原因）

| 项 | 原因 |
| --- | --- |
| 批量选择 / 批量归档（P1 #9） | 归档失败没有回滚语义，误操作代价高；等宿主提供事务或撤销再说 |
| 每命令自定义快捷键（P1 #11） | 与 `⌘1–9`、模式前缀的语义冲突，收益窄 |
| 剪贴板历史（P1 #12 后半） | 需要常驻监听与系统权限，隐私成本与「只读本机、不上传」的定位冲突；单位换算 / 时间戳已并入 0.15.0 |
| 本地指标 / 遥测（P2 #19） | 没有闭环消费方，先不采集 |
| 虚拟列表（P2 #18 前半） | 实测 0.13 ms/次，没有基线支撑的优化等于给未来加复杂度 |
| 拆 `client.js` 到多文件 | 需要构建产物，收益是维护性；等 1.0 与 SDK 一起做 |

---

## 5. 每个版本的固定验收（Definition of Done）

1. `npm run verify`：`node --check` 两个入口 + 全量测试（当前 **318** 条，只增不减）；
2. 新行为覆盖成功 / 失败 / 边界（并发、空值、超长、重复、路径穿越、存储损坏）；
3. 界面改动跑 `ui-check`：主路径、旧入口、390 窄屏、失败空态四条 flow（0.13.2 起另有 `flow-usage`，共五条），`report.md` 必须 PASS，报告留在 `ui-check-report/<时间戳>/`；
4. `npm pack --dry-run` 清单正确（20 个文件；新增文件要么进 `files`，要么明确不进）；跑完记得 `rm -f dsh-cmdk-*.tgz`——它会真的落盘；
5. CHANGELOG 写清新增 / 改进 / 修复 / 测试；README 同步用户可见变化；`STRINGS.zh` 与 `STRINGS.en` 键数必须相等（`tests/i18n.test.cjs` 会逐项比对）；
6. 发布：`npm publish` → `git commit` → `git push` → `git tag vX.Y.Z` → `git push --tags` → GitHub Release；
7. CI 三平台（Node 20 / 22 / 24）全绿才算发完——0.13.0 的教训是「本地绿、CI 红」可以同时成立；
8. 回滚：保留上一版 tarball 与 tag，出问题按版本回退，不做热修。

---

## 6. 现在就能开始的四步

1. `client.js:2438` `buildUsage`：`bumpRecent` 加存 `title`，渲染改三级回退，行 `↵` 改为填回搜索框；
2. `client.js:2197`：提 `USAGE_LIMIT`，去掉硬编码的 `'12'`；
3. `client.js:2168` `providerItem`：补 `if (row.preview) entry.preview = () => row.preview(ctx);`，README 示例同步；
4. `client.js:723` 附近：`runProviderSearch` 超时参数化，`tests/extensions.test.cjs` 补四条降级断言。

四步做完跑 `npm run verify` + `tests/ui/run.sh`，发 0.13.2。之后按 0.14.0 → 0.15.0 → 1.0.0 推进；每个版本单独发版，不攒。
