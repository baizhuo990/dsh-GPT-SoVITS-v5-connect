/**
 * Tiny JSON store for the plugin's own state (settings, voice library, history).
 *
 * Writes go through a temporary file and a rename so a crash never leaves a
 * half written library behind.  Reads are cached in memory and invalidated by
 * the file's modification time, which keeps the HTTP routes cheap.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'

export class JsonStore {
  #file
  #fallback
  #cache = null
  #cacheKey = ''

  constructor(file, fallback) {
    this.#file = file
    this.#fallback = fallback
  }

  get file() {
    return this.#file
  }

  async read() {
    let stat = null
    try {
      stat = await fs.stat(this.#file)
    } catch {
      return clone(this.#fallback)
    }
    const key = `${stat.mtimeMs}:${stat.size}`
    if (this.#cache !== null && this.#cacheKey === key) return clone(this.#cache)
    try {
      const text = await fs.readFile(this.#file, 'utf8')
      const parsed = JSON.parse(text)
      this.#cache = parsed
      this.#cacheKey = key
      return clone(parsed)
    } catch {
      return clone(this.#fallback)
    }
  }

  async write(value) {
    await fs.mkdir(path.dirname(this.#file), { recursive: true })
    const temp = `${this.#file}.${process.pid}.tmp`
    await fs.writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    await fs.rename(temp, this.#file)
    this.#cache = clone(value)
    try {
      const stat = await fs.stat(this.#file)
      this.#cacheKey = `${stat.mtimeMs}:${stat.size}`
    } catch {
      this.#cacheKey = ''
    }
    return value
  }

  async update(mutator) {
    const current = await this.read()
    const next = (await mutator(current)) ?? current
    return this.write(next)
  }
}

/** Structured clone that also works for the plain JSON values stored here. */
export function clone(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

export const DEFAULT_SETTINGS = {
  /** Absolute GPT-SoVITS root, e.g. `F:/AI声音/GPT-SoVITS-v5声音/...`. */
  sovitsRoot: '',
  apiHost: '127.0.0.1',
  apiPort: 9880,
  webuiPort: 9874,
  /** Start `api_v2.py` automatically before synthesising. */
  autoStartApi: true,
  /** Last chosen output preset, kept so the panel reopens where the user left. */
  lastModelId: '',
  lastVoiceId: '',
  textLang: 'zh',
  promptLang: 'zh',
  /** Read finished assistant replies out loud with the preset voice. */
  speakEnabled: false,
  speakModelId: '',
  speakVoiceId: '',
  speakSpeed: 1,
  speakMaxChars: 200,
  /** Free-form knobs forwarded to `/tts`. */
  infer: {
    topK: 15,
    topP: 1,
    temperature: 1,
    speedFactor: 1,
    repetitionPenalty: 1.35,
    sampleSteps: 32,
    textSplitMethod: 'cut5',
  },
}

/** Merge stored settings over the defaults, ignoring unknown keys. */
export function mergeSettings(stored, defaults = DEFAULT_SETTINGS) {
  const base = clone(defaults)
  if (!stored || typeof stored !== 'object') return base
  const out = { ...base }
  for (const key of Object.keys(base)) {
    const value = stored[key]
    if (value === undefined) continue
    if (key === 'infer') {
      if (value && typeof value === 'object') out.infer = { ...base.infer, ...value }
      continue
    }
    out[key] = value
  }
  return out
}
