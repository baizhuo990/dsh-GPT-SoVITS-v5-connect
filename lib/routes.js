/**
 * Every HTTP route the panel talks to, mounted under `/sovits`.
 *
 * The browser never touches GPT-SoVITS directly: the panel calls these routes,
 * the Host proxies to `api_v2.py` on this machine and owns the state folder.  Each
 * handler answers with the same envelope as `http.js` (`ok: true` / `error`).
 */

import { randomUUID } from 'node:crypto'
import { promises as fs, openSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { SPLIT_METHODS, TEXT_LANGS } from './api.js'
import { transcribeFile } from './asr.js'
import { audioType, fail, ok, pathOf, queryOf, readJson, route, sendFile } from './http.js'
import { findModel, listModels, readSelection, writeSelection } from './models.js'
import { VERSIONS, audioDuration, checkRoot, listAudioFiles, pythonOf, runtimeEnv } from './paths.js'
import { buildTraining, describePlan, parseLabels, formatLabels, preflight, resolveOptions, sanitizeName } from './train.js'

const PREFIX = '/sovits'
const AUDIO_NAME = /^[A-Za-z0-9._-]+\.(?:wav|mp3|ogg|flac|m4a|aac)$/

/** Mount point descriptor plus the actual Node request handler. */
export function createRoutes(runtime) {
  const handler = route(async (req, res) => {
    const pathname = pathOf(req)
    const rest = pathname.slice(PREFIX.length).replace(/^\/+/, '')
    const parts = rest.split('/').filter((part) => part !== '')
    const method = (req.method ?? 'GET').toUpperCase()
    const [head, ...tail] = parts

    if (head === 'audio' && tail.length > 0) {
      return sendAudio(runtime, req, res, tail.join('/'))
    }

    if (head === 'state' && method === 'GET') return ok(res, await stateOf(runtime))

    if (head === 'models') {
      if (tail.length === 0 && method === 'GET') return ok(res, await modelsOf(runtime))
      if (tail[0] === 'select' && method === 'POST') return selectModel(runtime, req, res)
    }

    if (head === 'voices') {
      if (tail.length === 0 && method === 'GET') return ok(res, { items: await runtime.listVoices() })
      if (tail.length === 0 && method === 'POST') return saveVoice(runtime, req, res)
      if (tail[0] === 'remove' && method === 'POST') return removeVoice(runtime, req, res)
      if (tail[0] === 'transcribe' && method === 'POST') return transcribe(runtime, req, res)
    }

    if (head === 'browse' && method === 'GET') return ok(res, await browse(queryOf(req).get('path') ?? ''))

    if (head === 'tts' && method === 'POST') return synthesize(runtime, req, res)

    if (head === 'ai') {
      if (tail[0] === 'speakable' && method === 'POST') return aiSpeakable(runtime, req, res)
      if (tail[0] === 'plan' && method === 'POST') return aiPlan(runtime, req, res)
      if (tail[0] === 'repair' && method === 'POST') return aiRepair(runtime, req, res)
    }

    if (head === 'train') {
      if (tail[0] === 'preflight' && method === 'POST') return trainPreflight(runtime, req, res)
      if (tail.length === 0 && method === 'POST') return trainStart(runtime, req, res)
    }

    if (head === 'jobs') {
      if (tail.length === 0 && method === 'GET') return ok(res, { items: runtime.jobs.list() })
      const [id, action] = tail
      if (id && !action && method === 'GET') {
        const job = runtime.jobs.get(id)
        if (!job) return fail(res, 404, 'NOT_FOUND', '任务不存在')
        return ok(res, { job })
      }
      if (id && action === 'log' && method === 'GET') return jobLog(runtime, req, res, id)
      if (id && action === 'cancel' && method === 'POST') return jobCancel(runtime, req, res, id)
    }

    if (head === 'history' && method === 'GET') return ok(res, { items: await runtime.listHistory() })

    if (head === 'api' && tail[0] === 'start' && method === 'POST') {
      const result = await runtime.api.ensureUp()
      return ok(res, { started: result.started })
    }
    if (head === 'api' && tail[0] === 'stop' && method === 'POST') {
      const stopped = await runtime.api.stop()
      return ok(res, { stopped })
    }

    if (head === 'webui' && method === 'POST') return openWebui(runtime, req, res)

    if (head === 'spoken' && method === 'GET') {
      const since = queryOf(req).get('since') ?? '0'
      return ok(res, {
        enabled: runtime.speaker.enabled,
        pending: runtime.speaker.pending,
        lastError: runtime.speaker.lastError,
        ...runtime.speaker.since(since),
      })
    }

    if (head === 'speak' && tail[0] === 'test' && method === 'POST') {
      const body = await readJson(req)
      return ok(res, { audio: await runtime.speaker.test(body.text) })
    }

    if (head === 'settings') {
      if (method === 'GET') return ok(res, { settings: runtime.settings })
      if (method === 'POST') {
        const body = await readJson(req)
        const patch = sanitizeSettings(body)
        const settings = await runtime.patchSettings(patch)
        if (patch.speakEnabled === false) runtime.speaker.clear()
        return ok(res, { settings })
      }
    }

    return fail(res, 404, 'NOT_FOUND', `没有这个接口：${pathname}`)
  })

  return { path: PREFIX, handler }
}

/* ── state ─────────────────────────────────────────────────────────────── */

async function stateOf(runtime) {
  const settings = runtime.settings
  const checked = checkRoot(settings.sovitsRoot)
  const apiUp = checked.ok ? await runtime.api.probe() : false
  const models = checked.ok ? await listModels(checked.dir) : []
  const selection = checked.ok ? await readSelection(checked.dir) : null
  return {
    root: settings.sovitsRoot,
    rootOk: checked.ok,
    rootReason: checked.ok ? '' : checked.reason,
    pluginVersion: runtime.pluginVersion,
    stateDir: runtime.stateDir,
    api: { up: apiUp, host: settings.apiHost, port: settings.apiPort },
    webui: { port: settings.webuiPort },
    settings,
    versions: VERSIONS,
    languages: TEXT_LANGS,
    splitMethods: SPLIT_METHODS,
    modelCount: models.length,
    selection,
    jobs: runtime.jobs.list(),
  }
}

/* ── models ────────────────────────────────────────────────────────────── */

async function modelsOf(runtime) {
  const root = runtime.ensureRoot()
  const [models, selection] = await Promise.all([listModels(root), readSelection(root)])
  return { models, selection, versions: VERSIONS }
}

async function selectModel(runtime, req, res) {
  const root = runtime.ensureRoot()
  const body = await readJson(req)
  const model = await findModel(root, String(body.modelId ?? ''))
  if (!model) return fail(res, 404, 'NO_MODEL', '找不到这个模型')
  if (!model.gpt || !model.sovits) {
    return fail(res, 400, 'INCOMPLETE_MODEL', '这个模型缺少 GPT 或 SoVITS 权重文件')
  }
  await writeSelection(root, model)
  await runtime.patchSettings({ lastModelId: model.id })
  let loaded = false
  if (await runtime.api.probe()) {
    await runtime.api.setWeights(model)
    loaded = true
  }
  return ok(res, { model, loaded })
}

/* ── voices ────────────────────────────────────────────────────────────── */

async function saveVoice(runtime, req, res) {
  const body = await readJson(req)
  const refAudio = typeof body.refAudio === 'string' ? body.refAudio.trim() : ''
  if (refAudio === '') return fail(res, 400, 'NO_REFERENCE', '请选择参考音频文件')
  const stat = await fs.stat(refAudio).catch(() => null)
  if (!stat?.isFile()) return fail(res, 400, 'NO_REFERENCE', '参考音频文件不存在')
  const voice = {
    id: typeof body.id === 'string' && body.id !== '' ? body.id : randomUUID(),
    name: String(body.name ?? '').trim() || path.basename(refAudio, path.extname(refAudio)),
    refAudio,
    promptText: String(body.promptText ?? '').trim(),
    promptLang: String(body.promptLang ?? 'zh'),
    duration: await audioDuration(refAudio),
    updatedAt: new Date().toISOString(),
  }
  const items = await runtime.saveVoice(voice)
  return ok(res, { voice, items })
}

async function removeVoice(runtime, req, res) {
  const body = await readJson(req)
  const items = await runtime.removeVoice(String(body.id ?? ''))
  return ok(res, { items })
}

async function transcribe(runtime, req, res) {
  const root = runtime.ensureRoot()
  const body = await readJson(req)
  const file = typeof body.path === 'string' ? body.path.trim() : ''
  if (file === '') return fail(res, 400, 'NO_REFERENCE', '请先选择音频文件')
  const stat = await fs.stat(file).catch(() => null)
  if (!stat?.isFile()) return fail(res, 400, 'NO_REFERENCE', '音频文件不存在')
  const language = String(body.language ?? runtime.settings.promptLang ?? 'zh')
  const text = await transcribeFile(runtime, root, file, language)
  return ok(res, { text, language })
}

/* ── folder browser ────────────────────────────────────────────────────── */

async function browse(target) {
  const raw = String(target ?? '').trim()
  if (raw === '') {
    const drives = []
    for (let code = 65; code <= 90; code += 1) {
      const letter = `${String.fromCharCode(code)}:`
      const stat = await fs.stat(`${letter}\\`).catch(() => null)
      if (stat?.isDirectory()) drives.push({ name: letter, path: `${letter}\\`, dir: true })
    }
    return { path: '', parent: '', entries: drives }
  }
  const folder = path.resolve(raw)
  const stat = await fs.stat(folder).catch(() => null)
  if (!stat?.isDirectory()) throw Object.assign(new Error('文件夹不存在'), { code: 'NO_FOLDER' })
  const entries = []
  let names = []
  try {
    names = await fs.readdir(folder)
  } catch (error) {
    throw Object.assign(new Error(`无法打开文件夹：${error.code ?? error.message}`), { code: 'NO_ACCESS' })
  }
  for (const name of names.slice(0, 2000)) {
    if (name.startsWith('.')) continue
    const full = path.join(folder, name)
    const info = await fs.stat(full).catch(() => null)
    if (!info) continue
    if (info.isDirectory()) entries.push({ name, path: full, dir: true })
    else if (/\.(wav|mp3|flac|m4a|ogg|aac)$/i.test(name)) {
      entries.push({ name, path: full, dir: false, size: info.size })
    }
    if (entries.length >= 500) break
  }
  entries.sort((left, right) => (left.dir === right.dir ? left.name.localeCompare(right.name) : left.dir ? -1 : 1))
  const parent = path.dirname(folder)
  return { path: folder, parent: parent === folder ? '' : parent, entries }
}

/* ── synthesis ─────────────────────────────────────────────────────────── */

async function synthesize(runtime, req, res) {
  const root = runtime.ensureRoot()
  const body = await readJson(req)
  const text = String(body.text ?? '').trim()
  if (text === '') return fail(res, 400, 'NO_TEXT', '请先输入要合成的文字')

  const voice = await resolveVoice(runtime, body)
  const model = body.modelId ? await findModel(root, String(body.modelId)) : null
  if (body.modelId && !model) return fail(res, 404, 'NO_MODEL', '找不到这个模型')

  await runtime.api.ensureUp()
  if (model) {
    await writeSelection(root, model)
    await runtime.api.setWeights(model)
  }

  const infer = { ...runtime.settings.infer, ...(body.infer ?? {}) }
  const language = String(body.lang ?? runtime.settings.textLang ?? 'zh')
  const bytes = await runtime.api.synthesize({
    text,
    text_lang: language,
    ref_audio_path: voice.refAudio,
    prompt_text: voice.promptText,
    prompt_lang: voice.promptLang || 'zh',
    top_k: Number(infer.topK) || 15,
    top_p: Number(infer.topP) || 1,
    temperature: Number(infer.temperature) || 1,
    text_split_method: String(infer.textSplitMethod ?? 'cut5'),
    batch_size: 1,
    speed_factor: Number(infer.speedFactor) || 1,
    repetition_penalty: Number(infer.repetitionPenalty) || 1.35,
    sample_steps: Number(infer.sampleSteps) || 32,
    parallel_infer: true,
    seed: Number.isInteger(body.seed) ? body.seed : -1,
  })

  const name = `tts-${timestamp()}-${randomUUID().slice(0, 6)}.wav`
  const target = path.join(runtime.audioDir, name)
  await fs.writeFile(target, bytes)

  const entry = {
    id: randomUUID(),
    file: name,
    url: `sovits/audio/${name}`,
    text,
    lang: language,
    modelId: model?.id ?? runtime.settings.lastModelId ?? '',
    modelName: model?.name ?? '',
    voiceName: voice.name,
    bytes: bytes.length,
    duration: await audioDuration(target),
    createdAt: new Date().toISOString(),
  }
  await runtime.addHistory(entry)
  if (model) await runtime.patchSettings({ lastModelId: model.id })
  return ok(res, { audio: entry })
}

async function resolveVoice(runtime, body) {
  const voiceId = typeof body.voiceId === 'string' ? body.voiceId : ''
  const inline = body.voice && typeof body.voice === 'object' ? body.voice : null
  let voice = null
  if (inline?.refAudio) {
    voice = {
      name: String(inline.name ?? '参考音频'),
      refAudio: String(inline.refAudio),
      promptText: String(inline.promptText ?? '').trim(),
      promptLang: String(inline.promptLang ?? 'zh'),
    }
  } else if (voiceId !== '') {
    voice = (await runtime.listVoices()).find((item) => item.id === voiceId) ?? null
  }
  if (!voice) throw Object.assign(new Error('请先选择参考音频（声音）'), { code: 'NO_VOICE' })
  const stat = await fs.stat(voice.refAudio).catch(() => null)
  if (!stat?.isFile()) throw Object.assign(new Error('参考音频文件不存在'), { code: 'NO_REFERENCE' })
  if (!voice.promptText) {
    const root = runtime.ensureRoot()
    voice.promptText = await transcribeFile(runtime, root, voice.refAudio, voice.promptLang || 'zh')
  }
  return voice
}

async function sendAudio(runtime, req, res, name) {
  if (!AUDIO_NAME.test(name)) return fail(res, 400, 'BAD_NAME', '文件名不合法')
  const file = path.join(runtime.audioDir, name)
  if (path.dirname(file) !== runtime.audioDir) return fail(res, 400, 'BAD_NAME', '文件名不合法')
  await sendFile(req, res, file, audioType(file))
}

/* ── AI helpers ────────────────────────────────────────────────────────── */

async function aiSpeakable(runtime, req, res) {
  const body = await readJson(req)
  const text = await runtime.ai.speakable(body.text ?? '', {
    language: String(body.language ?? runtime.settings.textLang ?? 'zh'),
    style: String(body.style ?? ''),
  })
  return ok(res, { text })
}

async function aiPlan(runtime, req, res) {
  const root = runtime.ensureRoot()
  const body = await readJson(req)
  const folder = String(body.folder ?? '').trim()
  const probe = await preflight(root, folder)
  if (!probe.ok) return fail(res, 400, 'NO_AUDIO', probe.message)
  const plan = await runtime.ai.planTraining({
    folder,
    files: probe.files,
    bytes: probe.bytes,
    versions: VERSIONS,
    hint: String(body.hint ?? '').trim(),
  })
  const options = resolveOptions({ ...plan, folder, version: plan.version })
  return ok(res, { plan, options, files: probe.files, bytes: probe.bytes, describe: describePlan(options, root) })
}

async function aiRepair(runtime, req, res) {
  const root = runtime.ensureRoot()
  const body = await readJson(req)
  const expName = sanitizeName(String(body.expName ?? ''))
  const file = path.join(root, '文本标注', `${expName}.list`)
  const text = await fs.readFile(file, 'utf8').catch(() => null)
  if (text === null) return fail(res, 404, 'NO_LABELS', '还没有标注文件，先跑一次训练前的数据准备')
  const rows = parseLabels(text)
  if (rows.length === 0) return fail(res, 400, 'EMPTY_LABELS', '标注文件是空的')
  const fixed = await runtime.ai.repairTranscript(rows, { language: String(body.language ?? 'zh') })
  await fs.writeFile(file, formatLabels(fixed), 'utf8')
  return ok(res, { count: fixed.length, file })
}

/* ── training ──────────────────────────────────────────────────────────── */

async function trainPreflight(runtime, req, res) {
  const root = runtime.ensureRoot()
  const body = await readJson(req)
  const folder = String(body.folder ?? '').trim()
  const probe = await preflight(root, folder)
  const options = resolveOptions({ ...(body.options ?? {}), folder })
  return ok(res, {
    ...probe,
    options,
    describe: describePlan(options, root),
    files: probe.files,
  })
}

async function trainStart(runtime, req, res) {
  const root = runtime.ensureRoot()
  const body = await readJson(req)
  const options = resolveOptions(body.options ?? body)
  if (typeof options.folder !== 'string' || options.folder.trim() === '') {
    return fail(res, 400, 'NO_FOLDER', '请填写放音频的文件夹')
  }
  const probe = await preflight(root, options.folder)
  if (!probe.ok) return fail(res, 400, 'NO_AUDIO', probe.message)

  const training = buildTraining(options, { root })
  const job = await runtime.jobs.create({
    kind: 'train',
    title: `训练 ${options.expName}`,
    steps: training.steps,
    run: training.run,
  })
  return ok(res, { job, options, describe: describePlan(options, root) })
}

async function jobLog(runtime, req, res, id) {
  const job = runtime.jobs.get(id)
  if (!job) return fail(res, 404, 'NOT_FOUND', '任务不存在')
  const query = queryOf(req)
  const offset = Number(query.get('offset') ?? 0) || 0
  const chunk = await runtime.jobs.readLog(job, offset)
  return ok(res, { ...chunk, status: job.status, steps: job.steps })
}

async function jobCancel(runtime, req, res, id) {
  await runtime.jobs.cancel(id)
  return ok(res, { job: runtime.jobs.get(id) })
}

/* ── official WebUI ────────────────────────────────────────────────────── */

/**
 * The panel keeps a link to the stock GPT-SoVITS WebUI.  When it is not already
 * listening, start it exactly like `go-webui.bat` does and hand back the URL.
 */
async function openWebui(runtime, req, res) {
  const root = runtime.ensureRoot()
  const port = Number(runtime.settings.webuiPort) || 9874
  const url = `http://127.0.0.1:${port}/`
  await readJson(req)
  if (await portOpen('127.0.0.1', port)) return ok(res, { url, started: false })

  const logFile = path.join(runtime.stateDir, 'webui.log')
  const fd = openSync(logFile, 'a')
  const child = spawn(pythonOf(root), ['-I', 'webui.py', 'zh_CN'], {
    cwd: root,
    env: runtimeEnv(root),
    detached: true,
    windowsHide: true,
    stdio: ['ignore', fd, fd],
  })
  child.unref()

  const deadline = Date.now() + 120000
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    if (await portOpen('127.0.0.1', port)) return ok(res, { url, started: true, pid: child.pid })
    if (child.exitCode !== null) {
      return fail(res, 500, 'WEBUI_FAILED', '原 WebUI 启动失败，请看一下 GPT-SoVITS 目录里的日志')
    }
  }
  return ok(res, { url, started: true, pending: true })
}

