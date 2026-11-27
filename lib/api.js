/**
 * Client for the local GPT-SoVITS inference server (`api_v2.py`).
 *
 * The panel never talks to Python directly: every request goes through the Host
 * so the browser stays same-origin and the API port keeps listening on loopback
 * only.  This module also owns the lifecycle of that server process, so a user
 * can open the panel, type text, and get audio without ever touching a terminal.
 */

import { spawn } from 'node:child_process'
import { promises as fs, openSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { pythonOf, runtimeEnv } from './paths.js'
import { readSelection } from './models.js'

const START_TIMEOUT_MS = 240000
const PROBE_TIMEOUT_MS = 1200

/** Language codes accepted by the inference API. */
export const TEXT_LANGS = ['zh', 'ja', 'en', 'ko', 'yue', 'auto']

/** Split methods offered by the upstream WebUI, with friendly labels. */
export const SPLIT_METHODS = [
  { id: 'cut0', label: '不切' },
  { id: 'cut1', label: '四句一切' },
  { id: 'cut2', label: '50字一切' },
  { id: 'cut3', label: '按中文句号。' },
  { id: 'cut4', label: '按英文句号.' },
  { id: 'cut5', label: '按标点符号切' },
]

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export class ApiClient {
  #runtime
  #child = null
  #lock = Promise.resolve()
  #loadedKey = ''
  #starting = null

  constructor(runtime) {
    this.#runtime = runtime
  }

  get base() {
    const { apiHost, apiPort } = this.#runtime.settings
    return `http://${apiHost || '127.0.0.1'}:${apiPort || 9880}`
  }

  get root() {
    return this.#runtime.root
  }

  /**
   * True when the inference server answers HTTP right now.
   *
   * A TCP-only check is deliberately NOT enough: a wedged `api_v2.py` can keep the
   * listening socket while resetting every connection, which used to be reported
   * as "up" and then blew up mid-request as a bare `fetch failed`.
   */
  async probe() {
    try {
      const response = await fetchWithTimeout(`${this.base}/docs`, { method: 'GET' }, PROBE_TIMEOUT_MS)
      return response.status < 500
    } catch {
      return false
    }
  }

  /** Where the pid of the server we spawned is remembered (survives restarts). */
  get pidFile() {
    return path.join(this.#runtime.stateDir, 'api.pid')
  }

  async #readPid() {
    try {
      const raw = await fs.readFile(this.pidFile, 'utf8')
      const pid = Number(raw.trim())
      return Number.isInteger(pid) && pid > 0 ? pid : null
    } catch {
      return null
    }
  }

  async #writePid(pid) {
    try {
      await fs.writeFile(this.pidFile, String(pid), 'utf8')
    } catch {
      /* best effort: a missing pid file only costs us one manual restart */
    }
  }

  /** Terminate the server we started earlier. Returns true when the port went quiet. */
  async #killSaved() {
    const pid = (await this.#readPid()) ?? (this.#child && this.#child.pid) ?? null
    this.#child = null
    if (pid) {
      try {
        process.kill(pid)
      } catch {
        /* already gone */
      }
      const deadline = Date.now() + 6000
      while (Date.now() < deadline) {
        if (!(await this.portOpen())) break
        await new Promise((resolve) => setTimeout(resolve, 400))
      }
      if (await this.portOpen()) {
        // A hung process sometimes ignores the polite signal on Windows.
        try {
          spawn('taskkill', ['/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true })
        } catch {
          /* nothing else we can do here */
        }
        const hardDeadline = Date.now() + 6000
        while (Date.now() < hardDeadline) {
          if (!(await this.portOpen())) break
          await new Promise((resolve) => setTimeout(resolve, 400))
        }
      }
    }
    try {
      await fs.rm(this.pidFile, { force: true })
    } catch {
      /* ignore */
    }
    return !(await this.portOpen())
  }

  /**
   * One HTTP call, restarting the server once if the connection dies under us.
   *
   * This is the difference between "the reply simply doesn't play" and "the panel
   * self-heals after the voice engine crashed overnight".
   */
  async #request(url, options, timeoutMs) {
    try {
      return await fetchWithTimeout(url, options, timeoutMs)
    } catch (error) {
      await this.ensureUp()
      try {
        return await fetchWithTimeout(url, options, timeoutMs)
      } catch (second) {
        throw networkError(second, this.base)
      }
    }
  }

  portOpen() {
    const { apiHost, apiPort } = this.#runtime.settings
    return new Promise((resolve) => {
      const socket = net.connect({ host: apiHost || '127.0.0.1', port: Number(apiPort) || 9880 })
      const done = (value) => {
        socket.removeAllListeners()
        socket.destroy()
        resolve(value)
      }
      socket.setTimeout(800, () => done(false))
      socket.once('connect', () => done(true))
      socket.once('error', () => done(false))
    })
  }

  /** Start `api_v2.py` when it is not already running. Idempotent. */
  async ensureUp() {
    if (await this.probe()) return { started: false }
    if (this.#starting) return this.#starting

    // The port answers TCP but not HTTP: a wedged server left over from an earlier
    // session (or from a crash). Clear it before spawning, or the new process would
    // die on "address already in use".
    if (await this.portOpen()) {
      const cleared = await this.#killSaved()
      if (!cleared || (await this.portOpen())) {
        throw Object.assign(
          new Error(
            `端口 ${this.#runtime.settings.apiPort} 被占用但服务没有响应。请在任务管理器结束占用该端口的 python.exe，再点「启动推理服务」。`,
          ),
          { code: 'API_PORT_BUSY' },
        )
      }
    }

    this.#starting = (async () => {
      const { settings } = this.#runtime
      const python = pythonOf(this.root)
      // The server loads the `custom:` pair from tts_infer.yaml while booting, so
      // remember it as "already loaded" and skip a pointless (and VRAM-hungry)
      // weight reload on the first synthesis.
      const boot = await readSelection(this.root).catch(() => null)
      const bootKey = boot ? `${boot.gpt ?? ''}|${boot.sovits ?? ''}` : ''
      const logFile = path.join(this.#runtime.stateDir, 'api.log')
      await fs.mkdir(this.#runtime.stateDir, { recursive: true })
      const fd = openSync(logFile, 'a')

      const args = [
        '-I',
        'api_v2.py',
        '-a',
        settings.apiHost || '127.0.0.1',
        '-p',
        String(settings.apiPort || 9880),
        '-c',
        'GPT_SoVITS/configs/tts_infer.yaml',
      ]

      const child = spawn(python, args, {
        cwd: this.root,
        env: runtimeEnv(this.root),
        detached: true,
        windowsHide: true,
        stdio: ['ignore', fd, fd],
      })
      child.unref()
      this.#child = child
      await this.#writePid(child.pid)

      const deadline = Date.now() + START_TIMEOUT_MS
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1200))
        if (await this.probe()) {
          this.#loadedKey = bootKey
          return { started: true, pid: child.pid, log: logFile }
        }
        if (child.exitCode !== null) {
          const tail = await tailOf(logFile)
          if (isOutOfMemory(tail)) throw await this.#vramError(new Error(tail))
          throw Object.assign(new Error(`GPT-SoVITS 推理服务启动失败：${tail}`), { code: 'API_START_FAILED' })
        }
      }
      const tail = await tailOf(logFile)
      if (isOutOfMemory(tail)) throw await this.#vramError(new Error(tail))
      throw Object.assign(new Error(`GPT-SoVITS 推理服务启动超时：${tail}`), { code: 'API_START_TIMEOUT' })
    })()

    try {
      return await this.#starting
    } finally {
      this.#starting = null
    }
  }

  /** Stop whatever we own and bring a fresh server up. */
  async restart() {
    this.#loadedKey = ''
    await this.#killSaved()
    return this.ensureUp()
  }

  /** Ask the server to shut down. */
  async stop() {
    try {
      await fetchWithTimeout(`${this.base}/control?command=exit`, { method: 'GET' }, 3000)
    } catch {
      // Either already gone, or wedged: kill what we own so the port frees up.
      if (!(await this.#killSaved())) return false
      return true
    }
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      if (!(await this.portOpen())) return true
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    return false
  }

  /** Load one model pair into the running server. */
  async setWeights(model) {
    return this.#exclusive(() => this.#withOomRetry(() => this.#setWeightsNow(model)))
  }

  async #setWeightsNow(model) {
    if (!model) throw Object.assign(new Error('未选择模型'), { code: 'NO_MODEL' })
    const key = `${model.gpt?.rel ?? ''}|${model.sovits?.rel ?? ''}`
    // Already loaded: reloading the same checkpoint only costs VRAM.
    if (key === this.#loadedKey) return true
    if (model.gpt) {
      const response = await this.#request(
        `${this.base}/set_gpt_weights?weights_path=${encodeURIComponent(model.gpt.rel)}`,
        { method: 'GET' },
        120000,
      )
      if (!response.ok) throw new Error(`切换 GPT 权重失败：${await response.text()}`)
    }
    if (model.sovits) {
      const response = await this.#request(
        `${this.base}/set_sovits_weights?weights_path=${encodeURIComponent(model.sovits.rel)}`,
        { method: 'GET' },
        120000,
      )
      if (!response.ok) throw new Error(`切换 SoVITS 权重失败：${await response.text()}`)
    }
    this.#loadedKey = key
    return true
  }

  /**
   * Run `fn` after every previously queued voice operation finished.
   *
   * The engine keeps exactly one model in VRAM, so overlapping requests (panel
   * "生成" at the same time as the read-aloud queue) can crash it with an ONNX
   * arena allocation error. Everything that touches weights or audio goes here.
   */
  #exclusive(fn) {
    const run = this.#lock.then(fn, fn)
    this.#lock = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /** Run one synthesis request and return the wav bytes. */
  async synthesize(payload) {
    return this.#exclusive(() => this.#withOomRetry(() => this.#synthesizeNow(payload)))
  }

  /**
   * Retry once after a cold restart when the GPU ran out of memory.
   *
   * A long-lived server slowly accumulates VRAM (every weight switch allocates),
   * and on an 8 GB card that surfaces as "CUDA out of memory" for a 20 MiB block.
   * A restart is the only reliable way to hand the memory back.
   */
  async #withOomRetry(fn) {
    try {
      return await fn()
    } catch (error) {
      const text = String(error?.message ?? error)
      if (!isOutOfMemory(text)) throw error
      // Only worth restarting when the card is not already owned by another app
      // (a 50 s cold start that is bound to fail again helps nobody).
      const free = await freeVramMiB()
      if (free !== null && free < 1200) throw await this.#vramError(error)
      // Our own process may have fragmented the card: one cold restart is worth it.
      await this.restart()
      try {
        return await fn()
      } catch (second) {
        if (!isOutOfMemory(String(second?.message ?? second))) throw second
        throw await this.#vramError(second)
      }
    }
  }

  /** Explain a GPU allocation failure in terms of what the user can actually do. */
  async #vramError(cause) {
    const free = await freeVramMiB()
    const where =
      free === null ? '' : free < 600 ? `当前只剩约 ${free} MiB 显存可用。` : `当前可用显存约 ${free} MiB，仍然不够。`
    return Object.assign(
      new Error(
        `显存不足：${where}8 GB 显卡同时跑 ComfyUI（千问生图）时常见。请先把「千问生图」面板关掉或在 ComfyUI 里释放显存，再点「启动推理服务」重试。`,
      ),
      { code: 'GPU_OOM', cause },
    )
  }

  async #synthesizeNow(payload) {
    const response = await this.#request(
      `${this.base}/tts`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      },
      600000,
    )
    const type = response.headers.get('content-type') ?? ''
    if (!response.ok) {
      const detail = await response.text()
      throw Object.assign(new Error(`合成失败：${truncate(detail, 400)}`), { code: 'TTS_FAILED' })
    }
    if (type.includes('application/json')) {
      const detail = await response.text()
      throw Object.assign(new Error(`合成失败：${truncate(detail, 400)}`), { code: 'TTS_FAILED' })
    }
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length === 0) throw Object.assign(new Error('合成返回空音频'), { code: 'TTS_EMPTY' })
    return bytes
  }
}

