/**
 * Training pipeline: audio folder in, a usable voice model out.
 *
 * This mirrors what the upstream WebUI does across four separate tabs (slice,
 * ASR, feature preparation, SoVITS/GPT training), but runs it as one job so the
 * panel can offer a single "只放音频文件" workflow.  Every python invocation and
 * every config key below mirrors the project's own `webui.py`, so a model trained
 * here is indistinguishable from one trained in the WebUI tabs.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PRETRAINED, checkRoot, listAudioFiles, pythonOf, runtimeEnv, usesLoraTrainer, weightDir } from './paths.js'

const SCRIPTS = fileURLToPath(new URL('../scripts/', import.meta.url))

export const SLICE_DEFAULTS = {
  threshold: -34,
  minLength: 4000,
  minInterval: 300,
  hopSize: 10,
  maxSilKept: 500,
  max: 0.9,
  alpha: 0.25,
}

export const TRAIN_DEFAULTS = {
  version: 'v2',
  sovitsEpochs: 8,
  sovitsBatchSize: 4,
  textLowLrRate: 0.4,
  saveEveryEpoch: 4,
  gptEpochs: 15,
  gptBatchSize: 4,
  gptSaveEveryEpoch: 5,
  doSovits: true,
  doGpt: true,
  asrLanguage: 'zh',
  half: true,
}

/** Sanitise an experiment name so it is safe as a folder and a file prefix. */
export function sanitizeName(raw, fallback = '新声音') {
  const cleaned = String(raw ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+$/g, '')
    .trim()
    .slice(0, 40)
  return cleaned === '' ? fallback : cleaned
}

/** Merge caller options over the defaults, coercing every knob to a number. */
export function resolveOptions(raw = {}) {
  const num = (value, fallback) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }
  const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback)
  const slice = raw.slice && typeof raw.slice === 'object' ? raw.slice : {}
  const mergedSlice = {}
  for (const key of Object.keys(SLICE_DEFAULTS)) {
    mergedSlice[key] = num(slice[key], SLICE_DEFAULTS[key])
  }
  return {
    folder: typeof raw.folder === 'string' ? raw.folder.trim() : '',
    expName: sanitizeName(raw.expName),
    version: typeof raw.version === 'string' && raw.version !== '' ? raw.version : TRAIN_DEFAULTS.version,
    labelList: typeof raw.labelList === 'string' ? raw.labelList.trim() : '',
    slice: mergedSlice,
    sovitsEpochs: num(raw.sovitsEpochs, TRAIN_DEFAULTS.sovitsEpochs),
    sovitsBatchSize: num(raw.sovitsBatchSize, TRAIN_DEFAULTS.sovitsBatchSize),
    textLowLrRate: num(raw.textLowLrRate, TRAIN_DEFAULTS.textLowLrRate),
    saveEveryEpoch: num(raw.saveEveryEpoch, TRAIN_DEFAULTS.saveEveryEpoch),
    gptEpochs: num(raw.gptEpochs, TRAIN_DEFAULTS.gptEpochs),
    gptBatchSize: num(raw.gptBatchSize, TRAIN_DEFAULTS.gptBatchSize),
    gptSaveEveryEpoch: num(raw.gptSaveEveryEpoch, TRAIN_DEFAULTS.gptSaveEveryEpoch),
    doSovits: bool(raw.doSovits, TRAIN_DEFAULTS.doSovits),
    doGpt: bool(raw.doGpt, TRAIN_DEFAULTS.doSovits),
    asrLanguage: typeof raw.asrLanguage === 'string' ? raw.asrLanguage : TRAIN_DEFAULTS.asrLanguage,
    half: bool(raw.half, TRAIN_DEFAULTS.half),
  }
}

/** The ordered steps the panel shows before anything runs. */
export function planSteps(options) {
  const steps = []
  if (!options.labelList) {
    steps.push({ id: 'slice', title: '语音切分', detail: `阈值 ${options.slice.threshold} · 最短 ${options.slice.minLength}ms` })
    steps.push({ id: 'asr', title: '语音识别', detail: `语言 ${options.asrLanguage}` })
  }
  steps.push({ id: 'labels', title: '整理标注文件', detail: `文本标注/${options.expName}.list` })
  steps.push({ id: 'text', title: '文本与 BERT 特征', detail: '1-get-text' })
  steps.push({ id: 'hubert', title: 'HuBERT 特征', detail: '2-get-hubert-wav32k' })
  steps.push({ id: 'semantic', title: '语义 token', detail: '3-get-semantic' })
  if (options.doSovits) steps.push({ id: 'sovits', title: '训练 SoVITS', detail: `${options.sovitsEpochs} 轮` })
  if (options.doGpt) steps.push({ id: 'gpt', title: '训练 GPT', detail: `${options.gptEpochs} 轮` })
  return steps
}

