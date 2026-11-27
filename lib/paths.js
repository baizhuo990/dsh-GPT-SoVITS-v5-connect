/**
 * Filesystem layout of a GPT-SoVITS (v2 / v5 UI) installation.
 *
 * Everything here is read-only knowledge about the upstream project, plus the
 * small state directory this plugin owns.  State never lives inside the
 * GPT-SoVITS tree so uninstalling the plugin leaves the voice project alone.
 */

import { existsSync, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Directory names used by the upstream project. */
export const DIRS = {
  gptWeights: 'GPT_weights',
  sovitsWeights: 'SoVITS_weights',
  output: 'output',
  logs: 'logs',
  temp: 'TEMP',
  labels: '文本标注',
  configs: 'GPT_SoVITS/configs',
  prepare: 'GPT_SoVITS/prepare_datasets',
  pretrained: 'GPT_SoVITS/pretrained_models',
  asrModels: 'tools/asr/models',
}

/** Which weight folder each model version writes into. */
export const WEIGHT_ROOT = {
  v1: { gpt: 'GPT_weights', sovits: 'SoVITS_weights' },
  v2: { gpt: 'GPT_weights_v2', sovits: 'SoVITS_weights_v2' },
  v2Pro: { gpt: 'GPT_weights_v2Pro', sovits: 'SoVITS_weights_v2Pro' },
  v2ProPlus: { gpt: 'GPT_weights_v2ProPlus', sovits: 'SoVITS_weights_v2ProPlus' },
  v3: { gpt: 'GPT_weights_v3', sovits: 'SoVITS_weights_v3' },
  v4: { gpt: 'GPT_weights_v4', sovits: 'SoVITS_weights_v4' },
  v5dev: { gpt: 'GPT_weights_v5dev', sovits: 'SoVITS_weights_v5dev' },
  v5turbo: { gpt: 'GPT_weights_v5turbo', sovits: 'SoVITS_weights_v5turbo' },
}

/** Pretrained checkpoints the trainer resumes from, per version. */
export const PRETRAINED = {
  v1: {
    s2g: 'GPT_SoVITS/pretrained_models/s2G488k.pth',
    s1: 'GPT_SoVITS/pretrained_models/s1bert25hz-2kh-longer-epoch=68e-step=50232.ckpt',
  },
  v2: {
    s2g: 'GPT_SoVITS/pretrained_models/gsv-v2final-pretrained/s2G2333k.pth',
    s1: 'GPT_SoVITS/pretrained_models/gsv-v2final-pretrained/s1bert25hz-5kh-longer-epoch=12-step=369668.ckpt',
  },
  v2Pro: { s2g: 'GPT_SoVITS/pretrained_models/v2Pro/s2Gv2Pro.pth', s1: 'GPT_SoVITS/pretrained_models/s1v3.ckpt' },
  v2ProPlus: {
    s2g: 'GPT_SoVITS/pretrained_models/v2Pro/s2Gv2ProPlus.pth',
    s1: 'GPT_SoVITS/pretrained_models/s1v3.ckpt',
  },
  v3: { s2g: 'GPT_SoVITS/pretrained_models/s2Gv3.pth', s1: 'GPT_SoVITS/pretrained_models/s1v3.ckpt' },
  v4: { s2g: 'GPT_SoVITS/pretrained_models/gsv-v4-pretrained/s2Gv4.pth', s1: 'GPT_SoVITS/pretrained_models/s1v3.ckpt' },
  v5dev: {
    s2g: 'GPT_SoVITS/pretrained_models/gsv-v5-pretrained/s2Gv5dev.pth',
    s1: 'GPT_SoVITS/pretrained_models/s1v3.ckpt',
  },
  v5turbo: {
    s2g: 'GPT_SoVITS/pretrained_models/gsv-v5-pretrained/s2Gv5turbo.pth',
    s1: 'GPT_SoVITS/pretrained_models/s1v3.ckpt',
  },
}

/** Versions the panel offers, newest first. */
export const VERSIONS = ['v2ProPlus', 'v2Pro', 'v4', 'v2', 'v3', 'v5dev', 'v5turbo', 'v1']

/** True when a version's SoVITS trainer uses the LoRA entry point. */
export function usesLoraTrainer(version) {
  return !['v1', 'v2', 'v2Pro', 'v2ProPlus'].includes(version)
}

/** Default DSH home: config override > `$DSH_HOME` > `~/.dsh`. */
export function resolveDshHome(config) {
  const configured = typeof config?.dshHome === 'string' ? config.dshHome.trim() : ''
  if (configured !== '') return path.resolve(configured)
  const env = process.env.DSH_HOME
  if (typeof env === 'string' && env.trim() !== '') return path.resolve(env.trim())
  return path.join(os.homedir(), '.dsh')
}

/** Where this plugin keeps its own state, voice library and generated audio. */
export function resolveStateDir(config) {
  return path.join(resolveDshHome(config), 'gpt-sovits')
}

/** Normalise a user supplied GPT-SoVITS root, validating the key entry files. */
export function checkRoot(root) {
  if (typeof root !== 'string' || root.trim() === '') {
    return { ok: false, reason: '未配置 GPT-SoVITS 目录' }
  }
  const dir = path.resolve(root.trim())
  if (!existsSync(dir)) return { ok: false, reason: `目录不存在：${dir}` }
  const missing = []
  for (const rel of ['api_v2.py', 'GPT_SoVITS', 'tools']) {
    if (!existsSync(path.join(dir, rel))) missing.push(rel)
  }
  if (missing.length > 0) {
    return { ok: false, reason: `${dir} 不像是 GPT-SoVITS 目录（缺少 ${missing.join('、')}）` }
  }
  return { ok: true, dir }
}

/** The bundled portable interpreter, falling back to a system `python`. */
export function pythonOf(root) {
  const bundled = path.join(root, 'runtime', 'python.exe')
  if (existsSync(bundled)) return bundled
  const unix = path.join(root, 'runtime', 'bin', 'python3')
  if (existsSync(unix)) return unix
  return 'python'
}

/** Path prefixes child processes must have on PATH (ffmpeg, torch DLLs). */
export function runtimeEnv(root) {
  const runtimeDir = path.join(root, 'runtime')
  const extra = existsSync(runtimeDir) ? [runtimeDir, path.join(runtimeDir, 'Scripts')] : []
  const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
  return {
    ...process.env,
    [pathKey]: [...extra, process.env[pathKey] ?? ''].filter(Boolean).join(path.delimiter),
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
  }
}

/** Create every directory the plugin writes into. */
export async function ensureStateDirs(stateDir) {
  const sub = ['voices', 'audio', 'jobs', 'uploads']
  await fs.mkdir(stateDir, { recursive: true })
  await Promise.all(sub.map((name) => fs.mkdir(path.join(stateDir, name), { recursive: true })))
  return {
    root: stateDir,
    voices: path.join(stateDir, 'voices'),
    audio: path.join(stateDir, 'audio'),
    jobs: path.join(stateDir, 'jobs'),
    uploads: path.join(stateDir, 'uploads'),
  }
}

/** Directory the trainer writes finished weights into for a version. */
export function weightDir(root, version, kind) {
  const map = WEIGHT_ROOT[version] ?? WEIGHT_ROOT.v2
  return path.join(root, kind === 'gpt' ? map.gpt : map.sovits)
}

/** Recursively collect `.wav`/`.mp3`/… files under a folder. */
export async function listAudioFiles(folder, depth = 6) {
  const found = []
  const walk = async (current, level) => {
    let entries
    try {
      entries = await fs.readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (level > 0 && !entry.name.startsWith('.')) await walk(full, level - 1)
        continue
      }
      if (/\.(wav|mp3|flac|m4a|ogg)$/i.test(entry.name)) found.push(full)
    }
  }
  await walk(folder, depth)
  found.sort()
  return found
}

/** Human readable duration of a media file, based on its wav header when possible. */
export async function audioDuration(filePath) {
  if (!/\.wav$/i.test(filePath)) return null
  try {
    const handle = await fs.open(filePath, 'r')
    try {
      const header = Buffer.alloc(44)
      await handle.read(header, 0, 44, 0)
      if (header.toString('ascii', 0, 4) !== 'RIFF') return null
      const byteRate = header.readUInt32LE(28)
      const dataBytes = header.readUInt32LE(40)
      if (!byteRate) return null
      return Number((dataBytes / byteRate).toFixed(2))
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}
