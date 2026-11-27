/**
 * "Read the assistant's reply out loud" support.
 *
 * The Host watches the session event feed for finished assistant messages, turns
 * the visible text into speech with the preset model and reference voice, and
 * parks the wav in a small ring buffer.  The panel's unseen player polls
 * `GET /sovits/spoken` and plays whatever arrived since its last cursor, which
 * keeps the whole feature inside documented APIs (no chat internals involved).
 */

import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { audioDuration } from './paths.js'
import { findModel, writeSelection } from './models.js'

/** How many synthesised replies stay addressable for the player. */
const KEEP = 20
/** How many replies may wait for the voice engine at once. */
const MAX_QUEUE = 4

/**
 * Extract the readable text of an assistant message.
 *
 * Message shapes differ slightly between releases; the block list is the one
 * documented today, and the string fallbacks keep us working if it moves.
 */
export function messageText(message) {
  if (!message || typeof message !== 'object') return ''
  const blocks = Array.isArray(message.content)
    ? message.content
    : Array.isArray(message.contentBlocks)
      ? message.contentBlocks
      : Array.isArray(message.blocks)
        ? message.blocks
        : null
  if (!blocks) return typeof message.text === 'string' ? message.text : ''
  const parts = []
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    if (block.type === 'tool-call' || block.type === 'tool-addition' || block.type === 'tool-removal') return ''
  }
  return parts.join('\n')
}