/** True when a message describes a GPU (or native) allocation failure. */
function isOutOfMemory(text) {
  return /out of memory|bad allocation|bad_alloc|BFCArena|AllocateRawInternal|cudaErrorMemoryAllocation/i.test(
    String(text ?? ''),
  )
}

/** Free VRAM in MiB, or null when we cannot ask. */
async function freeVramMiB() {
  try {
    const { spawnSync } = await import('node:child_process')
    const result = spawnSync(
      'nvidia-smi',
      ['--query-gpu=memory.free', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 4000, windowsHide: true },
    )
    const value = Number(String(result.stdout ?? '').trim().split(/\r?\n/)[0])
    return Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

/**
 * Turn undici's bare `TypeError: fetch failed` into something a user can act on.
 */
function networkError(error, base) {
  const code = error?.cause?.code || error?.code || ''
  const detail = code || (error instanceof Error ? error.message : String(error))
  const hint =
    code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EHOSTUNREACH' || code === 'UND_ERR_SOCKET'
      ? `连不上本地推理服务（${base}），它可能已经退出或卡住了`
      : `请求本地推理服务失败（${base}）`
  return Object.assign(new Error(`${hint}：${detail}`), { code: 'API_UNREACHABLE', cause: error })
}

function truncate(text, limit) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > limit ? `${value.slice(0, limit)}…` : value
}

async function tailOf(file, bytes = 1200) {
  try {
    const handle = await fs.open(file, 'r')
    try {
      const stat = await handle.stat()
      const start = Math.max(0, stat.size - bytes)
      const buffer = Buffer.alloc(stat.size - start)
      await handle.read(buffer, 0, buffer.length, start)
      return truncate(buffer.toString('utf8'), 600)
    } finally {
      await handle.close()
    }
  } catch {
    return '(无日志)'
  }
}
