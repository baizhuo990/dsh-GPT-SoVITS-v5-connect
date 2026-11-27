/**
 * Host half of dsh-gpt-sovits-connect.
 *
 * Bridges DeepSeek Harness to a local GPT-SoVITS checkout: it serves the panel's
 * `/sovits/*` HTTP surface, keeps the plugin's own state folder, and exposes a few
 * model-facing tools so the agent can drive synthesis and training itself.
 *
 * @module dsh-gpt-sovits-connect
 */

import { transcribeFile } from './lib/asr.js'
import { createRoutes } from './lib/routes.js'
import { createRuntime } from './lib/runtime.js'

/** Cordis plugin name (matches the patch row id). */
export const name = 'gpt-sovits'

/** The HTTP carrier is the only hard dependency. */
export const inject = ['webServer']

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ sovitsRoot?: string, apiHost?: string, apiPort?: number, webuiPort?: number, autoStartApi?: boolean, dshHome?: string }} [rawConfig]
 */
export async function apply(ctx, rawConfig) {
  const config = rawConfig !== null && typeof rawConfig === 'object' ? rawConfig : {}
  const runtime = await createRuntime(ctx, config)
  const mount = createRoutes(runtime)

  ctx.effect(() => {
    const dispose = ctx.webServer.register({
      kind: 'prefix',
      path: mount.path,
      handler: mount.handler,
    })
    return () => {
      if (typeof dispose === 'function') dispose()
    }
  }, 'gpt-sovits-routes')

  // Read finished assistant replies out loud when the panel's toggle is on.
  ctx.effect(() => {
    if (typeof ctx.on !== 'function') return () => {}
    const dispose = ctx.on('session/event', (session, event) => {
      try {
        runtime.speaker.observe(session, event)
      } catch {
        // A listener failure must never break the committed append.
      }
    })
    return () => {
      if (typeof dispose === 'function') dispose()
    }
  }, 'gpt-sovits-speak')

  const tools = typeof ctx.get === 'function' ? ctx.get('tools') : undefined
  if (tools !== undefined && tools !== null && typeof tools.register === 'function') {
    for (const tool of buildTools(runtime)) {
      ctx.effect(() => {
        const dispose = tools.register(tool, {})
        return typeof dispose === 'function' ? dispose : () => {}
      }, `gpt-sovits-tool-${tool.name}`)
    }
  }

  const systemPrompt = typeof ctx.get === 'function' ? ctx.get('systemPrompt') : undefined
  if (systemPrompt !== undefined && systemPrompt !== null && typeof systemPrompt.section === 'function') {
    ctx.effect(() => {
      systemPrompt.section({
        name: 'tool:gpt-sovits',
        order: 118,
        text:
          '本地语音：sovits_speak 用本机 GPT-SoVITS 把文字合成为语音（可指定模型与参考音频，未指定参考音频时用面板里最近使用的声音）；' +
          'sovits_train 从一整个音频文件夹训练新音色（自动切片、离线识别、标注、语义与 SoVITS/GPT 两段训练）；' +
          'sovits_status 查看服务与模型状态，sovits_job 查看训练进度。这些操作在用户的「GPT-SoVITS 语音」侧栏面板里也能看到。' +
          '面板「输出」页签还有一个「AI 回复自动朗读」开关：开启后宿主会把助手每段纯文本回复用预设模型合成并朗读，用户问朗读相关问题时据此解释（开关与预设都存 DSH_HOME/gpt-sovits/settings.json）。',
      })
      return () => {}
    }, 'gpt-sovits-prompt')
  }
}

