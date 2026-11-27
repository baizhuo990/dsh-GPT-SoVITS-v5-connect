/**
 * The voice model catalog: pairing GPT (`.ckpt`) and SoVITS (`.pth`) weights.
 *
 * GPT-SoVITS needs a pair of checkpoints per trained voice: the autoregressive
 * GPT stage and the VITS stage.  Training writes them into two different folders
 * that share a version suffix (`GPT_weights_v2` / `SoVITS_weights_v2`), and the
 * file names share a base name.  This module discovers those pairs, exposes them
 * to the panel, and rewrites the `custom:` block of `tts_infer.yaml` so the
 * inference API loads the pair the user picked.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { VERSIONS, WEIGHT_ROOT } from './paths.js'

const GPT_RE = /\.ckpt$/i
const SOVITS_RE = /\.pth$/i

/** Strip the epoch/step decoration the trainer appends to a file name. */
export function baseName(fileName) {
  const stem = fileName.replace(/\.(ckpt|pth)$/i, '')
  return stem
    .replace(/[-_]e\d+([-_]s\d+)?$/i, '')
    .replace(/[-_]s\d+$/i, '')
    .trim()
}

/** Read the weight folders of one version. */
async function readVersion(root, version) {
  const map = WEIGHT_ROOT[version] ?? WEIGHT_ROOT.v2
  const read = async (folder, pattern) => {
    const dir = path.join(root, folder)
    let names = []
    try {
      names = await fs.readdir(dir)
    } catch {
      return []
    }
    const entries = []
    for (const name of names) {
      if (!pattern.test(name)) continue
      try {
        const stat = await fs.stat(path.join(dir, name))
        if (!stat.isFile()) continue
        entries.push({
          file: name,
          rel: `${folder}/${name}`,
          abs: path.join(dir, name),
          bytes: stat.size,
          mtime: stat.mtimeMs,
        })
      } catch {
        /* ignore unreadable entries */
      }
    }
    return entries.sort((a, b) => b.mtime - a.mtime)
  }

  const [gpt, sovits] = await Promise.all([read(map.gpt, GPT_RE), read(map.sovits, SOVITS_RE)])
  if (gpt.length === 0 && sovits.length === 0) return []

  const byBase = new Map()
  const slot = (name) => {
    const key = baseName(name).toLowerCase()
    if (!byBase.has(key)) byBase.set(key, { gpt: null, sovits: null })
    return byBase.get(key)
  }
  // Newest first, so a repeated base name keeps the most recent checkpoint.
  for (const entry of gpt) if (!slot(entry.file).gpt) slot(entry.file).gpt = entry
  for (const entry of sovits) if (!slot(entry.file).sovits) slot(entry.file).sovits = entry

  const models = []
  for (const [key, pair] of byBase) {
    const display = pair.sovits?.file ?? pair.gpt?.file ?? key
    const label = display.replace(/\.(ckpt|pth)$/i, '')
    models.push({
      id: `${version}:${key}`,
      version,
      name: baseName(display),
      label,
      gpt: pair.gpt,
      sovits: pair.sovits,
      complete: Boolean(pair.gpt && pair.sovits),
      updatedAt: Math.max(pair.gpt?.mtime ?? 0, pair.sovits?.mtime ?? 0),
    })
  }
  return models.sort((a, b) => b.updatedAt - a.updatedAt)
}

/** Every discoverable model pair, newest first. */
export async function listModels(root) {
  const groups = await Promise.all(VERSIONS.map((version) => readVersion(root, version)))
  return groups.flat()
}

/** Locate one model by id (`<version>:<base>`). */
export async function findModel(root, id) {
  if (typeof id !== 'string' || id === '') return null
  const models = await listModels(root)
  return models.find((model) => model.id === id) ?? null
}

const CONFIG_FILE = 'GPT_SoVITS/configs/tts_infer.yaml'

