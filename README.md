# 有度：私人试用版

沿用原全项目交互原型。响应式 Web，手机五入口，桌面九模块。开发以 `docs/YOUDU_CODEX_PROMPT.txt` 和用户后续“最小实现、最小测试、复用”为依据。没有同时开发原生 App / 微信小程序。

## 运行

Windows PowerShell（Node.js 20.19 或更新版本）：

```powershell
git clone https://github.com/ZedekiahS/youdu.git
Set-Location youdu
npm ci
npm run dev
```

电脑打开 http://127.0.0.1:5173/ 。开发服务器只在本机监听，不对局域网开放。

在同一 Wi-Fi 的手机上试用时，先构建再用预览服务器（只提供构建好的静态文件，不暴露开发服务器）：

```powershell
npm run build
npm run preview:lan
```

手机打开本机当前局域网 IPv4 地址加 `:5178`（用 `ipconfig` 查看，旧地址不保证有效）。电脑需保持运行，防火墙或访客 Wi-Fi 隔离可能影响访问。代码更新后需重新 `npm run build`。

### 改用 https（推荐）

手机只有在 https 下才允许持久存储、添加到主屏幕和离线打开。一次性准备：

```powershell
winget install FiloSottile.mkcert   # 装好后重新打开 PowerShell
npm run cert:lan                    # 证书写入 certs/，已忽略；电脑 IP 变了就重跑
```

之后 `npm run preview:lan` 自动使用 https。手机先信任一次本机根证书：打开 `https://电脑IP:5178/youdu-local-ca.crt` 下载（第一次会有安全提示），iPhone 在“设置 › 通用 › VPN 与设备管理”安装后，到“设置 › 通用 › 关于本机 › 证书信任设置”打开完全信任；Android 在“设置 › 安全 › 加密与凭据 › 安装证书 › CA 证书”安装。

**https 地址和 http 地址是两个存储来源。** 切换前先运行 `npm run preview:lan:http` 打开旧地址，导出备份（或用下面的同步发到电脑），再换回 `npm run preview:lan` 导入或同步。

### 局域网同步

`npm run preview:lan` 启动时会显示 6 位同步码。在“我的 › 局域网同步”输入同步码后，点“同步这个档案”：本机先取回电脑上最近的一份，按条合并后再发回去。另一台设备第一次使用时，点“加到本机”把档案拿过来，之后两边各自同步即可。电脑把每台设备最近发来的一份保存在项目里的 `.youdu-sync/` 文件夹（已被 git 忽略，含健康资料，请勿外传），重启预览服务器后仍在，所以从 http 换到 https 时也可以用同步迁移；同步不代替备份。

正式试用与演示数据分开：普通网址首次打开是空白个人档案；加 `?sandbox=1` 是独立测试档案（报告原件也存在单独的库里）。两者都仅在当前浏览器保存，**127.0.0.1 和局域网 IP 也是两个不同存储来源**。手机记录不会自动出现在电脑，可用备份迁移。

浏览器可能在长期未访问后清除本地资料（例如 iPhone Safari），而通过局域网 http 地址打开时无法申请持久存储。个人档案在“我的”页显示上次导出备份的日期，超过两周或从未备份时首页会提醒；请定期导出。同一浏览器同时打开多个页面时，较旧的页面会先载入最新记录，不会覆盖另一个页面刚保存的内容。


## 第一条体验路径：放下手机跟练

运动 → 动作库 → 原地踏步（或扶椅提踵）→ 播放示范 → 自行设置组数/次数 → 加入今天并开始 → 设置每组时间与休息 → 5 秒准备后开始跟练。

自动经过准备、练习、休息、下一组；计时结束后一次核对实际完成。暂停训练/跟练会同时冻结总计时与跟练倒计时；离开训练页、刷新或浏览器发出后台事件时保存暂停状态，回来后手动继续。动作示范自身的暂停/重播不改训练计时或已完成组数。多动作安排从“运动 → 今日训练 → 安排自己的训练”创建。训练时保持网页前台；不保证系统强制终止时能收到保存事件。可选本机中文语音，浏览器没有本机中文声音时明确提示，不调用云语音。

已交付 **15 个真实连续 MP4、18 个动作条目**。在原有原地踏步、徒手浅蹲、臀桥、鸟狗式、扶椅提踵基础上，新增站姿猫牛式、侧步并脚拍手、死虫式、仰卧滑跟、四点支撑猫牛式、站姿交替抬膝、轻柔后踢腿、徒手髋铰链、肩部向后绕环、手臂小幅绕环。所有循环保持上游原节奏。列表只加载封面，详情按需加载当前视频。坐站练习、靠墙俯卧撑、扶椅浅蹲保留 NHS 图文入口，未用相似动作顶替。未经过专业动作审核。