function portOpen(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    const done = (value) => {
      socket.removeAllListeners()
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(700, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/* ── misc ──────────────────────────────────────────────────────────────── */

function sanitizeSettings(body) {
  const allowed = [
    'sovitsRoot',
    'apiHost',
    'apiPort',
    'webuiPort',
    'autoStartApi',
    'textLang',
    'promptLang',
    'lastModelId',
    'lastVoiceId',
    'speakModelId',
    'speakVoiceId',
  ]
  const patch = {}
  for (const key of allowed) {
    if (body[key] === undefined) continue
    if (key === 'apiPort' || key === 'webuiPort') {
      const port = Number(body[key])
      if (Number.isInteger(port) && port > 0 && port < 65536) patch[key] = port
    } else if (key === 'autoStartApi') {
      patch[key] = Boolean(body[key])
    } else if (typeof body[key] === 'string') {
      patch[key] = body[key]
    }
  }
  if (body.speakEnabled !== undefined) patch.speakEnabled = Boolean(body.speakEnabled)
  if (body.speakSpeed !== undefined) {
    const speed = Number(body.speakSpeed)
    if (Number.isFinite(speed)) patch.speakSpeed = Math.max(0.5, Math.min(2, speed))
  }
  if (body.speakMaxChars !== undefined) {
    const chars = Number(body.speakMaxChars)
    if (Number.isFinite(chars)) patch.speakMaxChars = Math.max(40, Math.min(2000, Math.round(chars)))
  }
  if (body.infer && typeof body.infer === 'object') {
    patch.infer = { ...body.infer }
  }
  return patch
}

function timestamp() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

function tail(text, limit = 300) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > limit ? value.slice(-limit) : value
}

/** Reference audio files the panel can offer as source material. */
export async function candidateAudio(runtime) {
  const root = runtime.root
  if (!root) return []
  const folders = [
    path.join(root, 'output', 'slicer_opt'),
    path.join(root, 'output', 'asr_opt'),
    path.join(root, 'output', 'denoise_opt'),
  ]
  const files = []
  for (const folder of folders) {
    files.push(...(await listAudioFiles(folder, 2)))
    if (files.length > 200) break
  }
  return files.slice(0, 200)
}
