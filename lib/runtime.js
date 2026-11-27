/**
 * The shared runtime every route talks to.
 *
 * It owns the resolved GPT-SoVITS root, the plugin's own state folder, the model
 * catalog cache and the long-lived service clients (`api`, `jobs`, `ai`).  Routes
 * never reach for `ctx` directly; they ask this object, which keeps the guards
 * (missing root, missing API, missing model) in exactly one place.
 */

import path from 'node:path'
import { promises as fsp } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ApiClient } from './api.js'
import { createAi } from './ai.js'
import { JobManager } from './jobs.js'
import { DEFAULT_SETTINGS, JsonStore, clone, mergeSettings } from './settings.js'
import { createSpeaker } from './speak.js'
import { checkRoot, ensureStateDirs, resolveDshHome } from './paths.js'

/** Read the package version so the panel can show which build the host is running. */
async function readPluginVersion() {
  try {
    const file = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'package.json')
    const pkg = JSON.parse(await fsp.readFile(file, 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

/** Build the runtime. Called once from the Host plugin `apply`. */
export async function createRuntime(ctx, config) {
  const dshHome = resolveDshHome(config)
  const stateDir = path.join(dshHome, 'gpt-sovits')
  const dirs = await ensureStateDirs(stateDir)

  const defaults = {
    ...clone(DEFAULT_SETTINGS),
    sovitsRoot: typeof config?.sovitsRoot === 'string' ? config.sovitsRoot : '',
    apiHost: typeof config?.apiHost === 'string' ? config.apiHost : DEFAULT_SETTINGS.apiHost,
    apiPort: Number(config?.apiPort) || DEFAULT_SETTINGS.apiPort,
    webuiPort: Number(config?.webuiPort) || DEFAULT_SETTINGS.webuiPort,
    autoStartApi: typeof config?.autoStartApi === 'boolean' ? config.autoStartApi : DEFAULT_SETTINGS.autoStartApi,
  }

  const settingsStore = new JsonStore(path.join(stateDir, 'settings.json'), defaults)
  const voicesStore = new JsonStore(path.join(stateDir, 'voices.json'), { items: [] })
  const historyStore = new JsonStore(path.join(stateDir, 'history.json'), { items: [] })

  let settings = mergeSettings(await settingsStore.read(), defaults)

  const runtime = {
    ctx,
    config: config ?? {},
    pluginDir: path.dirname(path.dirname(fileURLToPath(import.meta.url))),
    pluginVersion: await readPluginVersion(),
    dirs,
    stateDir,
    audioDir: dirs.audio,
    jobDir: dirs.jobs,
    voicesDir: dirs.voices,

    get settings() {
      return settings
    },

    get root() {
      return settings.sovitsRoot
    },

    /** Persist a settings patch and return the merged result. */
    async patchSettings(patch) {
      settings = mergeSettings({ ...settings, ...patch }, defaults)
      await settingsStore.write(settings)
      return settings
    },

    /** Throw a friendly error when the configured root is unusable. */
    ensureRoot() {
      const checked = checkRoot(settings.sovitsRoot)
      if (!checked.ok) {
        throw Object.assign(new Error(checked.reason), { code: 'NO_ROOT' })
      }
      return checked.dir
    },

    /** Voices (reference audio + transcript pairs) available to the panel. */
    async listVoices() {
      const data = await voicesStore.read()
      return Array.isArray(data.items) ? data.items : []
    },

    async saveVoice(voice) {
      const items = await this.listVoices()
      const next = items.filter((item) => item.id !== voice.id)
      next.unshift(voice)
      await voicesStore.write({ items: next.slice(0, 200) })
      return next
    },

    async removeVoice(id) {
      const items = await this.listVoices()
      const next = items.filter((item) => item.id !== id)
      await voicesStore.write({ items: next })
      return next
    },

    /** Recent generations, newest first. */
    async listHistory() {
      const data = await historyStore.read()
      return Array.isArray(data.items) ? data.items : []
    },

    async addHistory(entry) {
      const items = await this.listHistory()
      const next = [entry, ...items].slice(0, 100)
      await historyStore.write({ items: next })
      return next
    },
  }

  runtime.api = new ApiClient(runtime)
  runtime.jobs = new JobManager(runtime)
  runtime.ai = createAi(ctx)
  runtime.speaker = createSpeaker(runtime)
  await runtime.jobs.restore()

  return runtime
}
