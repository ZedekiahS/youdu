# 有度架构说明

有度是纯前端的响应式 Web 应用（React 19 + Vite 6），没有云端后端；局域网同步和一句话记餐由电脑上的预览服务器提供。个人数据只保存在当前浏览器；公开资料以静态 JSON 随站点分发。

## 目录

| 位置 | 内容 |
| --- | --- |
| `src/Shell.jsx` | 应用外壳、hash 路由、状态读写与编辑权交接 |
| `src/profile-writer.js` | 多页面单一编辑锁（IndexedDB 版本升级） |
| `src/*.jsx` | 各页面与弹窗 |
| `src/*.js` | 不依赖界面的纯逻辑：迁移与备份（`storage-core.js`）、导入校验（`validate-profile.js`）、记录删除/恢复/更正（`record-history.js`）、训练与份量（`workflows.js`）、营养计算（`nutrition-core.js`）、资料库适配（`catalog*.js`、`tfda-core.js`、`search-names.js`） |
| `public/data/` | USDA 与食药署资料分片、清单与名称表；`packaged/`、`dishes/`、`fndds/`、`mext/` 是格式相同的四个补充库 |
| `public/motion/` | 动作视频、封面与关键姿势 |
| `scripts/` | 从固定源包重建资料的脚本 |
| `worker/index.js` | Sites 部署用的 SPA 回退 Worker |
| `tests/` | 逻辑测试（`*.test.mjs`）与浏览器冒烟测试（`e2e/`） |

## 状态与存储

整个应用只有一个状态对象，当前档案的记录在顶层，其他本机档案在 `otherProfiles` 下。每次修改都先复制当前状态，在副本上执行修改函数，成功后整体写入。修改函数抛出错误时，原状态不变，错误信息显示为提示。

| 存储 | 键或库名 | 内容 |
| --- | --- | --- |
| localStorage | `youdu-disposable-prototype-v1`（测试档案加 `-qa`） | 全部档案，打包格式见下 |
| localStorage | 同上加 `-before-v2`、`-unreadable-时间` | 升级前和无法读取时保留的原始副本 |
| localStorage | 同上加 `-report-write-编号` | 报告原件写入日志，用于失败回滚和重试清理 |
| IndexedDB | `youdu-prototype-files`（测试档案加 `-qa`） | 报告原件（图片或 PDF） |
| IndexedDB | 存储键加 `-writer` | 编辑锁与交接用的修订号，不含记录 |
| sessionStorage | `youdu-food-view:档案/食品/…` | 食品详情的查看份量，按档案区分，只在当前标签页有效 |

**打包格式。** 每条饮食记录、制作记录和更正历史都保存当时的完整食品快照，以保证资料库更新不改写历史。写入 localStorage 时，`packState` 把内容相同的快照只存一份，记录里改为 `{"$snapshot": 序号}`；读取时 `unpackState` 还原成独立的副本。旧的纯 JSON 存储仍可直接读取。导出的备份始终是展开后的格式。

**多页面。** 同一时间只有一个页面能编辑。`profileWriter` 用一个单独的 IndexedDB 库做锁：新打开的页面请求版本升级，旧页面收到 `versionchange` 后在进行中的文件操作结束时释放编辑权，变为只读并显示“另一页面拥有编辑权”，可点“载入最新资料并在此编辑”接管。每次保存给状态写入递增的 `localSaveRevision`，并在锁库里留下收据；接管的页面要等 localStorage 中的修订号追上收据才开始编辑，以免载入旧副本。没有编辑权的页面拒绝保存；若存储被其他页面改过，本页标记冲突，不写入旧副本。报告原件的写入、清理和备份导入导出都在 `withFiles` 里串行执行。

**版本与迁移。** `SCHEMA_VERSION` 为 2。`migrateState` 补齐缺失字段、为记录补上 `ownerId`，并强制关闭云 AI 和同步设置。v1 升级前保留原始存储；无法读取时另存副本、停止自动保存并显示提示。

## 局域网同步

`scripts/lan-sync-relay.mjs` 挂在开发和预览服务器的 `/__youdu-sync/` 下，用启动时生成的 6 位同步码（或环境变量 `YOUDU_SYNC_CODE`）校验，错误 20 次后停用到重启。它保存每个档案最近收到的一份（备份格式，`?space=qa` 与测试档案分开），同时写入 `.youdu-sync/`（或环境变量 `YOUDU_SYNC_DIR`，已被 git 忽略并被开发服务器屏蔽），重启后读回。

合并在浏览器里进行（`src/sync-merge.js`）。每次保存时 `stampChanges` 比较前后状态（忽略食品快照）：变化的记录写 `syncAt`，饮水、状态等按键的值和档案资料、设置等整体值在 `syncStamps` 里记时间，没有留下可恢复副本就消失的记录（如永久删除的报告）记入 `syncTombstones`。`mergeProfiles` 对每条记录在“本机在用 / 本机已删除 / 墓碑 / 对方在用 / 对方已删除”中取时间最新的一个，相同时以本机为准；合并结果写 `lastSyncAt`，这次保存不再重新打时间。合并后通过 `validateProfileRecords` 校验，不通过则两边都不改。

饮水用 `syncBase` 保留双方各自增加的量；更正当天总量时沿用按日修改时间。旧版已同步档案首次升级时按原有时间戳合并当天总量，并建立共同基线。设备上传前在本机保存本次发送的饮水量及请求编号，中转端把每个设备最近一次成功请求的编号与副本一起写盘。重试时可以辨认已落盘的上传，保留此后本机和其他设备的新记录。版本冲突返回 409，客户端最多尝试 4 次；写盘失败返回 507。

