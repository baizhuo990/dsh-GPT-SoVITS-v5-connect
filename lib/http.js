/**
 * Small HTTP helpers shared by every route of the GPT-SoVITS panel.
 *
 * The plugin talks to the browser through the Host `webServer` service using
 * plain Node request/response objects, so every reply is written by hand.  All
 * successful payloads use `{ ok: true, ... }`; failures use
 * `{ ok: false, error: { code, message } }` so the panel has one shape to read.
 */

import { createReadStream, promises as fs } from 'node:fs'
import path from 'node:path'

const MAX_BODY_BYTES = 1024 * 1024

/** Absolute pathname of a request, without query string. */
export function pathOf(req) {
  return new URL(req.url ?? '/', 'http://localhost').pathname
}

/** Query object of a request. */
export function queryOf(req) {
  return new URL(req.url ?? '/', 'http://localhost').searchParams
}

export function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(body.length),
  })
  res.end(body)
}

export function ok(res, payload = {}) {
  sendJson(res, 200, { ok: true, ...payload })
}

export function fail(res, status, code, message) {
  sendJson(res, status, { ok: false, error: { code, message } })
}

/** Read and parse a JSON request body. Throws with `code` set on bad input. */
export async function readJson(req, limit = MAX_BODY_BYTES) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) {
      const error = new Error('请求内容过大')
      error.code = 'BODY_TOO_LARGE'
      throw error
    }
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    const error = new Error('请求不是合法 JSON')
    error.code = 'BAD_JSON'
    throw error
  }
}

function parseHost(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (raw === '') return ''
  if (raw.startsWith('[')) return raw.slice(1, raw.indexOf(']')).toLowerCase()
  const withoutPort = raw.includes(':') ? raw.slice(0, raw.indexOf(':')) : raw
  return withoutPort.toLowerCase()
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '0:0:0:0:0:0:0:1'])

/** True when the request came from this machine. */
export function isLoopback(req) {
  const remote = parseHost(req.socket?.remoteAddress ?? '')
  return remote === '' || LOOPBACK.has(remote)
}

/**
 * True when the request originated from a page served by this Host.
 *
 * Browsers always send `origin` for cross-site `fetch`, so matching it against
 * `host` rejects any other site driving the local GPT-SoVITS endpoint.
 */
export function isSameOrigin(req) {
  const origin = req.headers['origin']
  const host = req.headers['host']
  if (typeof origin !== 'string' || origin === '') return true
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

/** Serve a file with range support so the panel can seek in generated audio. */
export async function sendFile(req, res, filePath, contentType) {
  let stat
  try {
    stat = await fs.stat(filePath)
  } catch {
    fail(res, 404, 'NOT_FOUND', '文件不存在')
    return
  }
  if (!stat.isFile()) {
    fail(res, 404, 'NOT_FOUND', '不是一个文件')
    return
  }

  const range = req.headers['range']
  const headers = {
    'content-type': contentType,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    'last-modified': stat.mtime.toUTCString(),
  }

  if (typeof range === 'string') {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (match) {
      const start = match[1] === '' ? Math.max(0, stat.size - Number(match[2])) : Number(match[1])
      const end = match[2] === '' || match[1] === '' ? stat.size - 1 : Number(match[2])
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < stat.size) {
        const stop = Math.min(end, stat.size - 1)
        res.writeHead(206, {
          ...headers,
          'content-range': `bytes ${start}-${stop}/${stat.size}`,
          'content-length': String(stop - start + 1),
        })
        createReadStream(filePath, { start, end: stop }).pipe(res)
        return
      }
    }
  }

  res.writeHead(200, { ...headers, 'content-length': String(stat.size) })
  createReadStream(filePath).pipe(res)
}

/** Content type for the audio files this plugin serves. */
export function audioType(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.wav') return 'audio/wav'
  if (ext === '.mp3') return 'audio/mpeg'
  if (ext === '.ogg') return 'audio/ogg'
  if (ext === '.flac') return 'audio/flac'
  if (ext === '.m4a' || ext === '.aac') return 'audio/mp4'
  return 'application/octet-stream'
}

/** Wrap a route handler so thrown errors become a JSON failure instead of a hang. */
export function route(handler) {
  return async (req, res) => {
    try {
      if (!isLoopback(req) || !isSameOrigin(req)) {
        fail(res, 403, 'FORBIDDEN', '只允许本机页面访问')
        return
      }
      await handler(req, res)
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'INTERNAL'
      const message = error instanceof Error ? error.message : String(error)
      if (!res.headersSent) fail(res, code === 'BODY_TOO_LARGE' ? 413 : 400, code, message)
      else res.end()
    }
  }
}