/** Where the plan writes its artifacts, for the confirmation card. */
export function describePlan(options, root) {
  return {
    steps: planSteps(options),
    expDir: path.join(root, 'logs', options.expName),
    weights: {
      sovits: weightDir(root, options.version, 'sovits'),
      gpt: weightDir(root, options.version, 'gpt'),
    },
  }
}

/** Read one text file, returning `''` when it does not exist. */
async function readText(file) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch {
    return ''
  }
}

/**
 * Serialise a value as JSON that stays inside ASCII.
 *
 * GPT-SoVITS opens its temp config with a bare `open()`, so a non-UTF-8 code page
 * mangles any literal Chinese in the paths. `\uXXXX` escapes survive every codec.
 */
export function asciiJson(value) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
}

/** Parse a `wavpath|speaker|lang|text` label list, skipping malformed lines. */
export function parseLabels(text) {
  const rows = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    const parts = trimmed.split('|')
    if (parts.length < 4) continue
    const spoken = parts.slice(3).join('|').trim()
    if (spoken === '') continue
    rows.push({ wav: parts[0], speaker: parts[1], lang: parts[2].toUpperCase(), text: spoken })
  }
  return rows
}

/** Serialise labels back to the format the preparation scripts expect. */
export function formatLabels(rows) {
  return `${rows.map((row) => `${row.wav}|${row.speaker}|${row.lang}|${row.text}`).join('\n')}\n`
}

/** Merge `prefix-<i>.suffix` part files into one file, upstream style. */
async function mergeParts(dir, prefix, suffix, target, header = []) {
  const lines = [...header]
  for (let index = 0; index < 65; index += 1) {
    const part = path.join(dir, `${prefix}-${index}.${suffix}`)
    const text = await readText(part)
    if (text === '') break
    lines.push(...text.replace(/\n+$/, '').split(/\r?\n/))
    await fs.rm(part, { force: true })
  }
  await fs.writeFile(target, `${lines.join('\n')}\n`, 'utf8')
  return lines.length
}

/**
 * Build the `run(step, job, exec, note)` callback handed to the JobManager.
 *
 * `job` is the live job record, `exec(opts)` spawns a child process whose output
 * is appended to the job log, and `note(text)` writes a plain line into the log.
 */