共享制作按成员和餐食记录编号合并占用份数，更正和删除按记录的修改时间处理。同步副本只携带相关编号、份数和时间，单人备份将其他成员的占用冻结为份数。旧副本里只有合计的份数仍计入可分配量校验。对方永久删除的报告先记为删除申请再删原件，失败可重试。上传的始终是开始同步时打开的档案。正在进行的训练、未完成的报告删除和其他本机档案不参与同步。

## 拍照或一句话记餐（AI 模型）

`scripts/ai-relay.mjs` 挂在同一个服务器的 `/__youdu-ai/` 下，与同步共用 6 位码和错误次数。它每次请求时从 `.env` 读 `YOUDU_` 开头的设置（不带 `VITE_` 前缀，不会进入构建产物），由 `chooseProvider` 决定用哪家：Claude 走官方 SDK，OpenAI 走 Responses API，DeepSeek 走 Chat Completions；前两家按 JSON Schema 约束返回格式，DeepSeek 只保证是 JSON，格式写在提示词里并在返回后检查。页面每次请求都带上屏幕上显示的服务商，与电脑当前设定不同就拒绝，不会发给另一家。只转发校验过的字段，运行窗口只记错误原因，不记原话。每天最多 200 次请求。

一次识别分两步：`meal` 把原话变成食物、份量和搜索词；浏览器用这些词在本机食品库、自建食品和菜谱里搜出候选；`match` 只能在候选里选一个或都不选。提示词要求不给营养数值，返回格式里也没有这一项。`src/meal-sentence.js` 检查返回值并生成候选，`src/MealSentence.jsx` 是核对表单；保存走 `addMeal`，未匹配的进入 `pendingMeals`。以毫升计量的食品只取毫升数，不由克数折算。菜谱按用料重量比例分摊。`settings.cloudAI` 仍恒为关闭：没有后台或自动发送，只有点“识别”才发送。

照片走 `photo`，代替第一步的 `meal`，返回格式相同；第二步 `match` 不再带照片。`src/meal-photo.js` 在浏览器里把照片转正、缩到长边 1536 像素并重新编码为 JPEG，EXIF（含拍摄地点）随之去掉。中转端只接受不超过 4 MiB 的 JPEG base64，其他请求仍限 64 KB。照片只在页面内存里，不写入 localStorage、sessionStorage、备份或同步。DeepSeek 的 `deepseek-v4-pro` 不支持图片，照片改用 `deepseek-flash`。

## 离线与安装

构建时生成 `sw.js`（模板在 `src/sw/service-worker.js`），预缓存应用外壳；`/data/`、`/images/`、`/motion/` 中的非视频文件用到时缓存。应用外壳存好后，`src/offline-library.js` 在后台把 `public/data/` 下的全部 JSON（约 25 MB，清单在构建时生成，新增文件自动包含）存进按版本命名的缓存，逐个核对构建时写入的 SHA-256；中断后下次打开、恢复联网或回到应用时继续，内容没变就不重新下载。新版本全部存完才切换，之前一直使用上一个完整版本。“我的”页显示是否已存完。只在安全上下文（https 或本机地址）注册。`npm run cert:lan` 用 mkcert 生成 `certs/`，`vite.config.mjs` 发现证书后让预览服务器使用 https，并在 `/youdu-local-ca.crt` 提供根证书（只有公钥证书）。`vite.http.config.mjs` 保留 http，用于取回旧地址下的记录。

## 备份与导入

备份只包含当前档案及其报告原件（base64），整个文件最多 120 MiB（`backup-file.js`），格式为 `{format: "youdu-backup", version: 2, state, files}`。导入时 `validateBackup` 逐项检查结构、日期、营养数值、文字字段类型、记录编号、报告与指标的对应关系，然后 `asNewProfile` 为档案、报告和制作记录分配新编号，总是作为新档案加入，不覆盖已有档案。

## 报告原件的写入与删除

写入时先记录日志，再写 IndexedDB，最后保存档案；任何一步失败都会删除本次新写入且未被引用的文件，清理失败可在“我的”页重试。删除时先在档案中记下删除申请，再删 IndexedDB 文件，最后清除申请；未完成的删除会阻止导出备份，并可在报告页重试。

## 自建食品

`customFoods` 每条记录保存标签原文：基准（每 100 克或每份及克数）、能量单位和六项数值，空值表示标签未标示。`label-food.js` 的 `labelFood` 由它推算每 100 克的食品对象并检查数值是否合理，表单、导入校验和各页面都用这一个函数。编号以 `custom-` 开头；每次更正换新的 `revision`，已记的餐食和菜谱用料保存的是当时的快照，不随更正改变。更正、撤销、删除和恢复走 `record-history.js`，同步按记录合并。

## 资料库加载

食品列表首次搜索时读取各库索引和两份精简名称文件（`names-zh-search.json`、`names-en-search.json`）。四个补充库由 `src/library-core.js` 统一读取：每库三个文件，`index.json`（列表）、`foods.json`（数值与逐项说明）、`manifest.json`（来源、许可、校验值），编号前缀决定属于哪个库。食品的 `basisUnit` 为 `ml` 时，份量按毫升计算和显示，且不能作为按克称量的菜谱用料。打开食品详情时再读取对应分片和完整名称表，并核对来源身份、单位与版本。精简名称文件由 `node scripts/build-search-names.mjs` 从完整名称表生成，测试会检查二者完全一致。

## 出错时

整个应用包在 `ErrorBoundary` 中。页面渲染出错时显示恢复界面：重新加载、下载原始存储内容（文件名 `youdu-raw-storage-日期.json`，含本机全部档案，已加入 `.gitignore` 并被开发服务器屏蔽），或另存副本后以空白档案启动。不会删除任何已保存的数据。
