# dsh-svn-tools 开发指南

DSH 插件：Host 半侧注册 `svn_*` agent 工具并提供 `/svn/api/*`，浏览器半侧在 DSH 侧边栏渲染 SVN 面板。
用户文档见 [README.md](README.md)（权威）和 [README.en.md](README.en.md)（镜像）；本文件只记录 agent
容易做错、而文档和文件名看不出来的约定。个人环境信息放未跟踪的 `AGENTS.local.md`。

## 两个半侧，没有构建步骤

- `lib/index.js` 是 Host 侧源码：`apply(ctx, config)` 注册工具、`/svn/api` 路由、设置解析、离线/只读策略。
  `inject` 只声明 `['tools', 'webServer', 'sessions', 'agents', 'llm']`。
- `lib/client.js` 是浏览器侧源码，CJS 工厂包在 `window.__ModuleLoader__.load({ id: 'dsh-svn-tools', factory })`
  里，只 `require('react')`。不要改成 ESM、不要加 `import`：DSH 的模块加载器只认这个形状。
- **`lib/` 被 git 跟踪，它就是源码**（与本机其他 DSH 插件把 `lib/` 当构建产物不同）。直接改、直接生效；
  没有 `npm run build`，也不要"重新生成"它。
- 新增 Host 服务依赖前先读「激活与兼容」：把运行时并不提供的服务写进 `inject` 会让 cordis 永不激活插件。

## 设置：三处副本 + 两代 DSH

12 项设置重复在三处，改一项要同步三处：

| 位置 | 作用 |
| --- | --- |
| `SETTINGS_DEFAULTS` / `Config`（`lib/index.js`） | 运行时默认值与 schemastery schema |
| `SETTINGS_DEFAULTS`（`lib/client.js`，注释写明镜像 Host） | 面板与设置卡片的兜底 |
| [README.md](README.md) 与 [README.en.md](README.en.md) 的设置表 | `verify:readme` 断言每个设置键在中英两边都出现 |

- 0.2.x：profile 条目的 `config` 就是设置，由 `Config` 派生表单并写入 profile patch。
- 0.1.x：`$DSH_HOME/settings.yaml` 的 `dsh-svn-tools:` 段 + `settings.installSection` + 客户端设置卡片。
  两条路径都要保持可用；没有 settings 服务时按 `SETTINGS_DEFAULTS` 运行。
- 0.2.x 表单按 profile 条目 id 键控：[cordis.patch.yml](cordis.patch.yml) 的 `id: svn-tools` 不要改，
  改名会让既有配置落在旧条目下。客户端查找用户覆盖层时同时接受 `dsh-svn-tools` 与 `svn-tools` 两个 ns。
- `tools` = `all | core | off`，默认 `core`（10 个），在**注册时**读取（`registerTool` + `CORE_TOOL_NAMES`）；
  改它要重载插件或重启 dsh。面板走独立路由，不受此设置影响。

## 激活与兼容

- `engines.dsh: >=0.1.0-rc.6`，`peerDependencies` 同款。`engines.dsh` 存在时兼容门禁只看它（peer 不参与），
  插件市场则把两者当合取。改兼容范围要按 README「与 DSH 的版本兼容」在真实运行时上复验，不要只改版本字符串。
- **不要注入 `webRuntime`**：0.2.x 已移除该服务。`connection.requestRejection`（0.2.x）与
  `webRuntime.trustedHosts`（0.1.x）都经 `ctx.get(name, false)` / `Reflect.get` 读取，不写进 `inject`；
  `verify:hardening` 会断言 `inject` 与激活行为。
- 请求栅栏：`Host` 必须回环或在部署的 `trustedHosts` 里、拒绝 `Sec-Fetch-Site: cross-site`、
  `Origin` 的完整 authority（含端口）与 `Host` 相同。栅栏内部不得抛错——那样会把拒绝变成空响应体 400。
- 非 POST、非 `/svn/api/` 前缀、未知方法的请求一律 404/405。

## 数据与安全约定

- **工具输出必须是无损 JSON**：`dsh-tools` 会快照每个结果，`undefined`、NaN、稀疏数组、非普通对象会让
  整次调用失败（`value is not lossless JSON`）。解析层省略缺失字段，工具出口统一走 `toLosslessJson`；
  新增工具要用 `tool()` / `svnTool()` 包装，不要绕过这层归一化。
- 调用 svn 一律 argv 数组、不经 shell；位置参数（属性名、URL、分支、from/to）拒绝 `-` 开头，
  挡住 `--config-dir=` 这类可执行外部程序的注入；路径操作数前统一加 `--`。