export function buildTraining(options, { root }) {
  const python = pythonOf(root)
  const baseEnv = runtimeEnv(root)
  const expDir = path.join(root, 'logs', options.expName)
  const sliceOut = path.join(root, 'output', 'slicer_opt', options.expName)
  const asrOut = path.join(root, 'output', 'asr_opt', options.expName)
  const labelFile = path.join(root, '文本标注', `${options.expName}.list`)

  const run = async (step, job, exec, note) => {
    const pythonEnv = {
      ...baseEnv,
      PYTHONPATH: root,
      _CUDA_VISIBLE_DEVICES: '0',
      i_part: '0',
      all_parts: '1',
    }

    if (step.id === 'slice') {
      const slice = options.slice
      await fs.mkdir(sliceOut, { recursive: true })
      await exec({
        command: python,
        args: [
          '-s',
          'tools/slice_audio.py',
          options.folder,
          sliceOut,
          String(slice.threshold),
          String(slice.minLength),
          String(slice.minInterval),
          String(slice.hopSize),
          String(slice.maxSilKept),
          String(slice.max),
          String(slice.alpha),
          '0',
          '1',
        ],
        env: pythonEnv,
      })
      const count = (await fs.readdir(sliceOut)).filter((name) => name.endsWith('.wav')).length
      if (count === 0) throw new Error('切分后没有生成音频，请检查输入文件夹')
      return `切出 ${count} 段`
    }

    if (step.id === 'asr') {
      await fs.mkdir(asrOut, { recursive: true })
      await exec({
        command: python,
        args: [
          '-s',
          path.join(SCRIPTS, 'asr_local.py'),
          '-i',
          sliceOut,
          '-o',
          asrOut,
          '-l',
          options.asrLanguage,
        ],
        env: pythonEnv,
      })
      const produced = path.join(asrOut, `${path.basename(sliceOut)}.list`)
      if (!(await fs.stat(produced).catch(() => null))) throw new Error('语音识别没有产出标注文件')
      return `已识别 ${path.basename(produced)}`
    }

    if (step.id === 'labels') {
      await fs.mkdir(path.dirname(labelFile), { recursive: true })
      let rows = []
      if (options.labelList) {
        rows = parseLabels(await readText(options.labelList))
        if (rows.length === 0) throw new Error(`指定的标注文件里没有可用行：${options.labelList}`)
      } else {
        rows = parseLabels(await readText(path.join(asrOut, `${options.expName}.list`)))
      }
      if (rows.length === 0) throw new Error('没有可用的标注行，请先完成语音识别')
      const normalised = rows.map((row) => ({
        wav: path.isAbsolute(row.wav) ? row.wav : path.join(sliceOut, row.wav),
        speaker: row.speaker || options.expName,
        lang: row.lang || options.asrLanguage.toUpperCase(),
        text: row.text,
      }))
      for (const row of normalised) {
        if (!(await fs.stat(row.wav).catch(() => null))) throw new Error(`标注指向的音频不存在：${row.wav}`)
      }
      await fs.writeFile(labelFile, formatLabels(normalised), 'utf8')
      const total = normalised.reduce((sum, row) => sum + row.text.length, 0)
      if (total < 10) throw new Error('标注文本太少，无法训练')
      return `${normalised.length} 条标注，共 ${total} 字`
    }

    await fs.mkdir(expDir, { recursive: true })
    const prepEnv = {
      ...pythonEnv,
      inp_text: labelFile,
      inp_wav_dir: options.labelList ? options.folder : sliceOut,
      exp_name: options.expName,
      opt_dir: expDir,
      // `prepare_datasets/*.py` run `eval(os.environ["is_half"])`, so it must be Python's spelling.
      is_half: options.half ? 'True' : 'False',
      version: options.version,
    }

    if (step.id === 'text') {
      await exec({
        command: python,
        args: ['-s', 'GPT_SoVITS/prepare_datasets/1-get-text.py'],
        env: {
          ...prepEnv,
          bert_pretrained_dir: path.join(root, 'GPT_SoVITS', 'pretrained_models', 'chinese-roberta-wwm-ext-large'),
        },
      })
      await mergeParts(expDir, '2-name2text', 'txt', path.join(expDir, '2-name2text.txt'))
      const merged = await readText(path.join(expDir, '2-name2text.txt'))
      if (merged.replace(/\s/g, '').length === 0) throw new Error('文本特征为空，检查标注文本与语言设置')
      return '文本特征已生成'
    }

    if (step.id === 'hubert') {
      await exec({
        command: python,
        args: ['-s', 'GPT_SoVITS/prepare_datasets/2-get-hubert-wav32k.py'],
        env: {
          ...prepEnv,
          cnhubert_base_dir: path.join(root, 'GPT_SoVITS', 'pretrained_models', 'chinese-hubert-base'),
          sv_path: path.join(root, 'GPT_SoVITS', 'pretrained_models', 'sv', 'pretrained_eres2netv2w24s4ep4.ckpt'),
        },
      })
      if (['v2Pro', 'v2ProPlus'].includes(options.version)) {
        await exec({ command: python, args: ['-s', 'GPT_SoVITS/prepare_datasets/2-get-sv.py'], env: prepEnv })
      }
      return 'SSL 特征已生成'
    }

    if (step.id === 'semantic') {
      const s2config =
        options.version === 'v2Pro' || options.version === 'v2ProPlus'
          ? `GPT_SoVITS/configs/s2${options.version}.json`
          : 'GPT_SoVITS/configs/s2.json'
      await exec({
        command: python,
        args: ['-s', 'GPT_SoVITS/prepare_datasets/3-get-semantic.py'],
        env: {
          ...prepEnv,
          pretrained_s2G: path.join(root, (PRETRAINED[options.version] ?? PRETRAINED.v2).s2g),
          s2config_path: s2config,
        },
      })
      await mergeParts(expDir, '6-name2semantic', 'tsv', path.join(expDir, '6-name2semantic.tsv'), [
        'item_name\tsemantic_audio',
      ])
      return '语义 token 已生成'
    }

    if (step.id === 'sovits') {
      const configRel =
        options.version === 'v2Pro' || options.version === 'v2ProPlus'
          ? `GPT_SoVITS/configs/s2${options.version}.json`
          : 'GPT_SoVITS/configs/s2.json'
      const data = JSON.parse(await fs.readFile(path.join(root, configRel), 'utf8'))
      const pretrained = PRETRAINED[options.version] ?? PRETRAINED.v2
      const pretrainedS2G = path.join(root, pretrained.s2g)
      const pretrainedS2D = pretrainedS2G.replace(/s2G/i, 's2D')
      const batchSize = options.half
        ? options.sovitsBatchSize
        : Math.max(1, Math.floor(options.sovitsBatchSize / 2))

      if (!options.half) data.train.fp16_run = false
      data.train.batch_size = batchSize
      data.train.epochs = options.sovitsEpochs
      data.train.text_low_lr_rate = options.textLowLrRate
      data.train.pretrained_s2G = pretrainedS2G
      data.train.pretrained_s2D = pretrainedS2D
      data.train.if_save_latest = true
      data.train.if_save_every_weights = true
      // A checkpoint only lands on disk on a save epoch, so a run shorter than the
      // save interval would finish "successfully" without producing any weights.
      data.train.save_every_epoch = Math.max(1, Math.min(options.saveEveryEpoch, options.sovitsEpochs))
      data.train.gpu_numbers = '0'
      data.train.grad_ckpt = false
      data.model.version = options.version
      data.data.exp_dir = expDir
      data.s2_ckpt_dir = expDir
      data.save_weight_dir = weightDir(root, options.version, 'sovits')
      data.name = options.expName
      data.version = options.version

      await fs.mkdir(path.join(expDir, `logs_s2_${options.version}`), { recursive: true })
      const tmpConfig = path.join(root, 'TEMP', `tmp_s2_${options.expName}.json`)
      await fs.mkdir(path.dirname(tmpConfig), { recursive: true })
      // GPT-SoVITS reads this file with a bare open(), i.e. the system code page
      // (cp936 here), while DataLoader workers re-import the trainer and re-read it.
      // Raw UTF-8 would turn "F:\AI声音\..." into mojibake and then fail to mkdir,
      // so keep the file pure ASCII and let JSON's \uXXXX escapes carry the text.
      await fs.writeFile(tmpConfig, asciiJson(data), 'utf8')
      const entry = usesLoraTrainer(options.version) ? 'GPT_SoVITS/s2_train_v3_lora.py' : 'GPT_SoVITS/s2_train.py'
      await note(`\n# SoVITS: ${options.version} · ${options.sovitsEpochs} epochs · batch ${batchSize}\n`)
      await exec({ command: python, args: ['-s', entry, '--config', tmpConfig], env: pythonEnv })
      return `SoVITS 权重已写入 ${path.basename(data.save_weight_dir)}`
    }

    if (step.id === 'gpt') {
      const pretrained = PRETRAINED[options.version] ?? PRETRAINED.v2
      const baseConfig =
        options.version === 'v1' ? 'GPT_SoVITS/configs/s1longer.yaml' : 'GPT_SoVITS/configs/s1longer-v2.yaml'
      const gptBatch = options.half
        ? options.gptBatchSize
        : Math.max(1, Math.floor(options.gptBatchSize / 2))
      const overrides = {
        pretrained_s1: path.join(root, pretrained.s1),
        train: {
          batch_size: gptBatch,
          epochs: options.gptEpochs,
          save_every_n_epoch: Math.max(1, Math.min(options.gptSaveEveryEpoch, options.gptEpochs)),
          if_save_every_weights: true,
          if_save_latest: true,
          if_dpo: false,
          half_weights_save_dir: weightDir(root, options.version, 'gpt'),
          exp_name: options.expName,
        },
        train_semantic_path: path.join(expDir, '6-name2semantic.tsv'),
        train_phoneme_path: path.join(expDir, '2-name2text.txt'),
        output_dir: path.join(expDir, `logs_s1_${options.version}`),
      }
      delete overrides.train.if_save_every_weighting
      const tmpConfig = path.join(root, 'TEMP', `tmp_s1_${options.expName}.yaml`)
      await fs.mkdir(path.dirname(tmpConfig), { recursive: true })
      await note(`\n# GPT: ${options.version} · ${options.gptEpochs} epochs · batch ${gptBatch}\n`)
      await exec({
        command: python,
        args: [path.join(SCRIPTS, 'patch_s1.py'), path.join(root, baseConfig), tmpConfig, JSON.stringify(overrides)],
        env: { ...pythonEnv, hz: '25hz' },
      })
      await exec({
        command: python,
        args: ['-s', 'GPT_SoVITS/s1_train.py', '--config_file', tmpConfig],
        env: { ...pythonEnv, hz: '25hz' },
      })
      return `GPT 权重已写入 ${path.basename(overrides.train.half_weights_save_dir)}`
    }

    throw new Error(`未知的训练步骤：${step.id}`)
  }

  return { steps: planSteps(options), run }
}

/** Quick check that the folder can actually be trained on. */
export async function preflight(root, folder) {
  const checked = checkRoot(root)
  if (!checked.ok) return { ok: false, message: checked.reason, files: 0, bytes: 0 }
  if (typeof folder !== 'string' || folder.trim() === '') {
    return { ok: false, message: '请填写放音频的文件夹', files: 0, bytes: 0 }
  }
  const files = await listAudioFiles(folder.trim())
  let bytes = 0
  for (const file of files) {
    const stat = await fs.stat(file).catch(() => null)
    if (stat) bytes += stat.size
  }
  return {
    ok: files.length > 0,
    message: files.length > 0 ? `找到 ${files.length} 个音频文件` : '该文件夹里没有音频文件',
    files: files.length,
    bytes,
  }
}