/** Tool definitions, kept in one place so the prompt text and names stay in sync. */
function buildTools(runtime) {
  return [
    {
      name: 'sovits_status',
      description:
        'Report the local GPT-SoVITS setup: root folder, whether the inference API is running, how many voice models exist, saved reference voices and recent jobs.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: {
        schema: { type: 'object', properties: { root: { type: 'string' }, apiUp: { type: 'boolean' } }, additionalProperties: true },
        render: (result) => [
          {
            type: 'text',
            text: `GPT-SoVITS: ${result?.root ?? '(未配置)'} · 推理服务${result?.apiUp ? '在线' : '离线'} · ${result?.modelCount ?? 0} 个模型`,
          },
        ],
      },
      async execute() {
        const root = runtime.root
        const checked = (await import('./lib/paths.js')).checkRoot(root)
        const models = checked.ok ? await (await import('./lib/models.js')).listModels(checked.dir) : []
        return {
          root,
          rootOk: checked.ok,
          rootReason: checked.ok ? '' : checked.reason,
          apiUp: checked.ok ? await runtime.api.probe() : false,
          apiBase: runtime.api.base,
          modelCount: models.length,
          models: models.slice(0, 20).map((model) => ({ id: model.id, name: model.name, version: model.version })),
          voices: (await runtime.listVoices()).map((voice) => ({ id: voice.id, name: voice.name, refAudio: voice.refAudio })),
          jobs: runtime.jobs.list().slice(0, 5),
        }
      },
    },
    {
      name: 'sovits_speak',
      description:
        'Synthesise speech on the local GPT-SoVITS server and save a wav. Give the text plus either a saved voice id/name, or a reference audio path with its transcript, or nothing to reuse the last voice used in the panel.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Text to speak.' },
          voice: { type: 'string', description: 'Saved voice name or id. Optional.' },
          refAudio: { type: 'string', description: 'Absolute path to a reference wav (overrides voice).' },
          promptText: { type: 'string', description: 'Transcript of refAudio; omitted means it is recognised automatically.' },
          model: { type: 'string', description: 'Model id or name, e.g. "真珠宝幢". Optional.' },
          lang: { type: 'string', enum: ['zh', 'ja', 'en', 'ko', 'yue', 'auto'], description: 'Language of the text.' },
          rewrite: { type: 'boolean', description: 'Let the model polish the text into spoken form first.' },
        },
        required: ['text'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { file: { type: 'string' } }, additionalProperties: true },
        render: (result) => [{ type: 'text', text: `已合成语音：${result?.file ?? ''}` }],
      },
      async execute(args) {
        const input = args !== null && typeof args === 'object' ? args : {}
        const root = runtime.ensureRoot()
        const { findModel, listModels } = await import('./lib/models.js')
        let text = String(input.text ?? '').trim()
        if (text === '') throw new Error('text 不能为空')
        if (input.rewrite) {
          text = await runtime.ai.speakable(text, { language: input.lang ?? runtime.settings.textLang ?? 'zh' })
        }

        let voice = null
        const voices = await runtime.listVoices()
        const wanted = String(input.voice ?? '').trim()
        if (wanted !== '') {
          voice = voices.find((item) => item.id === wanted || item.name === wanted) ?? null
          if (!voice) throw new Error(`没有名为 ${wanted} 的参考声音`)
        } else if (input.refAudio) {
          voice = {
            name: 'ref',
            refAudio: String(input.refAudio),
            promptText: String(input.promptText ?? ''),
            promptLang: 'zh',
          }
        } else {
          const lastId = runtime.settings.lastVoiceId
          voice = voices.find((item) => item.id === lastId) ?? voices[0] ?? null
        }
        if (!voice) throw new Error('还没有参考音频，请先在面板里添加，或传 refAudio')

        let model = null
        if (input.model) {
          const all = await listModels(root)
          const key = String(input.model)
          model = all.find((item) => item.id === key || item.name === key) ?? (await findModel(root, key))
        }
        await runtime.api.ensureUp()
        if (model) {
          const { writeSelection } = await import('./lib/models.js')
          await writeSelection(root, model)
          await runtime.api.setWeights(model)
        }

        const promptText =
          voice.promptText || (await transcribeFile(runtime, root, voice.refAudio, voice.promptLang ?? 'zh'))
        if (!promptText) throw new Error('参考音频没有对应文本，识别也失败了，请在面板里重新添加一遍')

        const bytes = await runtime.api.synthesize({
          text,
          text_lang: input.lang ?? runtime.settings.textLang ?? 'zh',
          ref_audio_path: voice.refAudio,
          prompt_text: promptText,
          prompt_lang: voice.promptLang ?? 'zh',
          top_k: 15,
          top_p: 1,
          temperature: 1,
          text_split_method: 'cut5',
          speed_factor: 1,
          repetition_penalty: 1.35,
          sample_steps: 32,
          parallel_infer: true,
        })
        const name = `ai-${Date.now()}.wav`
        const target = (await import('node:path')).join(runtime.audioDir, name)
        await (await import('node:fs')).promises.writeFile(target, bytes)
        await runtime.addHistory({
          id: name,
          file: name,
          url: `sovits/audio/${name}`,
          text,
          lang: input.lang ?? 'zh',
          modelId: model?.id ?? '',
          modelName: model?.name ?? '',
          voiceName: voice.name,
          bytes: bytes.length,
          createdAt: new Date().toISOString(),
        })
        return { file: target, url: `sovits/audio/${name}`, bytes: bytes.length, model: model?.name ?? '', voice: voice.name }
      },
    },
    {
      name: 'sovits_train',
      description:
        'Train a new GPT-SoVITS voice from a folder of audio: slices it, transcribes with the bundled offline ASR, builds labels and runs SoVITS + GPT training in the background. Returns a job id.',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Folder with source audio (wav/mp3/...). Required.' },
          expName: { type: 'string', description: 'Experiment / model name. Optional, derived from the folder.' },
          version: { type: 'string', enum: ['v2', 'v2Pro', 'v2ProPlus', 'v4'], description: 'Training version. Default v2.' },
          sovitsEpochs: { type: 'number', description: 'SoVITS epochs, default 8.' },
          gptEpochs: { type: 'number', description: 'GPT epochs, default 15.' },
          asrLanguage: { type: 'string', enum: ['zh', 'ja', 'en', 'ko', 'yue'], description: 'Language of the audio.' },
          autoTune: { type: 'boolean', description: 'Let the model pick epochs/batch sizes from the material first.' },
        },
        required: ['folder'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { jobId: { type: 'string' } }, additionalProperties: true },
        render: (result) => [{ type: 'text', text: `训练已开始：${result?.jobId ?? ''}` }],
      },
      async execute(args) {
        const input = args !== null && typeof args === 'object' ? args : {}
        const { buildTraining, preflight, resolveOptions, sanitizeName } = await import('./lib/train.js')
        const { VERSIONS } = await import('./lib/paths.js')
        const root = runtime.ensureRoot()
        const folder = String(input.folder ?? '').trim()
        const probe = await preflight(root, folder)
        if (!probe.ok) throw new Error(probe.message)

        let seed = { ...input, folder }
        if (input.autoTune) {
          const plan = await runtime.ai.planTraining({
            folder,
            files: probe.files,
            bytes: probe.bytes,
            versions: VERSIONS,
          })
          seed = { ...seed, ...plan, expName: input.expName || plan.expName }
        }
        const options = resolveOptions({
          ...seed,
          expName: sanitizeName(String(seed.expName ?? '')),
        })
        const training = buildTraining(options, { root })
        const job = await runtime.jobs.create({
          kind: 'train',
          title: `训练 ${options.expName}`,
          steps: training.steps,
          run: training.run,
        })
        return { jobId: job.id, expName: options.expName, version: options.version, steps: training.steps.length, files: probe.files }
      },
    },
    {
      name: 'sovits_job',
      description: 'Read training job state and the tail of its log. Omit jobId for the most recent job.',
      parameters: {
        type: 'object',
        properties: {
          jobId: { type: 'string', description: 'Job id from sovits_train.' },
          logChars: { type: 'number', description: 'How many trailing log characters to include, default 1500.' },
        },
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { status: { type: 'string' } }, additionalProperties: true },
        render: (result) => [
          { type: 'text', text: `训练任务${result?.status ?? '?'}：${result?.current ?? ''}` },
        ],
      },
      async execute(args) {
        const input = args !== null && typeof args === 'object' ? args : {}
        const list = runtime.jobs.list()
        const job = input.jobId ? runtime.jobs.get(String(input.jobId)) : list[0]
        if (!job) throw new Error('没有训练任务')
        const chunk = await runtime.jobs.readLog(job, 0, Number(input.logChars) || 1500)
        return {
          id: job.id,
          title: job.title,
          status: job.status,
          current: job.steps.find((step) => step.status === 'running')?.title ?? '',
          steps: job.steps.map((step) => ({ title: step.title, status: step.status })),
          log: chunk.text,
        }
      },
    },
  ]
}
