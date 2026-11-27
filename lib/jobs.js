/**
 * Background jobs: the training pipeline and any other long running work.
 *
 * A job is a list of steps executed one after another.  Each step is a child
 * process whose combined stdout/stderr is appended to one log file, so the panel
 * can show live progress with a simple offset-based tail request.  Job metadata
 * is mirrored to disk, which means a restart of the Host leaves the user's
 * history readable instead of silently losing it.
 */

import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { runtimeEnv } from './paths.js'

const MAX_LOG_BYTES = 8 * 1024 * 1024

/** In-memory registry plus on-disk mirror of every job this Host started. */
export class JobManager {
  #runtime
  #jobs = new Map()
  #children = new Map()
  #listeners = new Set()

  constructor(runtime) {
    this.#runtime = runtime
  }

  get dir() {
    return this.#runtime.jobDir
  }

  /** Load finished jobs from disk so history survives a restart. */
  async restore() {
    let names = []
    try {
      names = await fs.readdir(this.dir)
    } catch {
      return
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        const text = await fs.readFile(path.join(this.dir, name), 'utf8')
        const job = JSON.parse(text)
        if (!job || typeof job.id !== 'string') continue
        // A job interrupted by a Host restart can never resume.
        if (job.status === 'running' || job.status === 'queued') {
          job.status = 'failed'
          job.error = 'Host 重启，任务已中断'
          for (const step of job.steps ?? []) {
            if (step.status === 'running' || step.status === 'pending') step.status = 'failed'
          }
        }
        this.#jobs.set(job.id, job)
      } catch {
        /* ignore unreadable job files */
      }
    }
  }

  list() {
    return [...this.#jobs.values()].sort((a, b) => b.createdAt - a.createdAt)
  }

  get(id) {
    return this.#jobs.get(id) ?? null
  }

  onChange(listener) {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #emit(job) {
    for (const listener of this.#listeners) {
      try {
        listener(job)
      } catch {
        /* listeners must never break the pipeline */
      }
    }
  }

  async #persist(job) {
    const file = path.join(this.dir, `${job.id}.json`)
    const temp = `${file}.${process.pid}.tmp`
    await fs.mkdir(this.dir, { recursive: true })
    await fs.writeFile(temp, `${JSON.stringify(job, null, 2)}\n`, 'utf8')
    await fs.rename(temp, file)
  }

  #touch(job) {
    job.updatedAt = Date.now()
    this.#emit(job)
    void this.#persist(job).catch(() => {})
  }

  /**
   * Create a job and start running its steps.
   *
   * `run(step, job, exec)` receives the step record, the job record and a bound
   * `exec(opts)` that spawns a child process into this job's log.  It resolves to
   * a short detail string shown next to the finished step.
   */
  async create({ kind, title, steps, run }) {
    const id = randomUUID().slice(0, 8)
    const job = {
      id,
      kind,
      title,
      status: 'queued',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      logFile: path.join(this.dir, `${id}.log`),
      steps: steps.map((step) => ({
        id: step.id,
        title: step.title,
        status: 'pending',
        detail: '',
        startedAt: null,
        finishedAt: null,
      })),
      result: null,
      error: '',
      cancelRequested: false,
    }
    this.#jobs.set(id, job)
    await fs.mkdir(this.dir, { recursive: true })
    await fs.writeFile(job.logFile, `# ${title}\n`, 'utf8')
    this.#touch(job)
    void this.#run(job, run)
    return job
  }

  async #run(job, run) {
    job.status = 'running'
    job.startedAt = Date.now()
    this.#touch(job)
    try {
      for (const step of job.steps) {
        if (job.cancelRequested) throw Object.assign(new Error('任务已取消'), { code: 'CANCELLED' })
        step.status = 'running'
        step.startedAt = Date.now()
        this.#touch(job)
        try {
          const detail = await run(step, job, (options) => this.exec(job, options), (text) => this.note(job, text))
          step.status = 'done'
          step.detail = typeof detail === 'string' ? detail : ''
          step.finishedAt = Date.now()
          this.#touch(job)
        } catch (error) {
          step.status = 'failed'
          step.detail = error instanceof Error ? error.message : String(error)
          step.finishedAt = Date.now()
          throw error
        }
      }
      job.status = 'done'
      job.result = job.steps.at(-1)?.detail ?? ''
    } catch (error) {
      job.status = error?.code === 'CANCELLED' ? 'cancelled' : 'failed'
      job.error = error instanceof Error ? error.message : String(error)
    } finally {
      job.finishedAt = Date.now()
      this.#children.delete(job.id)
      this.#touch(job)
    }
  }

  /** Ask a running job to stop; the current child process is killed. */
  async cancel(id) {
    const job = this.#jobs.get(id)
    if (!job) return false
    if (job.status !== 'running' && job.status !== 'queued') return false
    job.cancelRequested = true
    const child = this.#children.get(id)
    if (child) {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
    }
    this.#touch(job)
    return true
  }

  /** Append a line to a job log without running a process. */
  async note(job, text) {
    try {
      await fs.appendFile(job.logFile, `${text}\n`, 'utf8')
    } catch {
      /* logging is best effort */
    }
  }

  /**
   * Spawn one child process for a job and wait for it to exit.
   *
   * Options: `command`, `args`, `cwd`, `env`, `quiet` (do not echo the command).
   */
  exec(job, { command, args = [], cwd, env, quiet = false }) {
    return new Promise((resolve, reject) => {
      let handle
      try {
        handle = spawn(command, args, {
          cwd: cwd ?? this.#runtime.root,
          env: env ?? runtimeEnv(this.#runtime.root),
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      } catch (error) {
        reject(error)
        return
      }
      this.#children.set(job.id, handle)
      const stream = fs.open(job.logFile, 'a').catch(() => null)
      const label = path.basename(command)
      const write = async (text) => {
        const file = await stream
        if (!file) return
        try {
          await file.write(text)
        } catch {
          /* ignore */
        }
      }
      if (!quiet) void write(`$ ${label} ${args.map((arg) => (/[\s"]/.test(arg) ? `"${arg}"` : arg)).join(' ')}\n`)

      let bytes = 0
      const pipe = (chunk) => {
        bytes += chunk.length
        if (bytes > MAX_LOG_BYTES) return
        void write(chunk.toString('utf8'))
      }
      handle.stdout.on('data', pipe)
      handle.stderr.on('data', pipe)

      handle.on('error', (error) => {
        void write(`\n[spawn error] ${error.message}\n`)
        reject(error)
      })
      handle.on('close', async (code, signal) => {
        this.#children.delete(job.id)
        const file = await stream
        if (file) {
          try {
            await file.write(`\n[exit ${code ?? signal}]\n`)
            await file.close()
          } catch {
            /* ignore */
          }
        }
        if (job.cancelRequested) {
          reject(Object.assign(new Error('任务已取消'), { code: 'CANCELLED' }))
          return
        }
        if (code === 0) resolve(true)
        else reject(Object.assign(new Error(`${label} 退出码 ${code ?? signal}`), { code: 'PROCESS_FAILED' }))
      })
    })
  }

  /** Read the log from a byte offset, for live progress in the panel. */
  async readLog(job, offset = 0, limit = 65536) {
    try {
      const stat = await fs.stat(job.logFile)
      const start = Math.min(Math.max(0, offset), stat.size)
      const length = Math.min(limit, stat.size - start)
      const handle = await fs.open(job.logFile, 'r')
      try {
        const buffer = Buffer.alloc(length)
        await handle.read(buffer, 0, length, start)
        return { offset: start + length, size: stat.size, text: buffer.toString('utf8') }
      } finally {
        await handle.close()
      }
    } catch {
      return { offset, size: 0, text: '' }
    }
  }
}
