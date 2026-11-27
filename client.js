/**
 * Browser half of dsh-gpt-sovits-connect.
 *
 * Adds a sidebar entry and a main panel with two tabs: 输出 synthesises speech
 * from text with a chosen voice model, 训练 turns a folder of audio into a new
 * voice.  Both tabs lean on the Host routes under `/sovits` and, where it saves
 * the user work, on the model (text polishing, parameter planning, transcript
 * repair).  The stock GPT-SoVITS WebUI stays one click away.
 *
 * @module dsh-gpt-sovits-connect/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-gpt-sovits-connect',
  factory: function (require) {
    'use strict'

    var React = require('react')
    if (!React) {
      // Never vanish silently: without React the whole panel cannot mount, and a
      // `null` module would only surface later as an opaque TypeError.
      console.error('[gpt-sovits] require("react") returned null; panel will not mount')
      return { name: 'dsh-gpt-sovits-connect', apply: function () {} }
    }

    var h = React.createElement
    var useState = React.useState
    var useEffect = React.useEffect
    var useRef = React.useRef
    var useCallback = React.useCallback
    var useMemo = React.useMemo

    var NS = 'dsh-gpt-sovits-connect'
    var PANEL_ID = 'gpt-sovits'
    var ORDER = 25

    /* ── text ─────────────────────────────────────────────────────────── */

    var ZH = {
      'nav.label': 'GPT-SoVITS 语音',
      'panel.title': 'GPT-SoVITS 语音',
      'panel.subtitle': '本机语音合成与训练',
      'tab.output': '输出',
      'tab.train': '训练',
      'action.webui': '原 WebUI',
      'action.refresh': '刷新状态',
      'action.startApi': '启动推理服务',
      'action.stopApi': '停止推理服务',
      'status.online': '推理服务在线',
      'status.offline': '推理服务离线',
      'status.modelCount': '{n} 个模型',
      'status.noRoot': '还没配置 GPT-SoVITS 目录',
      'status.noRootHint': '在下面的输入框里填 GPT-SoVITS 的根目录（含 api_v2.py 的那一层），保存后就能用了。',
      'status.rootField': 'GPT-SoVITS 根目录',
      'status.saveRoot': '保存目录',
      'empty.models': '还没有可用的模型，先到「训练」里训一个，或用原 WebUI 训练。',
      'empty.voices': '还没有参考声音，点「添加声音」放一段 3~10 秒的干净语音。',
      'output.text': '要说的文字',
      'output.placeholder': '在这里输入或粘贴要合成的文字，Ctrl+Enter 直接生成。',
      'output.polish': 'AI 润色成口语稿',
      'output.polishing': '润色中…',
      'output.language': '语言',
      'output.model': '声音模型',
      'output.voice': '参考声音',
      'output.addVoice': '添加声音',
      'output.advanced': '高级参数',
      'output.speed': '语速',
      'output.split': '断句方式',
      'output.steps': '采样步数',
      'output.generate': '生成语音',
      'output.generating': '合成中…',
      'output.result': '生成结果',
      'output.history': '最近生成',
      'speak.title': 'AI 回复自动朗读',
      'speak.hint': '开启后，助手每次回答完就用下面选定的模型和声音读出来（约 3~6 秒后开始，超长回复按字数截断）。',
      'speak.enable': '开启朗读',
      'speak.model': '朗读模型',
      'speak.voice': '朗读声音',
      'speak.speed': '朗读语速',
      'speak.maxChars': '最多朗读字数',
      'speak.test': '试听',
      'speak.testing': '合成中…',
      'speak.testHint': '先点一次试听，解锁浏览器的自动播放',
      'speak.testReady': '试听已生成（{seconds}）',
      'speak.enabledHint': '已开启：助手下一句回答会被读出来',
      'speak.disabledHint': '已关闭自动朗读',
      'output.emptyHistory': '还没有生成过语音。',
      'output.download': '下载',
      'output.needVoice': '先选一个参考声音，或在下面添加一个。',
      'voice.title': '添加参考声音',
      'voice.name': '名字',
      'voice.namePlaceholder': '例如：真珠宝幢',
      'voice.file': '音频文件',
      'voice.filePlaceholder': '音频文件的完整路径',
      'voice.browse': '浏览…',
      'voice.transcribe': 'AI 识别这段音频的文字',
      'voice.transcribing': '识别中…',
      'voice.prompt': '参考文本',
      'voice.promptPlaceholder': '这段音频里实际说的内容，生成时会用它来对齐音色。',
      'voice.save': '保存',
      'voice.cancel': '取消',
      'voice.hint': '建议 3~10 秒、无背景音乐、单人说话。参考文本可以留空，保存前会先用本机离线 ASR 识别。',
      'train.folder': '音频文件夹',
      'train.folderPlaceholder': '放原始录音的文件夹，会自动切片',
      'train.browse': '浏览…',
      'train.check': '检查素材',
      'train.plan': 'AI 帮我定参数',
      'train.planning': '分析中…',
      'train.name': '模型名',
      'train.namePlaceholder': '训练出来的声音叫什么',
      'train.version': '版本',
      'train.asrLang': '录音语言',
      'train.sovits': 'SoVITS 训练',
      'train.gpt': 'GPT 训练',
      'train.epochs': '轮数',
      'train.batch': '批大小',
      'train.do': '训练',
      'train.start': '开始训练',
      'train.starting': '正在启动…',
      'train.running': '训练中…',
      'train.sec1': '1A · 训练集准备',
      'train.sliceParams': '切片参数',
      'train.sliceHint': '不展开就用官方推荐值',
      'train.sliceThreshold': '音量阈值（dB）',
      'train.sliceMinLength': '最短片段（ms）',
      'train.sliceMinInterval': '最短间隔（ms）',
      'train.sliceHopSize': '音量步长（ms）',
      'train.sliceMaxSilKept': '保留静音（ms）',
      'train.sliceMax': '归一化目标（0~1）',
      'train.sliceAlpha': '归一化混合（0~1）',
      'train.sliceResetHint': '改完先「检查素材」再开始训练。',
      'train.sliceReset': '恢复默认',
      'train.sec2': '1B · 微调训练',
      'train.sec3': '1C · 推理与试听',
      'train.sec3Hint': '训练完成后切到「输出」页签，选刚训好的模型并输入文字即可试听。',
      'train.openOutput': '去「输出」页签',
      'train.cancel': '中止',
      'train.jobs': '训练任务',
      'train.emptyJobs': '还没有训练任务。',
      'train.log': '日志',
      'train.planNotes': 'AI 建议',
      'train.noFolder': '先选一个放音频的文件夹。',
      'train.files': '{n} 个音频文件 · {size}',
      'train.noFiles': '这个文件夹里没有音频文件。',
      'train.expDir': '数据目录',
      'train.weightDir': '权重输出',
      'labels.fix': 'AI 修正标注',
      'labels.fixing': '修正中…',
      'labels.done': '已修正 {n} 条标注',
      'job.status.queued': '排队中',
      'job.status.running': '进行中',
      'job.status.done': '已完成',
      'job.status.failed': '失败',
      'job.status.cancelled': '已中止',
      'browse.title': '选择文件夹',
      'browse.up': '上一层',
      'browse.pick': '用这个文件夹',
      'browse.empty': '没有子文件夹或音频文件。',
      'browse.drives': '驱动器',
      'common.ok': '好',
      'common.close': '关闭',
      'common.loading': '加载中…',
      'common.none': '（无）',
      'model.incomplete': '（权重不全）',
      'output.emptyResult': '生成后会显示在这里。',
      'output.charCount': '{n} 字',
      'train.planNotesLine': 'AI 建议：{text}',
      'train.pathsLine': '数据目录：{exp}　权重输出：{weights}',
      'lang.zh': '中文',
      'lang.ja': '日本語',
      'lang.en': 'English',
      'lang.ko': '한국어',
      'lang.yue': '粤语',
      'lang.auto': '自动',
      'error.network': '无法连接 DSH 后台：{message}',
      'error.title': '出错了',
    }

    var EN = {
      'nav.label': 'GPT-SoVITS voice',
      'panel.title': 'GPT-SoVITS voice',
      'panel.subtitle': 'Local speech synthesis and training',
      'tab.output': 'Speak',
      'tab.train': 'Train',
      'action.webui': 'Stock WebUI',
      'action.refresh': 'Refresh',
      'action.startApi': 'Start API',
      'action.stopApi': 'Stop API',
      'status.online': 'API online',
      'status.offline': 'API offline',
      'status.modelCount': '{n} models',
      'status.noRoot': 'GPT-SoVITS folder is not configured',
      'status.noRootHint': 'Enter the GPT-SoVITS root folder (the one holding api_v2.py) below and save.',
      'status.rootField': 'GPT-SoVITS root folder',
      'status.saveRoot': 'Save folder',
      'empty.models': 'No models yet. Train one in the Train tab, or use the stock WebUI.',
      'empty.voices': 'No reference voice yet. Click "Add voice" and pick 3–10 s of clean speech.',
      'output.text': 'Text',
      'output.placeholder': 'Type or paste what should be spoken. Ctrl+Enter generates.',
      'output.polish': 'Polish into spoken script',
      'output.polishing': 'Polishing…',
      'output.language': 'Language',
      'output.model': 'Model',
      'output.voice': 'Reference voice',
      'output.addVoice': 'Add voice',
      'output.advanced': 'Advanced',
      'output.speed': 'Speed',
      'output.split': 'Split method',
      'output.steps': 'Sample steps',
      'output.generate': 'Generate speech',
      'output.generating': 'Synthesising…',
      'output.result': 'Result',
      'output.history': 'Recent',
      'speak.title': 'Read replies aloud',
      'speak.hint': 'When on, every finished reply is spoken with the model and voice picked below (starts in 3–6 s; long replies are trimmed).',
      'speak.enable': 'Speak replies',
      'speak.model': 'Voice model',
      'speak.voice': 'Reference voice',
      'speak.speed': 'Speed',
      'speak.maxChars': 'Max characters',
      'speak.test': 'Test',
      'speak.testing': 'Synthesising…',
      'speak.testHint': 'Play the test once to unlock browser autoplay',
      'speak.testReady': 'Test ready ({seconds})',
      'speak.enabledHint': 'On: the next reply will be spoken',
      'speak.disabledHint': 'Automatic reading is off',
      'output.emptyHistory': 'Nothing generated yet.',
      'output.download': 'Download',
      'output.needVoice': 'Pick a reference voice, or add one below.',
      'voice.title': 'Add reference voice',
      'voice.name': 'Name',
      'voice.namePlaceholder': 'e.g. narrator',
      'voice.file': 'Audio file',
      'voice.filePlaceholder': 'Full path to the audio file',
      'voice.browse': 'Browse…',
      'voice.transcribe': 'Transcribe with local ASR',
      'voice.transcribing': 'Transcribing…',
      'voice.prompt': 'Transcript',
      'voice.promptPlaceholder': 'What is actually said in the clip; used to line up the timbre.',
      'voice.save': 'Save',
      'voice.cancel': 'Cancel',
      'voice.hint': '3–10 s, single speaker, no background music. The transcript may stay empty; it is recognised on save.',
      'train.folder': 'Audio folder',
      'train.folderPlaceholder': 'Folder with source recordings; sliced automatically',
      'train.browse': 'Browse…',
      'train.check': 'Inspect',
      'train.plan': 'Let the AI pick settings',
      'train.planning': 'Analysing…',
      'train.name': 'Model name',
      'train.namePlaceholder': 'Name for the trained voice',
      'train.version': 'Version',
      'train.asrLang': 'Audio language',
      'train.sovits': 'SoVITS pass',
      'train.gpt': 'GPT pass',
      'train.epochs': 'Epochs',
      'train.batch': 'Batch size',
      'train.do': 'Train',
      'train.start': 'Start training',
      'train.starting': 'Starting…',
      'train.running': 'Training…',
      'train.sec1': '1A · Dataset prep',
      'train.sliceParams': 'Slice settings',
      'train.sliceHint': 'leave collapsed to use the defaults',
      'train.sliceThreshold': 'Volume threshold (dB)',
      'train.sliceMinLength': 'Min segment (ms)',
      'train.sliceMinInterval': 'Min gap (ms)',
      'train.sliceHopSize': 'Volume step (ms)',
      'train.sliceMaxSilKept': 'Silence kept (ms)',
      'train.sliceMax': 'Normalize target (0~1)',
      'train.sliceAlpha': 'Normalize mix (0~1)',
      'train.sliceResetHint': 'Re-run the folder check after changing these.',
      'train.sliceReset': 'Reset',
      'train.sec2': '1B · Fine-tune',
      'train.sec3': '1C · Inference',
      'train.sec3Hint': 'After training finishes, open the Output tab, pick the new model and type some text.',
      'train.openOutput': 'Open Output tab',
      'train.cancel': 'Cancel',
      'train.jobs': 'Training jobs',
      'train.emptyJobs': 'No training jobs yet.',
      'train.log': 'Log',
      'train.planNotes': 'AI suggestion',
      'train.noFolder': 'Pick a folder with audio first.',
      'train.files': '{n} audio files · {size}',
      'train.noFiles': 'No audio files in that folder.',
      'train.expDir': 'Data folder',
      'train.weightDir': 'Weights go to',
      'labels.fix': 'Fix labels with AI',
      'labels.fixing': 'Fixing…',
      'labels.done': 'Fixed {n} labels',
      'job.status.queued': 'Queued',
      'job.status.running': 'Running',
      'job.status.done': 'Done',
      'job.status.failed': 'Failed',
      'job.status.cancelled': 'Cancelled',
      'browse.title': 'Choose folder',
      'browse.up': 'Up',
      'browse.pick': 'Use this folder',
      'browse.empty': 'No sub-folders or audio files here.',
      'browse.drives': 'Drives',
      'common.ok': 'OK',
      'common.close': 'Close',
      'common.loading': 'Loading…',
      'common.none': '(none)',
      'model.incomplete': '(incomplete weights)',
      'output.emptyResult': 'The generated clip will appear here.',
      'output.charCount': '{n} chars',
      'train.planNotesLine': 'AI suggestion: {text}',
      'train.pathsLine': 'Data: {exp}   Weights: {weights}',
      'lang.zh': 'Chinese',
      'lang.ja': 'Japanese',
      'lang.en': 'English',
      'lang.ko': 'Korean',
      'lang.yue': 'Cantonese',
      'lang.auto': 'Auto',
      'error.network': 'Cannot reach the DSH host: {message}',
      'error.title': 'Something went wrong',
    }

    var VERSION_LABELS = [
      ['v2ProPlus', 'v2ProPlus'],
      ['v2Pro', 'v2Pro'],
      ['v4', 'v4'],
      ['v2', 'v2'],
      ['v3', 'v3'],
      ['v5dev', 'v5dev'],
      ['v5turbo', 'v5turbo'],
      ['v1', 'v1'],
    ]
    var TRAIN_VERSIONS = ['v2', 'v2Pro', 'v2ProPlus', 'v4']
    function langLabel(t, code) {
      return t('lang.' + code)
    }

    /* ── styles ───────────────────────────────────────────────────────── */

    var CSS = [
      '.gsv-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base,#141417);color:var(--dsw-alias-label-primary,#f4f4f5);font-family:var(--dsw-font-family,inherit);font-size:13px;line-height:1.5}',
      '.gsv-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;padding:14px 18px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}',
      '.gsv-head-main{display:flex;flex-direction:column;gap:2px;min-width:0}',
      '.gsv-title{font-size:15px;font-weight:600;letter-spacing:.01em;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.gsv-sub{font-size:11px;color:var(--dsw-alias-label-tertiary,#71717a)}',
      '.gsv-head-actions{display:flex;align-items:center;gap:8px;margin-left:auto;flex-wrap:wrap;justify-content:flex-end}',
      '.gsv-tabs{display:flex;gap:4px;padding:10px 18px 0}',
      '.gsv-tab{appearance:none;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,#a1a1aa);font:inherit;font-size:12.5px;padding:6px 14px;border-radius:8px 8px 0 0;cursor:pointer;border-bottom:2px solid transparent}',
      '.gsv-tab:hover{color:var(--dsw-alias-label-primary,#f4f4f5)}',
      '.gsv-tab[data-active="true"]{color:var(--dsw-alias-label-primary,#f4f4f5);border-bottom-color:var(--dsw-alias-state-business-primary,#4176e6);background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04))}',
      '.gsv-body{flex:1;min-height:0;overflow:auto;padding:16px 18px 24px}',
      '.gsv-grid{display:grid;grid-template-columns:minmax(0,1.12fr) minmax(0,.88fr);gap:16px;align-items:start}',
      '@media (max-width: 980px){.gsv-grid{grid-template-columns:minmax(0,1fr)}}',
      '.gsv-card{background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.03));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));border-radius:12px;padding:14px}',
      '.gsv-card + .gsv-card{margin-top:14px}',
      '.gsv-card-title{display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary,#f4f4f5);margin:0 0 10px}',
      '.gsv-card-title .gsv-spacer{margin-left:auto}',
      '.gsv-field{display:flex;flex-direction:column;gap:6px;margin-bottom:12px}',
      '.gsv-field:last-child{margin-bottom:0}',
      '.gsv-label{font-size:11.5px;color:var(--dsw-alias-label-secondary,#a1a1aa)}',
      '.gsv-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.gsv-row > .gsv-grow{flex:1;min-width:0}',
      '.gsv-input,.gsv-select,.gsv-textarea{width:100%;box-sizing:border-box;background:var(--dsw-alias-bg-base,#141417);color:var(--dsw-alias-label-primary,#f4f4f5);border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));border-radius:8px;padding:7px 9px;font:inherit;font-size:12.5px;outline:none}',
      // The popup list is drawn by the platform with its own background: without an
      // explicit option colour the rows inherit a dark-on-dark pair and look blank
      // until the pointer highlights one.
      '.gsv-select{cursor:pointer;background-color:var(--dsw-alias-bg-layer-1,#1b1b1f);color:var(--dsw-alias-label-primary,#f4f4f5)}',
      '.gsv-select option,.gsv-select optgroup{background-color:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-1,#1b1b1f));color:var(--dsw-alias-label-primary,#f4f4f5)}',
      '.gsv-select option:checked{background-color:var(--dsw-alias-state-business-primary,#4176e6);color:var(--dsw-alias-label-primary-foreground,#fff)}',
      '.gsv-input:focus,.gsv-select:focus,.gsv-textarea:focus{border-color:var(--dsw-alias-state-business-primary,#4176e6);box-shadow:0 0 0 2px var(--dsw-focus-ring-color,rgba(65,118,230,.28))}',
      '.gsv-textarea{resize:vertical;min-height:132px;line-height:1.65}',
      '.gsv-btn{appearance:none;display:inline-flex;align-items:center;gap:6px;height:30px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.06));color:var(--dsw-alias-label-primary,#f4f4f5);font:inherit;font-size:13px;padding:0 12px;border-radius:8px;cursor:pointer;white-space:nowrap}',
      '.gsv-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-3,rgba(255,255,255,.1)))}',
      '.gsv-btn:disabled{opacity:.5;cursor:default}',
      '.gsv-btn[data-kind="primary"]{background:var(--dsw-alias-state-business-primary,#4176e6);border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff);font-weight:600}',
      '.gsv-btn[data-kind="primary"]:hover:not(:disabled){filter:brightness(1.08)}',
      '.gsv-btn[data-kind="ghost"]{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary,#a1a1aa)}',
      '.gsv-btn[data-kind="ghost"]:hover:not(:disabled){color:var(--dsw-alias-label-primary,#f4f4f5);background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.06))}',
      '.gsv-badge{display:inline-flex;align-items:center;gap:5px;font-size:11px;padding:2px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));color:var(--dsw-alias-label-secondary,#a1a1aa)}',
      '.gsv-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#71717a)}',
      '.gsv-dot[data-on="true"]{background:var(--dsw-alias-state-success-primary,#3ecf8e);box-shadow:0 0 6px rgba(62,207,142,.55)}',
      '.gsv-dot[data-busy="true"]{background:var(--dsw-alias-state-warning-primary,#f5a524)}',
      '.gsv-hint{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#71717a);word-break:break-word}',
      '.gsv-error{font-size:12px;color:var(--dsw-alias-state-error-primary,#f2555a);background:rgba(242,85,90,.08);border:1px solid rgba(242,85,90,.3);border-radius:8px;padding:8px 10px;margin-bottom:12px;white-space:pre-wrap}',
      '.gsv-note{font-size:12px;color:var(--dsw-alias-label-secondary,#a1a1aa);background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.05));border-radius:8px;padding:8px 10px;margin-bottom:12px;white-space:pre-wrap}',
      '.gsv-empty{font-size:12px;color:var(--dsw-alias-label-tertiary,#71717a);padding:10px 0}',
      '.gsv-list{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}',
      '.gsv-item{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;border:1px solid transparent;cursor:pointer}',
      '.gsv-item:hover{background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.05))}',
      '.gsv-item[data-active="true"]{border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.16));background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.05))}',
      '.gsv-item-main{min-width:0;flex:1}',
      '.gsv-item-text{font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.gsv-item-meta{font-size:11px;color:var(--dsw-alias-label-tertiary,#71717a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.gsv-steps{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}',
      '.gsv-step{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary,#a1a1aa)}',
      '.gsv-step[data-status="running"]{color:var(--dsw-alias-label-primary,#f4f4f5)}',
      '.gsv-step[data-status="done"]{color:var(--dsw-alias-label-secondary,#a1a1aa)}',
      '.gsv-step[data-status="failed"]{color:var(--dsw-alias-state-error-primary,#f2555a)}',
      '.gsv-step-dot{width:14px;height:14px;border-radius:50%;border:1px solid currentColor;display:inline-flex;align-items:center;justify-content:center;font-size:9px;flex:none}',
      '.gsv-step[data-status="running"] .gsv-step-dot{border-color:var(--dsw-alias-state-business-primary,#4176e6);border-top-color:transparent;animation:gsv-spin .9s linear infinite}',
      '.gsv-step[data-status="done"] .gsv-step-dot{border-color:var(--dsw-alias-state-success-primary,#3ecf8e);color:var(--dsw-alias-state-success-primary,#3ecf8e)}',
      '.gsv-step[data-status="failed"] .gsv-step-dot{border-color:currentColor}',
      '@keyframes gsv-spin{to{transform:rotate(360deg)}}',
      '.gsv-log{margin:8px 0 0;padding:8px 10px;max-height:240px;overflow:auto;background:var(--dsw-alias-bg-base,#0e0e11);border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));border-radius:8px;font-family:var(--dsw-font-family-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#a1a1aa);white-space:pre-wrap;word-break:break-all}',
      '.gsv-audio{width:100%;margin-top:4px}',
      '.gsv-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;padding:24px;z-index:60}',
      '.gsv-modal{width:min(640px,100%);max-height:min(80vh,720px);display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1,#1b1b1f);border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));border-radius:16px;box-shadow:var(--dsw-elevation-panel,0 18px 48px rgba(0,0,0,.45));overflow:hidden}',
      '.gsv-modal-head{display:flex;align-items:center;gap:8px;padding:14px 16px 10px;font-size:13px;font-weight:600}',
      '.gsv-modal-body{padding:0 16px 4px;overflow:auto;min-height:0}',
      '.gsv-modal-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 16px 14px;border-top:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}',
      '.gsv-crumbs{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#71717a);margin-bottom:8px;word-break:break-all}',
      '.gsv-browser{height:min(46vh,360px);overflow:auto;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));border-radius:8px;padding:4px}',
      '.gsv-split{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}',
      '.gsv-toggle{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary,#a1a1aa);cursor:pointer;user-select:none}',
      '.gsv-code{font-family:var(--dsw-font-family-mono,ui-monospace,monospace);font-size:11px;color:var(--dsw-alias-label-tertiary,#71717a);word-break:break-all}',
      '.gsv-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
    ].join('')

    /* ── helpers ──────────────────────────────────────────────────────── */

    // Latest translator, so module-level helpers (api, formatters) can localise too.
    var TT = function (key) {
      return ZH[key] || key
    }

    function makeT(locale) {
      var bound = null
      try {
        if (locale && typeof locale.register === 'function') {
          locale.register(NS, { zh: ZH, en: EN })
        }
        if (locale && typeof locale.bind === 'function') bound = locale.bind(NS)
      } catch (error) {
        bound = null
      }
      var t = function t(key, vars) {
        var value = ''
        try {
          if (typeof bound === 'function') value = bound(key)
        } catch (error) {
          value = ''
        }
        if (typeof value !== 'string' || value === '' || value === key) {
          // Bound but missing ⇒ show the key so gaps are visible instead of hiding
          // behind a Chinese fallback; unbound (no locale service) ⇒ use zh.
          value = bound ? key : ZH[key] || key
        }
        if (vars) {
          Object.keys(vars).forEach(function (name) {
            value = value.split('{' + name + '}').join(String(vars[name]))
          })
        }
        return value
      }
      TT = t
      return t
    }

    async function api(pathname, options) {
      var opts = options || {}
      var url = '/sovits/' + String(pathname || '').replace(/^\/+/, '')
      var response
      try {
        response = await fetch(url, {
          method: opts.method || 'GET',
          credentials: 'same-origin',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        })
      } catch (error) {
        throw new Error(TT('error.network', { message: error && error.message ? error.message : String(error) }))
      }
      var text = await response.text()
      var data = null
      try {
        data = text === '' ? null : JSON.parse(text)
      } catch (error) {
        data = null
      }
      if (!response.ok || !data || data.ok !== true) {
        // Non-JSON bodies happen when a proxy answers for the app; show a slice so
        // the message says something more useful than "HTTP 200".
        var snippet = text ? text.replace(/\s+/g, ' ').slice(0, 200) : ''
        var message =
          data && data.error && data.error.message
            ? data.error.message
            : 'HTTP ' + response.status + (snippet ? ' · ' + snippet : '')
        var failure = new Error(message)
        failure.code = data && data.error ? data.error.code : 'HTTP_' + response.status
        throw failure
      }
      return data
    }

    function fmtBytes(bytes) {
      var value = Number(bytes) || 0
      if (value < 1024) return value + ' B'
      if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB'
      if (value < 1024 * 1024 * 1024) return (value / 1024 / 1024).toFixed(1) + ' MB'
      return (value / 1024 / 1024 / 1024).toFixed(2) + ' GB'
    }

    function fmtSeconds(seconds) {
      var value = Number(seconds) || 0
      if (value <= 0) return ''
      // Round once, then split: rounding the remainder alone produces "1:60".
      var total = Math.round(value)
      var minutes = Math.floor(total / 60)
      var rest = total % 60
      return minutes > 0 ? minutes + ':' + String(rest).padStart(2, '0') : value.toFixed(1) + 's'
    }

    function fmtTime(iso) {
      if (!iso) return ''
      var date = new Date(iso)
      if (Number.isNaN(date.getTime())) return ''
      var pad = function (value) {
        return String(value).padStart(2, '0')
      }
      return (
        date.getMonth() + 1 + '/' + date.getDate() + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
      )
    }

    function clampNumber(raw, fallback, min, max) {
      var value = Number(raw)
      if (!Number.isFinite(value)) return fallback
      return Math.min(max, Math.max(min, value))
    }

    /* ── small controls ───────────────────────────────────────────────── */

    function Btn(props) {
      var kind = props.kind || 'default'
      return h(
        'button',
        {
          type: 'button',
          className: 'gsv-btn',
          'data-kind': kind,
          disabled: props.disabled === true,
          title: props.title || undefined,
          'aria-label': props.ariaLabel || undefined,
          onClick: props.onClick,
        },
        props.icon || null,
        props.children ? h('span', null, props.children) : null,
      )
    }

    var FIELD_SEQ = 0

    /**
     * Give the first focusable control inside a field the label's id.
     *
     * Nested layouts (a row that holds an input plus a button) are common here,
     * so look through the children instead of assuming a single element.
     */
    function withFieldId(node, id, state) {
      if (Array.isArray(node)) {
        return node.map(function (child) {
          return withFieldId(child, id, state)
        })
      }
      if (!React.isValidElement(node) || state.done) return node
      var type = node.type
      var focusable =
        type === 'input' ||
        type === 'select' ||
        type === 'textarea' ||
        type === Select ||
        type === TextInput
      if (focusable) {
        state.done = true
        return React.cloneElement(node, { id: id })
      }
      if (node.props && node.props.children !== undefined) {
        return React.cloneElement(node, null, withFieldId(node.props.children, id, state))
      }
      return node
    }

    function Field(props) {
      var uid = useRef(null)
      if (uid.current === null) uid.current = 'gsv-f' + (FIELD_SEQ += 1)
      var control = props.label
        ? withFieldId(props.children, uid.current, { done: false })
        : props.children
      return h(
        'div',
        { className: 'gsv-field' },
        props.label ? h('label', { className: 'gsv-label', htmlFor: uid.current }, props.label) : null,
        control,
        props.hint ? h('div', { className: 'gsv-hint' }, props.hint) : null,
      )
    }

    function Select(props) {
      return h(
        'select',
        {
          className: 'gsv-select',
          id: props.id || undefined,
          value: props.value,
          disabled: props.disabled === true,
          'aria-label': props.label || undefined,
          onChange: function (event) {
            if (props.onChange) props.onChange(event.target.value)
          },
        },
        (props.options || []).map(function (option) {
          return h('option', { key: option.value, value: option.value }, option.label)
        }),
      )
    }

    function TextInput(props) {
      return h('input', {
        className: 'gsv-input',
        id: props.id || undefined,
        type: 'text',
        value: props.value,
        placeholder: props.placeholder || '',
        spellCheck: false,
        'aria-label': props.label || undefined,
        disabled: props.disabled === true,
        onChange: function (event) {
          if (props.onChange) props.onChange(event.target.value)
        },
      })
    }

    // Open dialogs, innermost last: only the top one reacts to Esc / Tab.
    var MODAL_STACK = []

    function Modal(props) {
      var ref = useRef(null)
      var restoreTo = useRef(null)
      var closeRef = useRef(props.onClose)
      closeRef.current = props.onClose
      useEffect(
        function () {
          var node = ref.current
          restoreTo.current = document.activeElement
          MODAL_STACK.push(node)
          var previousOverflow = document.body.style.overflow
          document.body.style.overflow = 'hidden'
          var onKey = function (event) {
            // Innermost dialog only: several dialogs may listen at once.
            if (MODAL_STACK[MODAL_STACK.length - 1] !== node) return
            // An IME candidate window owns Escape while composing; closing the
            // dialog there would throw away what the user is typing.
            if (event.isComposing || event.keyCode === 229) return
            if (event.key === 'Escape') {
              event.preventDefault()
              closeRef.current()
              return
            }
            if (event.key !== 'Tab' || !node) return
            var items = Array.prototype.filter.call(
              node.querySelectorAll(
                'button,input,select,textarea,a[href],[tabindex]:not([tabindex="-1"])',
              ),
              function (item) {
                return item.disabled !== true && item.offsetParent !== null
              },
            )
            if (items.length === 0) return
            var first = items[0]
            var last = items[items.length - 1]
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault()
              last.focus()
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault()
              first.focus()
            }
          }
          document.addEventListener('keydown', onKey, true)
          if (node) node.focus()
          return function () {
            document.removeEventListener('keydown', onKey, true)
            document.body.style.overflow = previousOverflow
            var index = MODAL_STACK.indexOf(node)
            if (index >= 0) MODAL_STACK.splice(index, 1)
            var target = restoreTo.current
            if (target && typeof target.focus === 'function') {
              try {
                target.focus()
              } catch (error) {
                /* element is gone */
              }
            }
          }
        },
        [],
      )
      return h(
        'div',
        {
          className: 'gsv-backdrop',
          role: 'presentation',
          onMouseDown: function (event) {
            if (event.target === event.currentTarget) props.onClose()
          },
        },
        h(
          'div',
          {
            className: 'gsv-modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': props.title,
            tabIndex: -1,
            ref: ref,
          },
          h(
            'div',
            { className: 'gsv-modal-head' },
            h('span', null, props.title),
            h('span', { className: 'gsv-spacer', style: { marginLeft: 'auto' } }),
            h(
              'button',
              {
                type: 'button',
                className: 'gsv-btn',
                'data-kind': 'ghost',
                'aria-label': props.closeLabel || 'Close',
                onClick: props.onClose,
              },
              '✕',
            ),
          ),
          h('div', { className: 'gsv-modal-body' }, props.children),
          props.footer ? h('div', { className: 'gsv-modal-foot' }, props.footer) : null,
        ),
      )
    }

    /* ── icon ─────────────────────────────────────────────────────────── */

    function WaveIcon(props) {
      var size = props.size || 22
      var active = props.active === true
      var bars = [0.34, 0.62, 0.92, 0.62, 0.34]
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          role: 'img',
          'aria-label': props.label || 'GPT-SoVITS',
          style: { opacity: active ? 1 : 0.82, display: 'block' },
        },
        bars.map(function (ratio, index) {
          var height = Math.max(3, Math.round(ratio * 14))
          var x = 4 + index * 4
          return h('rect', {
            key: index,
            x: x,
            y: 12 - height / 2,
            width: 2.4,
            height: height,
            rx: 1.2,
            fill: 'currentColor',
          })
        }),
      )
    }

    /* ── folder browser ───────────────────────────────────────────────── */

    function BrowserDialog(props) {
      var t = props.t
      var [path, setPath] = useState(props.start || '')
      var [data, setData] = useState(null)
      var [error, setError] = useState('')
      var [busy, setBusy] = useState(false)

      useEffect(
        function () {
          var alive = true
          setBusy(true)
          api('browse?path=' + encodeURIComponent(path))
            .then(function (result) {
              if (!alive) return
              setData(result)
              setError('')
            })
            .catch(function (failure) {
              if (!alive) return
              setError(failure.message)
              setData({ path: path, parent: '', entries: [] })
            })
            .finally(function () {
              if (alive) setBusy(false)
            })
          return function () {
            alive = false
          }
        },
        [path],
      )

      var entries = (data && data.entries) || []
      var current = (data && data.path) || path
      return h(
        Modal,
        {
          title: t('browse.title'),
          closeLabel: t('common.close'),
          onClose: props.onClose,
          footer: [
            h(
              Btn,
              {
                key: 'up',
                onClick: function () {
                  if (data && data.parent) setPath(data.parent)
                  else setPath('')
                },
                disabled: !data || (data.parent === '' && data.path === ''),
              },
              t('browse.up'),
            ),
            h(
              Btn,
              {
                key: 'pick',
                kind: 'primary',
                disabled: current === '',
                onClick: function () {
                  props.onPick(current)
                },
              },
              t('browse.pick'),
            ),
          ],
        },
        h('div', { className: 'gsv-crumbs' }, current === '' ? t('browse.drives') : current),
        error ? h('div', { className: 'gsv-error', role: 'alert' }, error) : null,
        h(
          'div',
          { className: 'gsv-browser' },
          entries.length === 0
            ? h('div', { className: 'gsv-empty' }, busy ? t('common.loading') : t('browse.empty'))
            : entries.map(function (entry) {
                return h(
                  'div',
                  {
                    key: entry.path,
                    className: 'gsv-item',
                    role: 'button',
                    tabIndex: 0,
                    onClick: function () {
                      if (entry.dir) setPath(entry.path)
                      else props.onPick(entry.path)
                    },
                    onKeyDown: function (event) {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        if (entry.dir) setPath(entry.path)
                        else props.onPick(entry.path)
                      }
                    },
                  },
                  h('span', { 'aria-hidden': 'true' }, entry.dir ? '📁' : '🎵'),
                  h(
                    'span',
                    { className: 'gsv-item-main' },
                    h('div', { className: 'gsv-item-text', title: entry.name }, entry.name),
                  ),
                  entry.dir ? null : h('span', { className: 'gsv-item-meta' }, fmtBytes(entry.size)),
                )
              }),
        ),
      )
    }

    /* ── voice dialog ─────────────────────────────────────────────────── */

    function VoiceDialog(props) {
      var t = props.t
      var [name, setName] = useState(props.voice ? props.voice.name : '')
      var [file, setFile] = useState(props.voice ? props.voice.refAudio : '')
      var [prompt, setPrompt] = useState(props.voice ? props.voice.promptText : '')
      var [lang, setLang] = useState(props.voice ? props.voice.promptLang : 'zh')
      var [busy, setBusy] = useState('')
      var [error, setError] = useState('')
      var [browsing, setBrowsing] = useState(false)

      var recognize = async function () {
        if (file.trim() === '') {
          setError(t('voice.filePlaceholder'))
          return
        }
        setBusy('asr')
        setError('')
        try {
          var result = await api('voices/transcribe', { method: 'POST', body: { path: file.trim(), language: lang } })
          setPrompt(result.text || '')
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }

      var save = async function () {
        setBusy('save')
        setError('')
        try {
          var result = await api('voices', {
            method: 'POST',
            body: {
              id: props.voice ? props.voice.id : undefined,
              name: name.trim(),
              refAudio: file.trim(),
              promptText: prompt.trim(),
              promptLang: lang,
            },
          })
          props.onSaved(result.voice, result.items)
        } catch (failure) {
          setError(failure.message)
          setBusy('')
        }
      }

      return h(
        Modal,
        {
          title: t('voice.title'),
          closeLabel: t('common.close'),
          onClose: props.onClose,
          footer: [
            h(Btn, { key: 'c', onClick: props.onClose }, t('voice.cancel')),
            h(
              Btn,
              {
                key: 's',
                kind: 'primary',
                disabled: busy !== '' || file.trim() === '',
                onClick: save,
              },
              busy === 'save' ? t('common.loading') : t('voice.save'),
            ),
          ],
        },
        error ? h('div', { className: 'gsv-error', role: 'alert' }, error) : null,
        h(
          Field,
          { label: t('voice.name') },
          h(TextInput, {
            value: name,
            placeholder: t('voice.namePlaceholder'),
            onChange: setName,
          }),
        ),
        h(
          Field,
          { label: t('voice.file') },
          h(
            'div',
            { className: 'gsv-row' },
            h(
              'div',
              { className: 'gsv-grow' },
              h(TextInput, { value: file, placeholder: t('voice.filePlaceholder'), onChange: setFile }),
            ),
            h(Btn, { onClick: function () { setBrowsing(true) } }, t('voice.browse')),
          ),
        ),
        h(
          Field,
          { label: t('output.language') },
          h(
            Select,
            {
              value: lang,
              onChange: setLang,
              options: ['zh', 'ja', 'en', 'ko', 'yue'].map(function (code) {
                return { value: code, label: langLabel(t, code) }
              }),
            },
          ),
        ),
        h(
          Field,
          {
            label: t('voice.prompt'),
            hint: t('voice.hint'),
          },
          h('textarea', {
            className: 'gsv-textarea',
            style: { minHeight: '64px' },
            value: prompt,
            placeholder: t('voice.promptPlaceholder'),
            onChange: function (event) {
              setPrompt(event.target.value)
            },
          }),
          h(
            'div',
            { className: 'gsv-row', style: { marginTop: '6px' } },
            h(
              Btn,
              { onClick: recognize, disabled: busy !== '' || file.trim() === '' },
              busy === 'asr' ? t('voice.transcribing') : t('voice.transcribe'),
            ),
          ),
        ),
        browsing
          ? h(BrowserDialog, {
              t: t,
              start: file ? file.replace(/[\\/][^\\/]*$/, '') : '',
              onClose: function () {
                setBrowsing(false)
              },
              onPick: function (picked) {
                setBrowsing(false)
                setFile(picked)
              },
            })
          : null,
      )
    }

    /* ── output tab ───────────────────────────────────────────────────── */

    function OutputTab(props) {
      var t = props.t
      var boot = props.boot
      var settings = boot.settings || {}
      var models = props.models
      var voices = props.voices

      var [text, setText] = useState('')
      var [lang, setLang] = useState(settings.textLang || 'zh')
      var [modelId, setModelId] = useState(settings.lastModelId || '')
      var [voiceId, setVoiceId] = useState(settings.lastVoiceId || '')
      var [speed, setSpeed] = useState(Number((settings.infer && settings.infer.speedFactor) || 1))
      var [steps, setSteps] = useState(Number((settings.infer && settings.infer.sampleSteps) || 32))
      var [split, setSplit] = useState((settings.infer && settings.infer.textSplitMethod) || 'cut5')
      var [advanced, setAdvanced] = useState(false)
      var [busy, setBusy] = useState('')
      var [error, setError] = useState('')
      var [notice, setNotice] = useState('')
      var [audio, setAudio] = useState(null)
      var [history, setHistory] = useState(props.history || [])
      var [voicing, setVoicing] = useState(false)
      // Read-aloud preset: the same settings row the Host uses when it speaks
      // finished replies, edited here so the panel stays the single source.
      var [speak, setSpeak] = useState({
        enabled: !!settings.speakEnabled,
        modelId: settings.speakModelId || '',
        voiceId: settings.speakVoiceId || '',
        speed: String(Number(settings.speakSpeed || 1)),
        maxChars: String(Number(settings.speakMaxChars || 200)),
      })
      var [speakBusy, setSpeakBusy] = useState('')
      var [speakNotice, setSpeakNotice] = useState('')

      useEffect(
        function () {
          // Also recover when the remembered model was deleted meanwhile: a stale
          // id would be sent to the server while the select shows the first entry.
          if (models.length === 0) return
          var exists = models.some(function (item) {
            return item.id === modelId
          })
          if (!exists) setModelId(models[0].id)
        },
        [models, modelId],
      )
      useEffect(
        function () {
          if (voices.length === 0) return
          var exists = voices.some(function (item) {
            return item.id === voiceId
          })
          if (!exists) setVoiceId(voices[0].id)
        },
        [voices, voiceId],
      )
      useEffect(
        function () {
          if (models.length === 0 || speak.modelId !== '') return
          void patchSpeak({ modelId: models[0].id })
        },
        [models, speak.modelId],
      )
      useEffect(
        function () {
          if (voices.length === 0 || speak.voiceId !== '') return
          void patchSpeak({ voiceId: voices[0].id })
        },
        [voices, speak.voiceId],
      )
      useEffect(
        function () {
          if (props.history && props.history.length > 0) setHistory(props.history)
        },
        [props.history],
      )

      var patchSpeak = async function (patch) {
        var next = {
          enabled: patch.enabled === undefined ? speak.enabled : patch.enabled,
          modelId: patch.modelId === undefined ? speak.modelId : patch.modelId,
          voiceId: patch.voiceId === undefined ? speak.voiceId : patch.voiceId,
          speed: patch.speed === undefined ? speak.speed : patch.speed,
          maxChars: patch.maxChars === undefined ? speak.maxChars : patch.maxChars,
        }
        setSpeak(next)
        setSpeakNotice('')
        try {
          await api('settings', {
            method: 'POST',
            body: {
              speakEnabled: next.enabled,
              speakModelId: next.modelId,
              speakVoiceId: next.voiceId,
              speakSpeed: Number(next.speed) || 1,
              speakMaxChars: Number(next.maxChars) || 200,
            },
          })
          if (patch.enabled !== undefined) {
            setSpeakNotice(patch.enabled ? t('speak.enabledHint') : t('speak.disabledHint'))
          }
        } catch (failure) {
          setError(failure.message)
        }
      }

      var testSpeak = async function () {
        setSpeakBusy('test')
        setError('')
        try {
          var result = await api('speak/test', { method: 'POST', body: {} })
          setSpeakNotice(t('speak.testReady', { seconds: fmtSeconds(result.audio.duration) }))
          if (typeof Audio === 'function') {
            // One click here also unlocks later programmatic playback.
            var player = new Audio(result.audio.url)
            void player.play().catch(function () {})
          }
        } catch (failure) {
          setError(failure.message)
        } finally {
          setSpeakBusy('')
        }
      }

      var polish = async function () {
        if (text.trim() === '') {
          setError(t('output.placeholder'))
          return
        }
        setBusy('polish')
        setError('')
        try {
          var result = await api('ai/speakable', { method: 'POST', body: { text: text, language: lang } })
          if (result.text) {
            setText(result.text)
            setNotice('')
          }
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }

      var speak = async function () {
        if (text.trim() === '') {
          setError(t('output.placeholder'))
          return
        }
        if (voiceId === '') {
          setError(t('output.needVoice'))
          return
        }
        setBusy('tts')
        setError('')
        try {
          var result = await api('tts', {
            method: 'POST',
            body: {
              text: text,
              lang: lang,
              modelId: modelId,
              voiceId: voiceId,
              infer: {
                speedFactor: clampNumber(speed, 1, 0.5, 2),
                sampleSteps: Math.round(clampNumber(steps, 32, 4, 64)),
                textSplitMethod: split,
              },
            },
          })
          setAudio(result.audio)
          setHistory(function (items) {
            return [result.audio].concat(items).slice(0, 100)
          })
          props.onRefreshState()
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }

      var modelOptions = models.length
        ? models.map(function (model) {
            return {
              value: model.id,
              label:
                model.name +
                ' · ' +
                (model.version || '?') +
                (model.complete === false ? ' ' + t('model.incomplete') : ''),
            }
          })
        : [{ value: '', label: t('common.none') }]

      var voiceOptions = voices.length
        ? voices.map(function (voice) {
            return { value: voice.id, label: voice.name + (voice.duration ? ' · ' + fmtSeconds(voice.duration) : '') }
          })
        : [{ value: '', label: t('common.none') }]

      return h(
        'div',
        { className: 'gsv-grid' },
        h(
          'div',
          { className: 'gsv-card' },
          error ? h('div', { className: 'gsv-error', role: 'alert' }, error) : null,
          notice ? h('div', { className: 'gsv-note' }, notice) : null,
          h(
            Field,
            { label: t('output.text') },
            h('textarea', {
              className: 'gsv-textarea',
              value: text,
              placeholder: t('output.placeholder'),
              onChange: function (event) {
                setText(event.target.value)
              },
              onKeyDown: function (event) {
                if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                  event.preventDefault()
                  if (busy === '') speak()
                }
              },
            }),
            h(
              'div',
              { className: 'gsv-row', style: { marginTop: '8px' } },
              h(
                Btn,
                { onClick: polish, disabled: busy !== '' || text.trim() === '' },
                busy === 'polish' ? t('output.polishing') : '✦ ' + t('output.polish'),
              ),
              h('span', { className: 'gsv-hint', style: { marginLeft: 'auto' } }, t('output.charCount', { n: text.length })),
            ),
          ),
          h(
            'div',
            { className: 'gsv-split' },
            h(
              Field,
              { label: t('output.model') },
              models.length === 0
                ? h('div', { className: 'gsv-empty' }, t('empty.models'))
                : h(Select, { value: modelId, onChange: setModelId, options: modelOptions, label: t('output.model') }),
            ),
            h(
              Field,
              { label: t('output.language') },
              h(
                Select,
                {
                  value: lang,
                  label: t('output.language'),
                  onChange: setLang,
                  options: ['zh', 'ja', 'en', 'ko', 'yue', 'auto'].map(function (code) {
                    return { value: code, label: langLabel(t, code) }
                  }),
                },
              ),
            ),
          ),
          h(
            Field,
            { label: t('output.voice') },
            h(
              'div',
              { className: 'gsv-row' },
              h(
                'div',
                { className: 'gsv-grow' },
                voices.length === 0
                  ? h('div', { className: 'gsv-empty' }, t('empty.voices'))
                  : h(Select, { value: voiceId, onChange: setVoiceId, options: voiceOptions, label: t('output.voice') }),
              ),
              h(Btn, { onClick: function () { setVoicing(true) } }, '＋ ' + t('output.addVoice')),
            ),
          ),
          h(
            'div',
            { className: 'gsv-row', style: { marginTop: '4px' } },
            h(
              'label',
              { className: 'gsv-toggle' },
              h('input', {
                type: 'checkbox',
                checked: advanced,
                onChange: function (event) {
                  setAdvanced(event.target.checked)
                },
              }),
              t('output.advanced'),
            ),
            h('span', { className: 'gsv-spacer', style: { marginLeft: 'auto' } }),
            h(
              Btn,
              {
                kind: 'primary',
                onClick: speak,
                disabled: busy !== '' || text.trim() === '' || voiceId === '',
              },
              busy === 'tts' ? t('output.generating') : '▶ ' + t('output.generate'),
            ),
          ),
          advanced
            ? h(
                'div',
                { className: 'gsv-split', style: { marginTop: '10px' } },
                h(
                  Field,
                  { label: t('output.speed'), hint: '0.5 – 2.0' },
                  h(TextInput, {
                    value: String(speed),
                    onChange: function (value) {
                      setSpeed(value)
                    },
                  }),
                ),
                h(
                  Field,
                  { label: t('output.steps'), hint: '4 – 64' },
                  h(TextInput, {
                    value: String(steps),
                    onChange: function (value) {
                      setSteps(value)
                    },
                  }),
                ),
                h(
                  Field,
                  { label: t('output.split') },
                  h(
                    Select,
                    {
                      value: split,
                      onChange: setSplit,
                      options: (boot.splitMethods || []).map(function (item) {
                        return { value: item.value, label: item.label }
                      }),
                    },
                  ),
                ),
              )
            : null,
        ),
        h(
          'div',
          { className: 'gsv-card' },
          h('div', { className: 'gsv-card-title' }, '🔊 ' + t('speak.title')),
          h('div', { className: 'gsv-hint' }, t('speak.hint')),
          h(
            'div',
            { className: 'gsv-row', style: { marginTop: '8px' } },
            h(
              'label',
              { className: 'gsv-toggle' },
              h('input', {
                type: 'checkbox',
                role: 'switch',
                'aria-checked': speak.enabled ? 'true' : 'false',
                checked: speak.enabled,
                onChange: function (event) {
                  void patchSpeak({ enabled: event.target.checked })
                },
              }),
              t('speak.enable'),
            ),
            h('span', { className: 'gsv-spacer', style: { marginLeft: 'auto' } }),
            h(
              Btn,
              {
                onClick: testSpeak,
                disabled: speakBusy !== '' || speak.modelId === '' || speak.voiceId === '',
                title: t('speak.testHint'),
              },
              speakBusy === 'test' ? t('speak.testing') : '♪ ' + t('speak.test'),
            ),
          ),
          h(
            'div',
            { className: 'gsv-split', style: { marginTop: '10px' } },
            h(
              Field,
              { label: t('speak.model') },
              h(Select, {
                value: speak.modelId,
                onChange: function (value) {
                  void patchSpeak({ modelId: value })
                },
                options: modelOptions,
              }),
            ),
            h(
              Field,
              { label: t('speak.voice') },
              h(Select, {
                value: speak.voiceId,
                onChange: function (value) {
                  void patchSpeak({ voiceId: value })
                },
                options: voiceOptions,
              }),
            ),
            h(
              Field,
              { label: t('speak.speed'), hint: '0.5 – 2.0' },
              h(TextInput, {
                value: speak.speed,
                onChange: function (value) {
                  void patchSpeak({ speed: value })
                },
              }),
            ),
            h(
              Field,
              { label: t('speak.maxChars'), hint: '40 – 2000' },
              h(TextInput, {
                value: speak.maxChars,
                onChange: function (value) {
                  void patchSpeak({ maxChars: value })
                },
              }),
            ),
          ),
          speakNotice === ''
            ? null
            : h('div', { className: 'gsv-hint', style: { marginTop: '8px' } }, speakNotice),
        ),
        h(
          'div',
          null,
          h(
            'div',
            { className: 'gsv-card' },
            h('div', { className: 'gsv-card-title' }, t('output.result')),
            audio
              ? h(
                  'div',
                  null,
                  h('audio', {
                    className: 'gsv-audio',
                    controls: true,
                    src: audio.url,
                    preload: 'metadata',
                    // key: switching history entry must reload the source
                    key: audio.id || audio.url,
                    'aria-label': t('output.result') + (audio.text ? ' · ' + audio.text.slice(0, 40) : ''),
                  }),
                  h(
                    'div',
                    { className: 'gsv-item-meta', style: { marginTop: '8px' } },
                    [audio.modelName || t('common.none'), audio.voiceName, fmtSeconds(audio.duration), fmtBytes(audio.bytes)]
                      .filter(Boolean)
                      .join(' · '),
                  ),
                  h(
                    'div',
                    { className: 'gsv-row', style: { marginTop: '8px' } },
                    h(
                      'a',
                      {
                        className: 'gsv-btn',
                        href: audio.url,
                        download: audio.file,
                        style: { textDecoration: 'none' },
                      },
                      '⤓ ' + t('output.download'),
                    ),
                  ),
                )
              : h('div', { className: 'gsv-empty' }, t('output.emptyResult')),
          ),
          h(
            'div',
            { className: 'gsv-card' },
            h(
              'div',
              { className: 'gsv-card-title' },
              t('output.history'),
              h('span', { className: 'gsv-spacer' }),
              h(
                Btn,
                {
                  kind: 'ghost',
                  ariaLabel: t('action.refresh'),
                  onClick: function () {
                    api('history')
                      .then(function (result) {
                        setHistory(result.items || [])
                      })
                      .catch(function (failure) {
                        setError(failure.message)
                      })
                  },
                },
                '↻',
              ),
            ),
            history.length === 0
              ? h('div', { className: 'gsv-empty' }, t('output.emptyHistory'))
              : h(
                  'ul',
                  { className: 'gsv-list' },
                  history.slice(0, 20).map(function (item) {
                    return h(
                      'li',
                      {
                        key: item.id,
                        className: 'gsv-item',
                        'data-active': audio && audio.id === item.id ? 'true' : 'false',
                        role: 'button',
                        tabIndex: 0,
                        onClick: function () {
                          setAudio(item)
                        },
                        onKeyDown: function (event) {
                          if (event.key === 'Enter') setAudio(item)
                        },
                      },
                      h(
                        'span',
                        { className: 'gsv-item-main' },
                        h('div', { className: 'gsv-item-text', title: item.text }, item.text),
                        h(
                          'div',
                          { className: 'gsv-item-meta' },
                          [fmtTime(item.createdAt), item.voiceName, fmtSeconds(item.duration)].filter(Boolean).join(' · '),
                        ),
                      ),
                    )
                  }),
                ),
          ),
        ),
        voicing
          ? h(VoiceDialog, {
              t: t,
              onClose: function () {
                setVoicing(false)
              },
              onSaved: function (voice, items) {
                setVoicing(false)
                props.onVoices(items)
                setVoiceId(voice.id)
              },
            })
          : null,
      )
    }

    /* ── training tab ─────────────────────────────────────────────────── */

    function StepRow(props) {
      var t = props.t
      var status = props.step.status || 'pending'
      var mark = status === 'done' ? '✓' : status === 'failed' ? '!' : ''
      return h(
        'li',
        { className: 'gsv-step', 'data-status': status },
        h('span', { className: 'gsv-step-dot', 'aria-hidden': 'true' }, mark),
        h('span', null, props.step.title),
        props.step.detail ? h('span', { className: 'gsv-item-meta' }, ' · ' + props.step.detail) : null,
      )
    }

    function TrainTab(props) {
      var t = props.t
      var boot = props.boot
      var [folder, setFolder] = useState('')
      var [name, setName] = useState('')
      var [version, setVersion] = useState('v2')
      var [asrLang, setAsrLang] = useState('zh')
      var [sovitsEpochs, setSovitsEpochs] = useState(8)
      var [sovitsBatch, setSovitsBatch] = useState(4)
      var [gptEpochs, setGptEpochs] = useState(15)
      var [gptBatch, setGptBatch] = useState(4)
      var [doSovits, setDoSovits] = useState(true)
      var [doGpt, setDoGpt] = useState(true)
      var [probe, setProbe] = useState(null)
      var [describe, setDescribe] = useState(null)
      var [notes, setNotes] = useState('')
      var [busy, setBusy] = useState('')
      var [error, setError] = useState('')
      var [browsing, setBrowsing] = useState(false)
      // Kept as strings so the inputs can be typed into; clamped on send.
      var [slice, setSlice] = useState({
        threshold: '-34',
        minLength: '4000',
        minInterval: '300',
        hopSize: '10',
        maxSilKept: '500',
        max: '0.9',
        alpha: '0.25',
      })
      var [showSlice, setShowSlice] = useState(false)
      var setSliceField = function (key) {
        return function (value) {
          setSlice(function (current) {
            var next = Object.assign({}, current)
            next[key] = value
            return next
          })
        }
      }
      var [job, setJob] = useState(null)
      var [log, setLog] = useState('')
      var logRef = useRef(null)
      var offsetRef = useRef(0)

      // One experiment at a time: a second run would overwrite the same logs and
      // weight folders while the first is still writing.
      var running = !!(job && (job.status === 'running' || job.status === 'queued'))

      var options = {
        folder: folder,
        expName: name,
        version: version,
        asrLanguage: asrLang,
        sovitsEpochs: Math.round(clampNumber(sovitsEpochs, 8, 1, 100)),
        sovitsBatchSize: Math.round(clampNumber(sovitsBatch, 4, 1, 64)),
        gptEpochs: Math.round(clampNumber(gptEpochs, 15, 1, 100)),
        gptBatchSize: Math.round(clampNumber(gptBatch, 4, 1, 64)),
        doSovits: doSovits,
        doGpt: doGpt,
        slice: {
          threshold: clampNumber(slice.threshold, -34, -80, 0),
          minLength: clampNumber(slice.minLength, 4000, 500, 60000),
          minInterval: clampNumber(slice.minInterval, 300, 50, 5000),
          hopSize: clampNumber(slice.hopSize, 10, 1, 50),
          maxSilKept: clampNumber(slice.maxSilKept, 500, 0, 5000),
          max: clampNumber(slice.max, 0.9, 0.1, 1),
          alpha: clampNumber(slice.alpha, 0.25, 0, 1),
        },
      }

      var check = async function () {
        if (folder.trim() === '') {
          setError(t('train.noFolder'))
          return
        }
        setBusy('check')
        setError('')
        try {
          var result = await api('train/preflight', { method: 'POST', body: { folder: folder, options: options } })
          setProbe(result)
          setDescribe(result.describe || null)
          if (result.options && result.options.expName && name === '') {
            setName(result.options.expName)
          }
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }

      var plan = async function () {
        if (folder.trim() === '') {
          setError(t('train.noFolder'))
          return
        }
        setBusy('plan')
        setError('')
        try {
          var result = await api('ai/plan', { method: 'POST', body: { folder: folder } })
          var next = result.options || {}
          if (next.expName) setName(next.expName)
          if (next.version && TRAIN_VERSIONS.indexOf(next.version) >= 0) setVersion(next.version)
          if (next.asrLanguage) setAsrLang(next.asrLanguage)
          if (next.sovitsEpochs) setSovitsEpochs(next.sovitsEpochs)
          if (next.sovitsBatchSize) setSovitsBatch(next.sovitsBatchSize)
          if (next.gptEpochs) setGptEpochs(next.gptEpochs)
          if (next.gptBatchSize) setGptBatch(next.gptBatchSize)
          setNotes((result.plan && result.plan.notes) || '')
          setDescribe(result.describe || null)
          setProbe({ ok: true, files: result.files, bytes: result.bytes })
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }

      var start = async function () {
        if (folder.trim() === '') {
          setError(t('train.noFolder'))
          return
        }
        setBusy('start')
        setError('')
        try {
          var result = await api('train', { method: 'POST', body: { options: options } })
          setJob(result.job)
          setDescribe(result.describe || describe)
          offsetRef.current = 0
          setLog('')
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }

      var cancel = async function () {
        if (!job) return
        try {
          var result = await api('jobs/' + job.id + '/cancel', { method: 'POST' })
          setJob(result.job)
        } catch (failure) {
          setError(failure.message)
        }
      }

      var fixLabels = async function () {
        if (name.trim() === '') {
          setError(t('train.namePlaceholder'))
          return
        }
        setBusy('fix')
        try {
          var result = await api('ai/repair', { method: 'POST', body: { expName: name, language: asrLang } })
          setNotes(t('labels.done', { n: result.count }))
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }

      // Poll the running job (and adopt the newest one when the tab opens).
      useEffect(
        function () {
          if (props.jobs && props.jobs.length > 0 && job === null) {
            setJob(props.jobs[0])
            offsetRef.current = 0
          }
        },
        [props.jobs, job],
      )

      useEffect(
        function () {
          if (!job || (job.status !== 'running' && job.status !== 'queued')) return undefined
          var alive = true
          var timer = setInterval(function () {
            api('jobs/' + job.id + '/log?offset=' + offsetRef.current)
              .then(function (result) {
                if (!alive) return
                if (result.status) {
                  setJob(function (current) {
                    return current ? Object.assign({}, current, { status: result.status, steps: result.steps || current.steps }) : current
                  })
                }
                if (result.text) {
                  offsetRef.current = result.offset || offsetRef.current + result.text.length
                  setLog(function (current) {
                    return (current + result.text).slice(-40000)
                  })
                  if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
                }
              })
              .catch(function (failure) {
                if (alive) setError(failure.message)
              })
          }, 2000)
          return function () {
            alive = false
            clearInterval(timer)
          }
        },
        // Depend on the identity of the running job, not the object: polling
        // rewrites `job` every 2s and would otherwise restart the interval forever.
        [job && job.id, job && job.status],
      )

      var statusLabel = function (status) {
        return t('job.status.' + status) || status
      }

      return h(
        'div',
        { className: 'gsv-grid' },
        h(
          'div',
          null,
          h(
            'div',
            { className: 'gsv-card' },
            h('div', { className: 'gsv-card-title' }, t('train.sec1')),
            error ? h('div', { className: 'gsv-error', role: 'alert' }, error) : null,
            h(
              Field,
              { label: t('train.folder') },
              h(
                'div',
                { className: 'gsv-row' },
                h(
                  'div',
                  { className: 'gsv-grow' },
                  h(TextInput, {
                    value: folder,
                    placeholder: t('train.folderPlaceholder'),
                    onChange: setFolder,
                  }),
                ),
                h(Btn, { onClick: function () { setBrowsing(true) } }, t('train.browse')),
              ),
            ),
            h(
              'div',
              { className: 'gsv-row', style: { marginTop: '10px' } },
              h(
                Btn,
                {
                  kind: 'ghost',
                  onClick: function () {
                    setShowSlice(!showSlice)
                  },
                },
                (showSlice ? '▾ ' : '▸ ') + t('train.sliceParams'),
              ),
              h('span', { className: 'gsv-hint' }, t('train.sliceHint')),
            ),
            showSlice
              ? h(
                  'div',
                  { className: 'gsv-split', style: { marginTop: '8px' } },
                  h(
                    Field,
                    { label: t('train.sliceThreshold') },
                    h(TextInput, { value: slice.threshold, onChange: setSliceField('threshold') }),
                  ),
                  h(
                    Field,
                    { label: t('train.sliceMinLength') },
                    h(TextInput, { value: slice.minLength, onChange: setSliceField('minLength') }),
                  ),
                  h(
                    Field,
                    { label: t('train.sliceMinInterval') },
                    h(TextInput, { value: slice.minInterval, onChange: setSliceField('minInterval') }),
                  ),
                  h(
                    Field,
                    { label: t('train.sliceHopSize') },
                    h(TextInput, { value: slice.hopSize, onChange: setSliceField('hopSize') }),
                  ),
                  h(
                    Field,
                    { label: t('train.sliceMaxSilKept') },
                    h(TextInput, { value: slice.maxSilKept, onChange: setSliceField('maxSilKept') }),
                  ),
                  h(
                    Field,
                    { label: t('train.sliceMax') },
                    h(TextInput, { value: slice.max, onChange: setSliceField('max') }),
                  ),
                  h(
                    Field,
                    { label: t('train.sliceAlpha') },
                    h(TextInput, { value: slice.alpha, onChange: setSliceField('alpha') }),
                  ),
                  h(
                    'div',
                    { className: 'gsv-hint', style: { gridColumn: '1 / -1' } },
                    t('train.sliceResetHint'),
                    ' ',
                    h(
                      Btn,
                      {
                        kind: 'ghost',
                        onClick: function () {
                          setSlice({
                            threshold: '-34',
                            minLength: '4000',
                            minInterval: '300',
                            hopSize: '10',
                            maxSilKept: '500',
                            max: '0.9',
                            alpha: '0.25',
                          })
                        },
                      },
                      t('train.sliceReset'),
                    ),
                  ),
                )
              : null,
            h(
              'div',
              { className: 'gsv-row' },
              h(
                Btn,
                { onClick: check, disabled: busy !== '' || running },
                busy === 'check' ? t('common.loading') : t('train.check'),
              ),
              h(Btn, { onClick: plan, disabled: busy !== '' || running }, busy === 'plan' ? t('train.planning') : '✦ ' + t('train.plan')),
              probe
                ? h(
                    'span',
                    { className: 'gsv-hint' },
                    probe.ok === false
                      ? probe.message || t('train.noFiles')
                      : t('train.files', { n: probe.files, size: fmtBytes(probe.bytes) }),
                  )
                : null,
            ),
            notes ? h('div', { className: 'gsv-note', style: { marginTop: '10px' } }, t('train.planNotesLine', { text: notes })) : null,
            describe
              ? h(
                  'div',
                  { className: 'gsv-hint', style: { marginTop: '8px' } },
                  t('train.pathsLine', { exp: describe.expDir, weights: describe.weightDir }),
                )
              : null,
            h(
              'div',
              { className: 'gsv-split' },
              h(
                Field,
                { label: t('train.name') },
                h(TextInput, { value: name, placeholder: t('train.namePlaceholder'), onChange: setName }),
              ),
              h(
                Field,
                { label: t('train.version') },
                h(
                  Select,
                  {
                    value: version,
                    onChange: setVersion,
                    options: TRAIN_VERSIONS.map(function (item) {
                      return { value: item, label: item }
                    }),
                  },
                ),
              ),
              h(
                Field,
                { label: t('train.asrLang') },
                h(
                  Select,
                  {
                    value: asrLang,
                    onChange: setAsrLang,
                    options: ['zh', 'ja', 'en', 'ko', 'yue'].map(function (code) {
                      return { value: code, label: langLabel(t, code) }
                    }),
                  },
                ),
              ),
            ),
          ),
          h(
            'div',
            { className: 'gsv-card' },
            h('div', { className: 'gsv-card-title' }, t('train.sec2')),
            h(
              'div',
              { className: 'gsv-split', style: { marginTop: '10px' } },
              h(
                Field,
                { label: t('train.sovits') + ' · ' + t('train.epochs') },
                h(TextInput, { value: String(sovitsEpochs), onChange: setSovitsEpochs, disabled: !doSovits }),
              ),
              h(
                Field,
                { label: t('train.sovits') + ' · ' + t('train.batch') },
                h(TextInput, { value: String(sovitsBatch), onChange: setSovitsBatch, disabled: !doSovits }),
              ),
              h(
                Field,
                { label: t('train.gpt') + ' · ' + t('train.epochs') },
                h(TextInput, { value: String(gptEpochs), onChange: setGptEpochs, disabled: !doGpt }),
              ),
              h(
                Field,
                { label: t('train.gpt') + ' · ' + t('train.batch') },
                h(TextInput, { value: String(gptBatch), onChange: setGptBatch, disabled: !doGpt }),
              ),
            ),
            h(
              'div',
              { className: 'gsv-row', style: { marginTop: '10px' } },
              h(
                'label',
                { className: 'gsv-toggle' },
                h('input', {
                  type: 'checkbox',
                  checked: doSovits,
                  onChange: function (event) {
                    setDoSovits(event.target.checked)
                  },
                }),
                t('train.sovits'),
              ),
              h(
                'label',
                { className: 'gsv-toggle' },
                h('input', {
                  type: 'checkbox',
                  checked: doGpt,
                  onChange: function (event) {
                    setDoGpt(event.target.checked)
                  },
                }),
                t('train.gpt'),
              ),
              h('span', { className: 'gsv-spacer', style: { marginLeft: 'auto' } }),
              h(
                Btn,
                {
                  onClick: fixLabels,
                  disabled: busy !== '' || running || name.trim() === '',
                  title: t('labels.fix'),
                },
                busy === 'fix' ? t('labels.fixing') : '✦ ' + t('labels.fix'),
              ),
              h(
                Btn,
                {
                  kind: 'primary',
                  onClick: start,
                  disabled: busy !== '' || running || (!doSovits && !doGpt),
                  title: running ? t('train.running') : undefined,
                },
                busy === 'start' ? t('train.starting') : '⚙ ' + t('train.start'),
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'gsv-card' },
          h('div', { className: 'gsv-card-title' }, t('train.sec3')),
          h('div', { className: 'gsv-hint' }, t('train.sec3Hint')),
          props.onOpenOutput
            ? h(
                'div',
                { className: 'gsv-row', style: { marginTop: '10px' } },
                h(Btn, { onClick: function () { props.onOpenOutput() } }, '↗ ' + t('train.openOutput')),
              )
            : null,
        ),
        h(
          'div',
          { className: 'gsv-card' },
          h(
            'div',
            { className: 'gsv-card-title' },
            t('train.jobs'),
            job ? h('span', { className: 'gsv-badge' }, statusLabel(job.status)) : null,
            h('span', { className: 'gsv-spacer' }),
            job && (job.status === 'running' || job.status === 'queued')
              ? h(Btn, { kind: 'ghost', onClick: cancel }, t('train.cancel'))
              : null,
          ),
          !job
            ? h('div', { className: 'gsv-empty' }, t('train.emptyJobs'))
            : h(
                'div',
                null,
                h('div', { className: 'gsv-item-text', style: { marginBottom: '6px' } }, job.title || t('train.jobs')),
                h(
                  'ul',
                  { className: 'gsv-steps' },
                  (job.steps || []).map(function (step) {
                    return h(StepRow, { key: step.id, step: step, t: t })
                  }),
                ),
                h(
                  'div',
                  { className: 'gsv-label', style: { marginTop: '10px' } },
                  t('train.log'),
                ),
                h('pre', { className: 'gsv-log', ref: logRef }, log || t('common.loading')),
              ),
          props.jobs && props.jobs.length > 1
            ? h(
                'ul',
                { className: 'gsv-list', style: { marginTop: '10px' } },
                props.jobs.slice(0, 6).map(function (item) {
                  return h(
                    'li',
                    {
                      key: item.id,
                      className: 'gsv-item',
                      'data-active': job && job.id === item.id ? 'true' : 'false',
                      role: 'button',
                      tabIndex: 0,
                      onClick: function () {
                        setJob(item)
                        offsetRef.current = 0
                        setLog('')
                      },
                      onKeyDown: function (event) {
                        if (event.key === 'Enter') {
                          setJob(item)
                          offsetRef.current = 0
                          setLog('')
                        }
                      },
                    },
                    h(
                      'span',
                      { className: 'gsv-item-main' },
                      h('div', { className: 'gsv-item-text', title: item.title }, item.title),
                      h('div', { className: 'gsv-item-meta' }, [fmtTime(item.createdAt), statusLabel(item.status)].filter(Boolean).join(' · ')),
                    ),
                  )
                }),
              )
            : null,
        ),
        browsing
          ? h(BrowserDialog, {
              t: t,
              start: folder,
              onClose: function () {
                setBrowsing(false)
              },
              onPick: function (picked) {
                setBrowsing(false)
                setFolder(picked)
                setProbe(null)
              },
            })
          : null,
      )
    }

    /* ── panel ────────────────────────────────────────────────────────── */

    /**
     * Invisible player parked under the composer.
     *
     * It asks the Host "anything new to say?" and plays whatever arrived since its
     * cursor, so replies spoken while the panel is closed still get read out.  The
     * component renders nothing and never touches the surrounding DOM.
     */
    function Speaker() {
      var cursorRef = useRef(0)
      useEffect(function () {
        var alive = true
        var timer = null
        var playing = null
        var pending = []
        var finish = function () {
          playing = null
          var next = pending.shift()
          if (!next) return
          start(next)
        }
        var start = function (item) {
          if (typeof Audio !== 'function') return
          playing = new Audio(item.url)
          playing.addEventListener('ended', finish)
          playing.addEventListener('error', finish)
          void playing.play().catch(finish)
        }
        var drain = async function () {
          try {
            var result = await api('spoken?since=' + cursorRef.current)
            if (!alive) return
            var cursor = Number(result.cursor)
            if (Number.isFinite(cursor)) cursorRef.current = cursor
            var items = Array.isArray(result.items) ? result.items : []
            for (var i = 0; i < items.length; i += 1) pending.push(items[i])
            if (playing === null) finish()
          } catch {
            // Host restarting or the plugin disabled: try again on the next tick.
          }
        }
        timer = setInterval(function () {
          void drain()
        }, 2000)
        void drain()
        return function () {
          alive = false
          if (timer) clearInterval(timer)
          pending.length = 0
          if (playing) {
            playing.pause()
            playing = null
          }
        }
      }, [])
      return null
    }

    function Panel(props) {
      var t = props.t
      var [tab, setTab] = useState('output')
      var [boot, setBoot] = useState({ loading: true })
      var [models, setModels] = useState([])
      var [voices, setVoices] = useState([])
      var [jobs, setJobs] = useState([])
      var [history, setHistory] = useState([])
      var [error, setError] = useState('')
      var [rootDraft, setRootDraft] = useState('')
      var [busy, setBusy] = useState('')

      var refreshState = useCallback(function (options) {
        // Background polling must not wipe a message the user is still reading.
        var quiet = !!(options && options.quiet)
        return api('state')
          .then(function (result) {
            setBoot(Object.assign({ loading: false }, result))
            setRootDraft(function (current) {
              return current === '' ? result.root || '' : current
            })
            setJobs(result.jobs || [])
            if (!quiet) setError('')
            if (result.rootOk) {
              api('models')
                .then(function (resultModels) {
                  setModels(resultModels.models || [])
                })
                .catch(function (failure) {
                  if (!quiet) setError(failure.message)
                })
              api('voices')
                .then(function (resultVoices) {
                  setVoices(resultVoices.items || [])
                })
                .catch(function (failure) {
                  if (!quiet) setError(failure.message)
                })
            }
          })
          .catch(function (failure) {
            setBoot({ loading: false, rootOk: false, rootReason: failure.message, settings: {} })
            setError(failure.message)
          })
      }, [])

      useEffect(
        function () {
          refreshState()
          api('history')
            .then(function (result) {
              setHistory(result.items || [])
            })
            .catch(function (failure) {
              setError(failure.message)
            })
        },
        [refreshState],
      )

      // Keep the header status fresh without asking the user to hit refresh.
      useEffect(
        function () {
          var timer = setInterval(function () {
            refreshState({ quiet: true })
          }, 20000)
          return function () {
            clearInterval(timer)
          }
        },
        [refreshState],
      )

      var openWebui = async function () {
        setBusy('webui')
        setError('')
        try {
          var result = await api('webui', { method: 'POST' })
          window.open(result.url, '_blank', 'noopener')
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }

      var startApi = async function () {
        setBusy('api')
        setError('')
        try {
          await api('api/start', { method: 'POST' })
          await refreshState()
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }

      var saveRoot = async function () {
        setBusy('root')
        setError('')
        try {
          await api('settings', { method: 'POST', body: { sovitsRoot: rootDraft.trim() } })
          await refreshState()
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }

      var settings = boot.settings || {}
      var statusDot = boot.loading ? { 'data-busy': 'true' } : boot.api && boot.api.up ? { 'data-on': 'true' } : {}

      return h(
        'div',
        { className: 'gsv-root' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'gsv-head' },
          h(WaveIcon, { size: 26, active: true }),
          h(
            'div',
            { className: 'gsv-head-main' },
            h('div', { className: 'gsv-title' }, t('panel.title')),
            h('div', { className: 'gsv-sub' }, t('panel.subtitle')),
          ),
          h(
            'div',
            { className: 'gsv-head-actions' },
            h(
              'span',
              { className: 'gsv-badge', title: settings.sovitsRoot || '' },
              h('span', Object.assign({ className: 'gsv-dot' }, statusDot)),
              boot.loading
                ? t('common.loading')
                : boot.api && boot.api.up
                  ? t('status.online')
                  : t('status.offline'),
            ),
            h('span', { className: 'gsv-badge' }, t('status.modelCount', { n: (models || []).length })),
            boot.rootOk && (!boot.api || !boot.api.up)
              ? h(Btn, { onClick: startApi, disabled: busy !== '' }, busy === 'api' ? '…' : t('action.startApi'))
              : null,
            h(Btn, { onClick: openWebui, disabled: busy !== '' }, '↗ ' + t('action.webui')),
            h(
              Btn,
              {
                kind: 'ghost',
                ariaLabel: t('action.refresh'),
                onClick: function () {
                  refreshState()
                },
              },
              '↻',
            ),
          ),
        ),
        error ? h('div', { className: 'gsv-error', role: 'alert', style: { margin: '12px 18px 0' } }, error) : null,
        boot.loading
          ? h('div', { className: 'gsv-body' }, h('div', { className: 'gsv-empty' }, t('common.loading')))
          : boot.rootOk === false
            ? h(
                'div',
                { className: 'gsv-body' },
                h(
                  'div',
                  { className: 'gsv-card' },
                  h('div', { className: 'gsv-card-title' }, t('status.noRoot')),
                  h('div', { className: 'gsv-hint', style: { marginBottom: '10px' } }, t('status.noRootHint')),
                  h(
                    'div',
                    { className: 'gsv-row' },
                    h(
                      'div',
                      { className: 'gsv-grow' },
                      h(TextInput, {
                        value: rootDraft,
                        placeholder: 'D:\\GPT-SoVITS\\GPT-SoVITS-v5',
                        'aria-label': t('status.rootField'),
                        onChange: setRootDraft,
                      }),
                    ),
                    h(Btn, { kind: 'primary', onClick: saveRoot, disabled: busy !== '' }, t('status.saveRoot')),
                  ),
                  boot.rootReason ? h('div', { className: 'gsv-hint', style: { marginTop: '8px' } }, boot.rootReason) : null,
                ),
              )
            : h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 } },
                h(
                  'div',
                  { className: 'gsv-tabs', role: 'tablist' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'gsv-tab',
                      role: 'tab',
                      'data-active': tab === 'output' ? 'true' : 'false',
                      'aria-selected': tab === 'output',
                      onClick: function () {
                        setTab('output')
                      },
                    },
                    t('tab.output'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'gsv-tab',
                      role: 'tab',
                      'data-active': tab === 'train' ? 'true' : 'false',
                      'aria-selected': tab === 'train',
                      onClick: function () {
                        setTab('train')
                      },
                    },
                    t('tab.train'),
                  ),
                ),
                h(
                  'div',
                  { className: 'gsv-body' },
                  // Both tabs stay mounted: a half-written script, a generated clip or
                  // a running training log must survive a peep at the other tab.
                  h(
                    'div',
                    { hidden: tab !== 'output', style: tab === 'output' ? undefined : { display: 'none' } },
                    h(OutputTab, {
                      t: t,
                      boot: boot,
                      models: models,
                      voices: voices,
                      history: history,
                      onVoices: setVoices,
                      onRefreshState: refreshState,
                    }),
                  ),
                  h(
                    'div',
                    { hidden: tab !== 'train', style: tab === 'train' ? undefined : { display: 'none' } },
                    h(TrainTab, {
                      t: t,
                      boot: boot,
                      jobs: jobs,
                      onOpenOutput: function () {
                        setTab('output')
                      },
                    }),
                  ),
                ),
              ),
      )
    }

    function Boundary(props) {
      var [failure, setFailure] = useState(null)
      if (failure) {
        return h(
          'div',
          { className: 'gsv-root' },
          h('style', null, CSS),
          h(
            'div',
            { className: 'gsv-body' },
            h('div', { className: 'gsv-error', role: 'alert' }, props.t('error.title') + '：' + (failure.message || String(failure))),
          ),
        )
      }
      return h(ErrorCatch, { onError: setFailure }, props.children)
    }

    // Minimal error boundary: React only ships `Component` on the module table.
    var ErrorCatch = (function () {
      if (typeof React.Component !== 'function') {
        return function Passthrough(props) {
          return props.children
        }
      }
      class Catch extends React.Component {
        constructor(props) {
          super(props)
          this.state = { failed: null }
        }

        static getDerivedStateFromError(error) {
          return { failed: error }
        }

        componentDidCatch(error) {
          if (this.props.onError) this.props.onError(error)
        }

        render() {
          return this.state.failed ? null : this.props.children
        }
      }
      return Catch
    })()

    /* ── plugin ───────────────────────────────────────────────────────── */

    function apply(ctx) {
      var t = makeT(typeof ctx.get === 'function' ? ctx.get('locale') : undefined)

      var mount = function (name, registration, component) {
        ctx.effect(
          function () {
            var dispose = ctx.slots.inject(name, function () {
              return ctx.slots.register(registration, component)
            })
            return function () {
              if (typeof dispose === 'function') dispose()
            }
          },
          'gpt-sovits-' + name,
        )
      }

      mount(
        'sidebar.panellist',
        {
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: ORDER,
          label: function () {
            return t('nav.label')
          },
        },
        function SideIcon(props) {
          return h(WaveIcon, { size: (props && props.size) || 22, active: !!(props && props.active) })
        },
      )

      mount('main', { name: 'main', key: PANEL_ID }, function () {
        return h(Boundary, { t: t }, h(Panel, { t: t }))
      })

      // Plays the replies the Host synthesised, even while the panel is closed.
      mount('conversation.composer.dock', { name: 'conversation.composer.dock', id: 'gpt-sovits-speaker', order: 60 }, function () {
        return h(Speaker, null)
      })
    }

    return { name: 'dsh-gpt-sovits-connect', inject: ['slots', 'locale'], apply: apply }
  },
})
