# 天道仪 · 叙事中枢 (ST-TianDao)

一个面向 SillyTavern（酒馆）的**一体化、开箱即用**叙事增强扩展，将你常用的四大类能力深度融合成单一插件，避免多插件打架、重复烧 Token 和繁琐配置。

## 核心亮点（开箱即用，只需填 3 个 API）

1. **天意 · 剧情规划中枢**：提前输入一段篇幅或整局游戏的设想，自动生成多阶段路线图，默默以「潜伏天意」指引主聊天走向，并在每轮回复后自动判定阶段是否达成、顺流推进。
2. **长期记忆 + 向量/重排双段召回**：AI 回复后自动提取楼层摘要、人物、物品与关键事实，自动分层压缩成阶段总述；生成前经本地 `IndexedDB` 余弦粗排 → Rerank 精排（未配置时自动静默降级）→ 双档精准注入。
3. **世界动态与暗线引擎**：后台推演明暗事件链、势力运势与立场、四圈层声誉、经济气候与幕后暗流，自带 **checkpoint 存档点防重 roll 污染机制**。
4. **故事日历 & 正文下方内联时间条**：每条 AI 正文下方直接展示清爽的 Shadow DOM 时间胶囊条（日期、星期、时段、天气、地点、临近重要日程倒计时），点击可展开编辑。
5. **戏外神谕问答 + MVU 变量自动纠错**：
   - 独立问答窗口随时盘点动机、伏笔、设定冲突，支持把神谕规划一键采纳为「天意路线图」；
   - **按角色卡独立的 MVU 三态开关（自动检测 / 强制开启 / 关闭）**：玩不带变量的卡自动跳过、零 API 消耗；发现真错误自动保守修复，并弹出带「一键撤销」的提示。

## 3 步开箱配置

安装启用后，点击屏幕右侧悬浮球 → 切到 **设置** 页：

1. **通用 LLM API**：填入 OpenAI 兼容地址、Key 与模型（或切到「酒馆配置」直接复用已保存连接配置）。
2. **向量 Embedding API**：填入向量地址、Key 与模型（兼容 OpenAI `/embeddings` 与 Gemini）。
3. **重排 Rerank API**：填入重排模型名；如果与向量 API 同一个中转站，**地址和 Key 直接留空即可自动复用**。

其余所有触发频率、注入深度、上下文配额和防冲突保护均已按最佳实践预设好，无需再折腾。

## 安装方式

### 方式一：GitHub 一键安装（推荐）
直接把下面仓库链接粘贴进酒馆 → `Extensions`（扩展）→ `Install extension`（安装扩展）即可一键安装与更新：
```text
https://github.com/xinshudave-ship-it/ST-TianDao
```

### 方式二：本地手动安装
将整个 `ST-TianDao` 文件夹复制到你的 SillyTavern 目录下：
```text
SillyTavern/public/scripts/extensions/third-party/ST-TianDao
```
刷新酒馆页面即可生效（无需 `npm install`，零构建依赖）。

## 运行自检测试

如果本机装有 Node.js（18+），可以在本目录下执行：
```text
node --test tests/run-all.test.mjs
```

## 数据说明
- 全局设置存储在酒馆 `extension_settings.st_tiandao`（随服务器 `settings.json` 同步）。
- 聊天数据存储在 `chat_metadata.st_tiandao`，楼层摘要与时间快照存在对应楼层 `extra.td_leaf` / `extra.td_cal`。
- 向量索引存储在浏览器本地 `IndexedDB`（库名 `st_tiandao_vectors`），不占用狭小的 `localStorage`。
