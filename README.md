# dsh-gpt-sovits-connect

DeepSeek Harness plugin: a sidebar panel that talks to a **local GPT-SoVITS v5** install — synthesise speech from text with a chosen voice model, or drop in an audio folder and let it do the slicing, transcription and training.

## What you get

- **输出 / Speak** — text + language + model + reference voice → wav, with history, playback and download.
- **训练 / Train** — audio folder → slice → offline ASR → labels → features → SoVITS + GPT training, with per-step progress and a live log.
- **AI assist** — rewrite the script into spoken form, suggest training settings from the material, repair ASR labels. Uses the chat model you already selected; audio never leaves the machine.
- **Stock WebUI** — one button reaches `webui.py` (started on demand).
- **Read replies aloud** — optional switch in the output tab: finished replies are spoken with a preset model + reference voice, played by an invisible player under the composer.
- **Model-facing tools** — `sovits_status`, `sovits_speak`, `sovits_train`, `sovits_job`.

## Requirements

- A working GPT-SoVITS v5 bundle (root folder containing `api_v2.py`, `webui.py`, `runtime/`, `GPT_SoVITS/`, `tools/`).
- DeepSeek Harness with the web client. Training needs an NVIDIA GPU.

## Install from npm

```bash
dsh plugin install dsh-gpt-sovits-connect
```

## Install

```bash
# from a DSH shell, pointing at this folder
dsh plugin install "F:\大肥鱼\DSH插件\dsh-GPT-SoVITS-v5-connect"
```

Or in the app: 设置 → 插件 → 安装本地目录. After installing, open the sidebar entry **GPT-SoVITS 语音** and confirm the GPT-SoVITS root folder the first time.

The package is installed as a **link** to this folder, so edits here are live after you reload the client. Host-side JS changes need a client restart to take effect; panel-only changes just need a page refresh.

## State

`DSH_HOME/gpt-sovits/` holds `settings.json`, `voices.json`, `history.json`, generated audio, job logs and service logs. Training artefacts stay inside your GPT-SoVITS folder (`logs/`, `output/`, `文本标注/`, weight folders) and are interchangeable with the WebUI.

## Develop

```bash
npm run check     # manifest, client bundle id, patch row, python syntax
```

Details and troubleshooting: [docs/DETAIL.md](docs/DETAIL.md).

## Publish

Release flow (both paths publish the same tarball; `files` in `package.json` decides its contents):

```bash
# 1. bump the version and tag it
npm version patch            # or minor / major — writes the tag as vX.Y.Z
git push --follow-tags

# 2a. CI publishes: the pushed tag starts .github/workflows/publish.yml
#     (needs the repository secret NPM_TOKEN = an npm "Automation" token)

# 2b. or publish by hand
npm publish --access public
```

The package name must stay `dsh-gpt-sovits-connect`: the client bundle id, the
`cordis.patch.yml` row and the installed package name are the same string, so renaming
one of them means renaming all three.