/** Read the `custom:` selection from `tts_infer.yaml`. */
export async function readSelection(root) {
  const file = path.join(root, CONFIG_FILE)
  let text = ''
  try {
    text = await fs.readFile(file, 'utf8')
  } catch {
    return { version: '', gpt: '', sovits: '', device: '', half: null }
  }
  const block = customBlock(text)
  return {
    version: matchValue(block, 'version'),
    gpt: matchValue(block, 't2s_weights_path'),
    sovits: matchValue(block, 'vits_weights_path'),
    device: matchValue(block, 'device'),
    half: matchValue(block, 'is_half') === 'true',
  }
}

function customBlock(text) {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => /^custom:\s*$/.test(line))
  if (start < 0) return ''
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^[A-Za-z0-9_]+:\s*/.test(lines[index])) {
      end = index
      break
    }
  }
  return lines.slice(start + 1, end).join('\n')
}

function matchValue(block, key) {
  const match = new RegExp(`^\\s+${key}:\\s*(.+?)\\s*$`, 'm').exec(block)
  if (!match) return ''
  return unquoteYaml(match[1])
}

/**
 * Decode one YAML scalar.
 *
 * The WebUI writes weight paths with `allow_unicode=False`, so Chinese model names
 * arrive as `"\u771F\u73E0..."`.  Those escapes are meaningful to the YAML parser
 * and must be decoded before the path is handed to the API.
 */
function unquoteYaml(raw) {
  const value = String(raw ?? '').trim()
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (match, escape) => {
      if (escape[0] === 'u' || escape[0] === 'x') return String.fromCharCode(parseInt(escape.slice(1), 16))
      if (escape === 'n') return '\n'
      if (escape === 't') return '\t'
      return escape
    })
  }
  return value.replace(/^'|'$/g, '')
}

/** Quote one path scalar the way the WebUI does: ASCII only, double quoted. */
function quoteYaml(value) {
  let out = ''
  for (const char of String(value ?? '')) {
    const code = char.codePointAt(0)
    if (char === '\\') out += '\\\\'
    else if (char === '"') out += '\\"'
    else if (code < 0x20 || code > 0x7e) out += `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`
    else out += char
  }
  return `"${out}"`
}

/**
 * Point `tts_infer.yaml` at one model pair.
 *
 * Only the `custom:` block is rewritten; every other version block is left
 * untouched so the upstream WebUI keeps working exactly as before.
 */
export async function writeSelection(root, model) {
  const file = path.join(root, CONFIG_FILE)
  let text = await fs.readFile(file, 'utf8')
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => /^custom:\s*$/.test(line))
  if (start < 0) throw new Error(`${CONFIG_FILE} 里没有 custom 段`)

  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^[A-Za-z0-9_]+:\s*/.test(lines[index])) {
      end = index
      break
    }
  }

  const setKey = (block, key, value) => {
    const pattern = new RegExp(`^(\\s+)${key}:.*$`)
    const index = block.findIndex((line) => pattern.test(line))
    if (index >= 0) {
      block[index] = block[index].replace(pattern, `$1${key}: ${value}`)
      return block
    }
    block.push(`  ${key}: ${value}`)
    return block
  }

  let block = lines.slice(start + 1, end)
  block = setKey(block, 'version', model.version)
  block = setKey(block, 't2s_weights_path', quoteYaml(model.gpt?.rel ?? ''))
  block = setKey(block, 'vits_weights_path', quoteYaml(model.sovits?.rel ?? ''))

  const next = [...lines.slice(0, start + 1), ...block, ...lines.slice(end)].join(eol)
  const temp = `${file}.${process.pid}.tmp`
  await fs.writeFile(temp, next, 'utf8')
  await fs.rename(temp, file)
  return { version: model.version, gpt: model.gpt?.rel ?? '', sovits: model.sovits?.rel ?? '' }
}

/** Best-effort friendly name for a newly trained experiment. */
export function suggestModelName(seed) {
  const cleaned = String(seed ?? '')
    .replace(/[\\/:*?"<>|]/g, '')
    .trim()
    .slice(0, 40)
  return cleaned !== '' ? cleaned : '新声音'
}
