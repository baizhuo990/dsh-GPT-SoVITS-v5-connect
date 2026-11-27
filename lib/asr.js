/**
 * Offline speech recognition through the models that ship with GPT-SoVITS.
 *
 * `scripts/asr_local.py` does the heavy lifting inside the GPT-SoVITS runtime;
 * this module only spawns it and reads back the `wav|speaker|LANG|text` list it
 * writes.  The runtime python is only allowed to write inside the GPT-SoVITS tree,
 * so the list always lands in `<root>/output/asr_opt/_ref`.
 */

import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { pythonOf, runtimeEnv } from './paths.js'
import { parseLabels } from './train.js'

/** Spawn a process and collect its output. */
export function capture(command, args, { cwd, env, timeout = 600000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(Object.assign(new Error('进程超时'), { code: 'TIMEOUT' }))
    }, timeout)
    const collect = (current, chunk) => {
      const next = current + chunk.toString('utf8')
      return next.length > 200000 ? next.slice(-100000) : next
    }
    child.stdout?.on('data', (chunk) => {
      stdout = collect(stdout, chunk)
    })
    child.stderr?.on('data', (chunk) => {
      stderr = collect(stderr, chunk)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

/** Recognise one clip and return the sentence (empty string when nothing heard). */
export async function transcribeFile(runtime, root, file, language = 'zh') {
  const outDir = path.join(root, 'output', 'asr_opt', '_ref')
  const script = path.join(runtime.pluginDir, 'scripts', 'asr_local.py')
  await fs.mkdir(outDir, { recursive: true })
  const result = await capture(pythonOf(root), ['-s', script, '-i', file, '-o', outDir, '-l', language], {
    cwd: root,
    env: { ...runtimeEnv(root), PYTHONPATH: root },
    timeout: 600000,
  })
  const listPath = path.join(outDir, `${path.basename(file, path.extname(file))}.list`)
  const text = await fs.readFile(listPath, 'utf8').catch(() => '')
  const first = parseLabels(text).find((row) => row.text.trim() !== '')
  if (!first) {
    const detail = String(result.stderr ?? '').replace(/\s+/g, ' ').trim().slice(-300)
    const error = new Error(`没有识别出文字${detail ? `：${detail}` : ''}`)
    error.code = 'ASR_EMPTY'
    throw error
  }
  return first.text
}
