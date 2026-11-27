#!/usr/bin/env node
/**
 * Lightweight self-check for dsh-gpt-sovits-connect.
 *
 * Verifies the manifest, the client bundle id, the patch row, and that every
 * Python helper at least parses. Run with `npm run check` from the package root.
 */

import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(here)

const problems = []
const notes = []

async function exists(relative) {
  try {
    await fs.access(path.join(root, relative))
    return true
  } catch {
    problems.push(`missing file: ${relative}`)
    return false
  }
}

const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
notes.push(`package: ${pkg.name}@${pkg.version}`)

for (const file of ['index.js', 'client.js', 'icon.svg', 'cordis.patch.yml', 'locale/zh.json', 'locale/en.json', 'docs/DETAIL.md', 'lib/routes.js', 'lib/asr.js']) {
  await exists(file)
}

if (!pkg.dsh?.bundle?.patch) problems.push('package.json is missing dsh.bundle.patch')
if (pkg.dsh?.client?.platform !== 'web') problems.push('package.json dsh.client.platform should be "web"')

const patch = await fs.readFile(path.join(root, 'cordis.patch.yml'), 'utf8').catch(() => '')
if (!patch.includes("name: 'dsh-gpt-sovits-connect'")) problems.push('cordis.patch.yml does not insert this package')
if (!/sovitsRoot:\s*'/.test(patch)) notes.push('warning: cordis.patch.yml has no seed sovitsRoot')

const client = await fs.readFile(path.join(root, 'client.js'), 'utf8').catch(() => '')
if (!client.includes(`id: '${pkg.name}'`)) problems.push('client.js module id does not match the package name')
if (!client.includes("'sidebar.panellist'")) problems.push('client.js does not register a sidebar icon')
if (!client.includes("'main'")) problems.push('client.js does not register a main panel')

for (const locale of ['zh', 'en']) {
  const file = path.join(root, 'locale', `${locale}.json`)
  const data = JSON.parse(await fs.readFile(file, 'utf8'))
  if (!data.meta?.title) problems.push(`locale/${locale}.json has no meta.title`)
  if (!data.meta?.description) problems.push(`locale/${locale}.json has no meta.description`)
}

// Python helpers must at least compile; use the GPT-SoVITS runtime when known.
const scripts = ['scripts/asr_local.py', 'scripts/patch_s1.py']
for (const script of scripts) {
  const target = path.join(root, script)
  try {
    await fs.access(target)
  } catch {
    problems.push(`missing file: ${script}`)
    continue
  }
  try {
    await run('python', ['-c', 'import ast,sys;ast.parse(open(sys.argv[1],encoding="utf-8").read())', target], {
      windowsHide: true,
    })
  } catch (error) {
    const message = String(error?.stderr ?? error?.message ?? '')
    if (/ENOENT/.test(message)) notes.push(`warning: python not on PATH, skipped syntax check for ${script}`)
    else problems.push(`${script} does not parse: ${message.trim().split('\n').slice(-2).join(' ')}`)
  }
}

for (const note of notes) console.log('·', note)
if (problems.length === 0) {
  console.log('✓ self-check passed')
  process.exit(0)
}
for (const problem of problems) console.error('✗', problem)
process.exit(1)
