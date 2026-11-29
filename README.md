# dsh-gpt-sovits-connect

DeepSeek Harness 插件：在侧边栏提供一块 **GPT-SoVITS 语音**面板，连接本机已部署的 GPT-SoVITS 服务，完成「文字转语音」与「音色训练」两件事。

面板分两个页签：

- **输出**：输入文字、选择语言与音色模型、指定参考音频，直接合成 wav；支持试听、下载与历史记录。
- **训练**：指定一个音频文件夹，由插件依次完成切分、离线识别、标注整理、特征提取、语义 token 生成，以及 SoVITS / GPT 两段训练；每一步都有状态与实时日志。

两个页签都提供 AI 辅助（把文稿改成口语稿、依据素材推荐训练参数、校正语音识别文本），调用的是 Harness 中当前选用的对话模型；音频与训练数据始终留在本机。

## 功能一览

| 能力 | 说明 |
| --- | --- |
| 语音合成 | 文本 + 语言 + 模型 + 参考音频 → wav，可试听、下载、查看历史 |
| 音色训练 | 音频文件夹 → 切分 → 识别 → 标注 → 特征 → 语义 → SoVITS + GPT，带分步进度与日志 |
| AI 辅助 | 口语化改写、训练参数推荐、识别文本校正 |
| 原版 WebUI | 一键拉起并打开 `webui.py`（按需启动，默认端口 9874） |
| 朗读回复 | 输出页签中的开关：开启后，助手每段纯文本回复会用预设模型合成并朗读 |
| 智能体工具 | `sovits_status`、`sovits_speak`、`sovits_train`、`sovits_job` |

## 环境要求

- 可正常运行的 GPT-SoVITS 整合包（根目录需包含 `api_v2.py`、`webui.py`、`runtime/`、`GPT_SoVITS/`、`tools/`）。
- 已安装并使用 Web 客户端的 DeepSeek Harness。
- 训练需要 NVIDIA 显卡；显存不足时插件会给出明确提示（同模型不会重复加载）。

## 安装

### 方式一：从 npm 安装

```bash
dsh plugin install dsh-gpt-sovits-connect
```

### 方式二：安装本地目录

适用于开发或离线分发。将本仓库放在任意目录，在 DSH 命令行中指向该目录的**绝对路径**：

```bash
dsh plugin install "<插件目录的绝对路径>"
```

例如：

```bash
dsh plugin install "D:\plugins\dsh-GPT-SoVITS-v5-connect"
```

也可以使用图形界面：**设置 → 插件 → 安装本地目录**，选择该文件夹。

安装完成后，点击侧边栏的 **GPT-SoVITS 语音** 图标进入面板；首次使用需确认/填写 GPT-SoVITS 根目录（路径错误时面板会提示）。

### 本地目录安装的生效方式

本地目录是以 **link（符号链接）** 方式装入 profile 的，插件目录即运行代码，因此：

- 修改 **面板（`client.js`）**：刷新页面即可生效。
- 修改 **宿主侧代码（`index.js`、`lib/`、`scripts/`）**：需要重新加载插件——在 **设置 → 插件** 中先关闭再启用该插件，或重启客户端。

## 数据与状态

插件自身状态写入 `DSH_HOME/gpt-sovits/`（未设置 `DSH_HOME` 时为 `~/.dsh/gpt-sovits/`）：

```
settings.json     面板设置（根目录、端口、合成参数、朗读预设等）
voices.json       参考音色列表
history.json      合成历史
audio/            生成的音频
jobs/             训练任务状态与日志
api.log           推理服务日志
webui.log         原版 WebUI 日志
```

训练产物不写入状态目录，而是留在 GPT-SoVITS 目录内（`logs/`、`output/`、`文本标注/`、`GPT_weights_*/`、`SoVITS_weights_*/`），与 WebUI 完全互通——插件训练出的权重可以直接在 WebUI 里使用，反之亦然。

## 使用提示

- 参考音频需为 **3～10 秒**的干净人声，超出该范围推理服务会拒绝合成。
- 训练至少需要数十秒有效语音；轮数为 1～3 时，插件会自动把存档间隔压到 1，确保能落权重。
- 8 GB 显存同时运行生图等其他模型时容易显存不足，插件会报告当前可用显存并提示先释放。

## 开发

```bash
npm run check     # 校验 manifest、客户端 bundle id、patch 行与 Python 语法
```

详细说明与排障表见 [docs/DETAIL.md](docs/DETAIL.md)。

## 发布

打标签与发布（两条路径发布的是同一个 tarball，包内容由 `package.json` 的 `files` 决定）：

```bash
# 1. 提升版本并打标签
npm version patch            # 或 minor / major，标签形如 vX.Y.Z
git push --follow-tags

# 2a. 由 CI 发布：推送标签会触发 .github/workflows/publish.yml
#     （需在仓库 Secrets 中配置 NPM_TOKEN，即 npm 的 Automation token）

# 2b. 或手动发布
npm publish --access public
```

包名必须保持 `dsh-gpt-sovits-connect`：它与客户端 bundle id、`cordis.patch.yml` 中的插件行、已安装包名三处一致，改名需同时修改这三处。

## 许可

MIT