/** Strip what reads badly aloud (code, tables, links, markup) and cap the length. */
export function speakable(text, maxChars = 200) {
  let out = String(text ?? '')
  out = out.replace(/```[\s\S]*?```/g, ' ')
  out = out.replace(/~~~[\s\S]*?~~~/g, ' ')
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  out = out.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  out = out.replace(/`([^`]*)`/g, '$1')
  out = out.replace(/^\s*\|.*\|\s*$/gm, ' ')
  out = out.replace(/^\s*[-*+]\s+/gm, '')
  out = out.replace(/^\s*#{1,6}\s+/gm, '')
  out = out.replace(/^\s*>\s?/gm, '')
  out = out.replace(/<[^>]+>/g, ' ')
  out = out.replace(/https?:\/\/\S+/g, ' ')
  out = out.replace(/[*_~]{1,3}/g, '')
  out = out.replace(/\s+/g, ' ').trim()
  const limit = Math.max(40, Math.min(2000, Number(maxChars) || 200))
  if (out.length <= limit) return out
  const cut = out.slice(0, limit)
  const stop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  const body = stop > limit * 0.5 ? cut.slice(0, stop + 1) : cut
  return `${body.trim()}…`
}

/** Resolve the preset model + voice, throwing the codes the routes report. */
async function resolvePreset(runtime, override = {}) {
  const settings = runtime.settings
  const root = runtime.ensureRoot()
  const modelId = String(override.modelId ?? settings.speakModelId ?? '')
  const voiceId = String(override.voiceId ?? settings.speakVoiceId ?? '')
  if (!modelId) throw Object.assign(new Error('还没有选择朗读用的声音模型'), { code: 'SPEAK_NO_MODEL' })
  if (!voiceId) throw Object.assign(new Error('还没有选择朗读用的参考声音'), { code: 'SPEAK_NO_VOICE' })
  const model = await findModel(root, modelId)
  if (!model) throw Object.assign(new Error('朗读用的模型不存在，可能已被移除'), { code: 'SPEAK_NO_MODEL' })
  const voices = await runtime.listVoices()
  const voice = voices.find((item) => item.id === voiceId)
  if (!voice) throw Object.assign(new Error('朗读用的参考声音不存在，可能已被移除'), { code: 'SPEAK_NO_VOICE' })
  return { model, voice }
}

/** Synthesise one string with the preset and drop the wav in the audio folder. */
async function render(runtime, text, override = {}) {
  const { model, voice } = await resolvePreset(runtime, override)
  const settings = runtime.settings
  const infer = settings.infer ?? {}
  const root = runtime.ensureRoot()
  await runtime.api.ensureUp()
  await writeSelection(root, model)
  await runtime.api.setWeights(model)
  const started = Date.now()
  const bytes = await runtime.api.synthesize({
    text,
    text_lang: String(override.lang ?? settings.textLang ?? 'zh'),
    ref_audio_path: voice.refAudio,
    prompt_text: voice.promptText,
    prompt_lang: voice.promptLang || 'zh',
    top_k: Number(infer.topK) || 15,
    top_p: Number(infer.topP) || 1,
    temperature: Number(infer.temperature) || 1,
    text_split_method: String(infer.textSplitMethod ?? 'cut5'),
    batch_size: 1,
    speed_factor: Number(override.speed ?? settings.speakSpeed ?? infer.speedFactor) || 1,
    repetition_penalty: Number(infer.repetitionPenalty) || 1.35,
    sample_steps: Number(infer.sampleSteps) || 32,
    parallel_infer: true,
    seed: -1,
  })
  const name = `speak-${new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)}-${randomUUID().slice(0, 6)}.wav`
  const target = path.join(runtime.audioDir, name)
  await fs.writeFile(target, bytes)
  return {
    id: randomUUID(),
    file: name,
    url: `sovits/audio/${name}`,
    text,
    modelId: model.id,
    modelName: model.name,
    voiceName: voice.name ?? '',
    bytes: bytes.length,
    duration: await audioDuration(target),
    elapsedMs: Date.now() - started,
    createdAt: new Date().toISOString(),
  }
}

/**
 * Background speaker: queue, dedupe and ring buffer.
 *
 * `observe(session, event)` is wired to the Host `session/event` feed; everything
 * else is synchronous bookkeeping so the event listener never blocks a commit.
 */
export function createSpeaker(runtime) {
  const items = []
  const queue = []
  const seen = new Set()
  const state = { seq: 0, busy: false, lastError: '', enabled: false }

  function push(entry) {
    state.seq += 1
    const item = { ...entry, seq: state.seq }
    items.unshift(item)
    if (items.length > KEEP) items.length = KEEP
    return item
  }

  async function pump() {
    if (state.busy || queue.length === 0) return
    state.busy = true
    let job = null
    try {
      job = queue.shift()
      const entry = await render(runtime, job.text)
      push({ ...entry, messageId: job.messageId })
      state.lastError = ''
    } catch (error) {
      state.lastError = error?.message ?? String(error)
      // The voice engine may have died since the last reply; give it one more try
      // instead of silently skipping what the user asked to hear.
      if (job && job.retry !== true && (error?.code === 'API_UNREACHABLE' || error?.code === 'API_PORT_BUSY')) {
        queue.unshift({ ...job, retry: true })
      }
    } finally {
      state.busy = false
      if (queue.length > 0) void pump()
    }
  }

  return {
    get enabled() {
      return Boolean(runtime.settings.speakEnabled)
    },
    get lastError() {
      return state.lastError
    },
    get pending() {
      return queue.length + (state.busy ? 1 : 0)
    },

    /** Called from the Host `session/event` listener. */
    observe(session, event) {
      if (!runtime.settings.speakEnabled) return
      if (!event || event.type !== 'assistant/message') return
      const header = session?.header
      if (header?.origin === 'subagent' || Number(header?.delegationDepth) > 0) return
      const key = `${session?.id ?? ''}:${event.seq ?? ''}`
      if (seen.has(key)) return
      seen.add(key)
      if (seen.size > 400) seen.clear()
      const raw = messageText(event.data?.message)
      if (raw === '') return
      const text = speakable(raw, runtime.settings.speakMaxChars)
      if (text.length < 2) return
      if (queue.length >= MAX_QUEUE) queue.shift()
      queue.push({ text, messageId: String(event.data?.message?.id ?? '') })
      void pump()
    },

    /** Items newer than the panel's cursor, oldest first. */
    since(cursor) {
      const floor = Number.isFinite(Number(cursor)) ? Number(cursor) : 0
      const out = items.filter((item) => item.seq > floor).slice().reverse()
      return { items: out, cursor: state.seq }
    },

    /** Synthesise on demand (the panel's 试听 button). */
    async test(text) {
      const body = String(text ?? '').trim() || '这是一句试听，用来确认朗读功能已经就绪。'
      return render(runtime, speakable(body, 120))
    },

    /** Forget everything queued or buffered (used when the toggle goes off). */
    clear() {
      queue.length = 0
      items.length = 0
      state.seq = 0
    },
  }
}