来源：Shlomy Reshef 的 [Desk Break 固定提交](https://github.com/shlomorsh/desk-break/tree/8d475aa476b2c0e9ec6d09d8558faf17161e19ef)，MIT。源文件校验值在 `public/motion/source.json`；完整许可及第三方声明在 `public/licenses/`。本站做灰色材质、固定视角、支撑椅和离线视频，不修改动作姿势与节奏。手机不加载全库 GLB。

离线重建（Blender 4.5.9 是制作工具，不随网页分发）：

```powershell
python scripts/fetch-motion-source.py
& '.\tools\blender-4.5.9-windows-x64\blender.exe' -b -t 4 --python scripts/render-motion.py -- march-in-place mini-squat glute-bridge bird-dog calf-raise
node scripts/verify-motion.mjs
```

## 第二条路径：营养溯源

饮食 → 食品营养 → 搜索“鸡蛋” → 区分生全蛋和水煮全蛋 → 查看来源、版本和逐项字段 → 输入克数 → 选择日期/餐次/称量方式 → 保存 → 饮食日记 → 更正 → 我的/全部功能 → 进度与复盘 → 点击营养总量 → 原餐次 → 食品历史版本。

已接入 **7,793 个 USDA FoodData Central SR Legacy 2018-04 历史条目**，46,112 个现有基础营养字段，646 个缺失位置保持为空。六项为热量、蛋白质、脂肪、碳水、膳食纤维、钠。食品库索引和来源分片按需读取，不加入首页脚本或个人存储。

全库提供中文显示名称，并保留英文原名及来源。原有 80 条中文映射保持不变；新增译名按本项目术语表与上下文规则组合，**不是 USDA 官方中文名，也未经过逐条专业审核**。当前 5,080 条为中文直译、2,633 条带具体待核对说明；未确定对应的专名保留英文和中文类别，品牌保留原名。支持中文、英文、FDC 编号搜索。译名版本独立于营养版本，不改营养值或历史记录快照。

另有四个补充库，覆盖国内外常见食品。每条在列表里就写明来源，详情里有原始编号、版本、许可和链接，来源页有完整说明：

| 列表标签 | 条目 | 来源 | 数值性质 |
| --- | --- | --- | --- |
| 包装标签 | 2,747 | Open Food Facts 2026-12-24 导出（ODbL 1.0） | 志愿者照包装录入，只做自动筛查，未核对实物 |
| 有度估算 | 131 | 本项目自编配方，食材来自 USDA 与食药署 | 估算，不是实测；详情列出每项食材和用量 |
| 美国膳食调查库 | 282 | USDA FNDDS 2021–2023（CC0） | 官方按典型配方推算 |
| 日本文部科学省 | 166 | 日本食品標準成分表（八訂）増補2023年 | 官方成分表，推算值逐项标注 |

包装标签按 100 毫升标示的饮料保持以毫升计量，不折算成克。中文菜名是本项目所译，原名保留在详情里。从仓库内固定资料重建：`python scripts/build-packaged-foods.py`、`python scripts/build-foreign-foods.py`、`node scripts/build-dishes.mjs`；配方与选目在 `scripts/dishes.txt`、`scripts/fndds-names.txt`、`scripts/mext-names.txt`。更新 Open Food Facts 快照先运行 `scripts/extract-openfoodfacts.py`，复核后再改固定校验值。

SR Legacy 是美国历史资料，含历史品牌和餐馆食品，**并非中国完整食品库，也不代表当前品牌配方**。来源为 USDA（CC0 / public domain），保留原始编号、名称、发布日期、计量单位、CSV 行、推导方式、数据版本和许可。零、缺失和来源估算分开；来源报告值不等于本项目实测。

`public/data/food-evidence.json` 保留原有 80 条的证据；完整库的来源、固定源包 SHA256、字段定义和分片校验在 `public/data/sr-legacy/manifest.json`。以官方固定包重建：

```powershell
python scripts/build-food-catalog.py
python scripts/build-full-food-library.py
python scripts/build-food-names.py
node scripts/build-search-names.mjs
```

完整库脚本校验固定源包、食品编号和营养单位，并核对原有 80 条数值没有变化。中文名称脚本使用 `scripts/food-name-terms.tsv`，输出 `names-zh.json`，记录原文、术语、疑点、译名版本及索引/术语表校验值；没有外部翻译服务。源包下载地址在 manifest 中；仓库的 `data-source/` 保存了相同版本的原始 ZIP。

36 道自编菜谱包含 12 道家常主食。用料标明生重、干重或熟重，烹调油按实际加入的克数全额估算。在菜谱的「用料」里可以去料、换料或从食品库加料；整锅、每份和预计吃下的千卡随用量更新。含淡色酱油的配方可等重换成食药署薄盐酱油样品，同时查看钠的变化。具体品牌以包装标示为准。饭菜分配按配方等分估算，未实测锅中残油和烹调损耗。预置用料的来源摘录可用 `node scripts/build-recipe-foods.mjs` 从仓库内固定资料重建。

食药署补充库保留六项营养的 13,278 个位置，其中 916 个缺失值保持 null；不使用原始资料中无效的零克份量，不猜生熟。采用政府资料开放授权条款第 1 版，机构署名与许可见来源页和每条详情。数据及原始行摘录在 `public/data/tfda/`，约 8.7 MB，按分片加载。OpenCC 的固定字符表只生成简体检索提示，不修改官方中文名或营养值，没有新增运行时依赖。

从本机已审核源包重建：

```powershell
python scripts/build-tfda-food-library.py
python scripts/build-tfda-english.py
node scripts/build-search-names.mjs
```

也可传入其他位置的同一源包。下载地址、SHA256、字段定义和分片校验在 `public/data/tfda/manifest.json`。官方接口是动态文件；若下载包已更新，脚本会拒绝，必须重新审核并更换来源版本，不能绕过校验。已审核的原始 ZIP 随仓库保存在 `data-source/tfda.zip`，分发文件保留所接入六项的原始行及行号。

英文名称：食药署 1,772 条保留来源英文，441 条缺失英文另附项目补译；`names-en.json` 独立记录原文、限定条件、疑点和译名版本，不覆盖来源或营养值。译名支持英文检索，在食品详情的“数据来源与译名说明”内查看。所有项目译文仍是未经过专业审校的草稿；859 条有具体待核对说明，其中 38 条保留尚不能可靠翻译的限定词。覆盖完整不代表翻译已全部核准；本轮不提供全应用英文界面。构建使用 `scripts/tfda-english-supplements.tsv` 和 `scripts/tfda-english-qualifiers.tsv`，不调用翻译服务。2026-11-13 对上一版 93 条未解析限定词逐条复核，55 条补齐对应，38 条保留原文及原因；见 `qa/library/qualifier-review-2026-11-13.md`。

找不到食品 → 保存待核对的原始文字与实际份量（不猜营养）→ 查找对应食品/菜谱 → 明确确认匹配与份量 → 保存营养快照。待核对记录保存在个人档案与备份里；首页、日记、复盘及溯源提示尚未纳入统计的摄入。补全后仅入账一次，保留原文字，可复用已有记录更正、删除与恢复。旧餐不依赖当前食品库加载，保存时的来源版本不会被新数据覆盖。

## 个人试用与边界

我的 → 创建个人档案，填写身高、目标与记录方式；体重、围度从身体页录入、更正并看趋势。报告保存原件；指标需人工填原文、位置、比较符号、单位和参考范围。没有 OCR 或医学解读。

我的 → 导出备份：包含当前档案及报告原件。导入校验结构/版本，始终新增档案，不覆盖已有档案。v1 升级 v2 前保留原始存储，不能靠清空数据升级。家庭页可选本次实际制作的菜，为明确选定的本机档案分份代记；所有参与档案共用该制作的可记录份量，报告和对话不在此页分享；同设备档案不是安全账户隔离。隐私四项分开：本地保存启用；同步仅限局域网；云 AI 仅在一句话记餐里点“识别”时使用；分享需明确选择。

**一句话记餐**（AI 助手页，或饮食日记里的按钮）使用 Claude：说出吃了什么，Claude 听懂食物和份量并从食品库的候选里挑条目，热量和营养数值全部取自食品库，核对后才保存；没有对应的留作待核对。它经电脑上的预览服务器调用，所以电脑要开着，手机要和电脑在同一 Wi-Fi，并输入同步码。开启方法：把 `.env.example` 复制成 `.env`，填入在 [Claude Console](https://platform.claude.com) 创建的 API 密钥。密钥只留在电脑上，不进网页、仓库、备份和同步。每次识别请求两次，按 API 用量计费；每天最多 200 次请求（重启后重新计数）。

助手里的对话仍是本地规则与程序计算，支持食品候选、上下文卡片、草稿、记录汇总和旧汇总过期提示。**开放问答、跨账号权限、云同步均未接入**；个人档案不使用 10/20/30 分钟演示规则自动改计划。原有自动微调、暂停、旧确认失效和撤销逻辑仅在示例档案可体验，不能冒充个体化健康算法。除一句话记餐外，不调用任何收费模型。

参考交互：[Nike Training Club 官方介绍](https://apps.apple.com/us/app/nike-training-club/id301521403)、[Hevy 组间休息](https://www.hevyapp.com/features/workout-rest-timer/)。借鉴准备/跟练/休息与统一核对，不搬用这些产品素材。

## 开发与检查

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 本机开发服务器 |
| `npm run build` | 生产构建，并准备 Sites 打包文件 |
| `npm test` | 先构建，再运行全部逻辑测试（含 Sites 打包检查） |
| `npm run test:e2e` | 浏览器冒烟测试（需先构建；使用 `?sandbox=1` 测试档案） |
| `npm run lint` | ESLint |
| `npm run format` / `npm run format:check` | Prettier 格式化 / 检查 |

每次推送由 GitHub Actions 运行依赖安全检查、lint、格式检查、全部测试和浏览器冒烟测试（`.github/workflows/ci.yml`）。

架构与数据存储说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；各轮更新与验收记录见 [CHANGELOG.md](CHANGELOG.md) 和 `qa/`。