- 仓库 URL 原样透传，绝不按文件路径解析；历史回退用的仓库相对路径要做包含性校验，拒绝 `..`、绝对路径和盘符。
- 只读双保险：客户端置灰 + 服务端对带 `readOnly` 的写方法返回 403（`svn export` 也算写操作）。
- svn 输出随语言环境变化：提交后修订号要兼容中文「提交后的版本为 N。」；输出解码 UTF-8 优先、失败回退 GBK。
- `svn commit` 日志始终写 UTF-8 临时文件并 `--encoding utf-8 -F`，不要改成 `-m` 拼接或 stdin。
- 离线是临时状态，每次「重试」重新探测；离线历史来自 `.svn/dsh-history-cache.json` + `wc.db`，
  必须标注来源与不完整；证明不了目标版本时不要执行回退（宁可报「离线无法完成」）。

## 面板 / 客户端约定

- 配色只用 DSH 主题语义变量（`--dsw-alias-*` 等），经 `--dsh-svn-*` 局部变量读取并带兜底；
  不写颜色字面量、不按明暗分支写样式。`verify:theme` 会静态检查。
- 载体 `auto | native | better-sidebar | off` 在挂载前由宿主解析的设置决定；配 `off`/`better-sidebar`
  时不得先闪出原生页签。两套载体的面板行为必须一致。
- 静态渲染测试靠 `window.__dshSvnToolsSSR` 把 `useLayoutEffect` 换成 `useEffect`；测试缝是
  `window.__dshSvnToolsTest`（导出纯函数与组件供 verify 脚本断言）。新增的纯逻辑尽量挂到这里，让脚本可测。
- 面板数据全部走 `/svn/api/*`，不依赖 agent 工具是否注册。

## 验证

脚本在 `scripts/verify-*.mjs`，npm scripts 同名。**从仓库根运行**（`verify:readme` 按相对路径读
README.md / package.json）。不要臆造命令，跑之前先看脚本头部的 `Usage`。

- 纯 Node：`npm test`（= hardening + readme + theme + tools-config，改完先跑这个），外加 `verify:dir-browser`
- 需要能解析 react + react-dom：`verify:settings`、`verify:offline`、`verify:branch-modal`、
  `verify:changelist`、`verify:changes-tree`、`verify:inline-diff`、`verify:ignore-on-commit`
  （仓库自带 `node_modules` 里没有 react，脚本从安装副本的 profile 目录解析）
- 需要 svn/svnadmin（自建临时版本库）：`verify:tools`、`verify:multi-wc`、`verify:changelist`、`verify:list-dir`
- 需要真实工作副本：`verify:offline:host <wc>`（必填）、`verify:settings:host [wc]`、`verify:tools [wc]`
- 新增脚本要同时加到 [package.json](package.json) 的 `scripts` 和 `files`（`files` 决定发布 tarball 内容）。
- 没有 CI 配置：发布靠 `v<version>` tag + GitHub Release；版本号必须同步 `package.json` 与中英 README 的
  `#v<version>` 安装示例，否则 `verify:readme` 失败。

## 文档与打包

- [README.md](README.md) 是主文档，[README.en.md](README.en.md) 是镜像：标题/锚点、互链、工具表、设置表
  都要同步；`verify:readme` 检查锚点、跨语言链接、工具名与设置键。
- 新增工具/设置时，连数量文案（33 个工具、12 项设置、`core` 10 个）一起改。
- [package.json](package.json) 的 `files` 是白名单：新脚本、新资源要显式加入；`AGENTS.md`、
  `AGENTS.local.md`、`package-lock.json`、`node_modules` 不进包。
- `package-lock.json` 和 `node_modules/` 是本地产物、已被忽略；依赖变化后按现有 npm 流程更新锁文件，不要手改。

## 提交与本地环境

- 提交信息用中文，沿用现有 `feat:` / `fix:` / `test:` / `docs:` / `chore:` 前缀，正文写清原因和验证方式。
- 本机相关内容（profile 链接、DSH/svn/Node 版本、react 解析路径）放未跟踪的 `AGENTS.local.md`，
  不写进本文件，也不要提交。

## 参考

- [README.md](README.md)：安装、面板行为、33 个工具、12 项设置、版本兼容、安全模型。
- [README.en.md](README.en.md)：英文镜像。
- [cordis.patch.yml](cordis.patch.yml)：profile 层组合，条目 id `svn-tools`。
