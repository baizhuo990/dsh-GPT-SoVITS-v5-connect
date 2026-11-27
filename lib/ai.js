/**
 * AI helpers for the panel: the model does the tedious parts of the workflow.
 *
 * Three small jobs live here: turning a rough idea into text that reads well when
 * spoken, choosing sensible training settings from the audio a user dropped in,
 * and repairing the obvious mistakes of the offline ASR pass.  Everything uses the
 * Host `llm` service with the user's currently selected chat model, so no API key
 * of its own is needed and nothing leaves the machine beyond the normal model call.
 */

const MAX_TRANSCRIPT_CHARS = 6000

/** Pull the first JSON object/array out of a possibly chatty model reply. */
export function extractJson(text) {
  const source = String(text ?? '').trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(source)
  const body = fenced ? fenced[1] : source
  const start = body.search(/[[{]/)
  if (start < 0) {
    const snippet = source.slice(0, 160).replace(/\s+/g, ' ')
    throw Object.assign(new Error(`模型没有返回 JSON：${snippet || '(空回复)'}`), { code: 'AI_BAD_JSON' })
  }
  const opener = body[start]
  const closer = opener === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < body.length; index += 1) {
    const char = body[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === opener) depth += 1
    else if (char === closer) {
      depth -= 1
      if (depth === 0) return JSON.parse(body.slice(start, index + 1))
    }
  }
  throw Object.assign(new Error('模型返回的 JSON 不完整'), { code: 'AI_BAD_JSON' })
}

/** Thin wrapper over the Host LLM service with one retry for message shape. */
export function createAi(ctx) {
  const run = async ({ system, prompt, maxTokens = 1200, temperature = 0.4 }) => {
    const llm = ctx.get('llm')
    if (!llm || typeof llm.stream !== 'function') {
      throw Object.assign(new Error('当前没有可用的模型服务'), { code: 'AI_UNAVAILABLE' })
    }
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
    if (!selection?.provider || !selection?.model) {
      throw Object.assign(new Error('还没有选择默认模型'), { code: 'AI_NO_MODEL' })
    }

    const call = async (content) => {
      const chunks = llm.stream({
        provider: selection.provider,
        model: selection.model,
        system,
        messages: [{ role: 'user', content }],
        temperature,
        maxTokens,
      })
      let text = ''
      let failure = null
      for await (const chunk of chunks) {
        if (chunk.type === 'text-delta') text += chunk.text
        else if (chunk.type === 'finish' && chunk.reason?.kind === 'error') {
          failure = chunk.reason.failure
        }
      }
      if (failure) throw Object.assign(new Error(failure.message || '模型调用失败'), { code: 'AI_FAILED' })
      return text
    }

    try {
      return await call([{ type: 'text', text: prompt }])
    } catch (error) {
      if (typeof error?.code === 'string' && error.code.startsWith('AI_')) throw error
      // Older adapters accept a bare string instead of content blocks.
      return await call(prompt)
    }
  }

  /**
   * Ask for JSON, and give the model exactly one more chance when it answers
   * with prose (reasoning-heavy models sometimes spend the whole budget before
   * emitting the object).  The retry raises the budget as well.
   */
  const runJson = async (options) => {
    const first = await run(options)
    try {
      return extractJson(first)
    } catch (error) {
      if (error?.code !== 'AI_BAD_JSON') throw error
      const retry = await run({
        ...options,
        prompt:
          options.prompt +
          '\n\n上一次的回复不是合法 JSON。这次请直接从 { 或 [ 开始输出，不要任何解释、不要代码围栏。',
        maxTokens: Math.max(1200, (options.maxTokens ?? 1200) * 2),
      })
      return extractJson(retry)
    }
  }

  return {
    /** Rewrite a draft into text that sounds natural when read aloud. */
    async speakable(raw, { language = 'zh', style = '' } = {}) {
      const text = String(raw ?? '').trim()
      if (text === '') throw Object.assign(new Error('请先输入要配音的文字'), { code: 'AI_EMPTY' })
      const reply = await run({
        system:
          '你是一名配音文案编辑。你的输出会直接交给语音合成模型朗读，因此只返回可以朗读的正文：' +
          '不要标题、不要解释、不要 markdown、不要表情符号、不要括号里的舞台说明。',
        prompt:
          `请把下面这段文字改写成适合${language === 'zh' ? '中文' : language}朗读的口语稿。\n` +
          '要求：保留原意与信息点；句子不要过长，用自然标点断句；数字与英文缩写改成好读的写法；' +
          '不要新增原文没有的事实。\n' +
          (style ? `语气风格：${style}。\n` : '') +
          `\n原文：\n${text}`,
        maxTokens: 1600,
        temperature: 0.5,
      })
      return reply.trim()
    },

    /** Suggest training settings from what the folder actually contains. */
    async planTraining({ folder, files, bytes, versions, hint = '' }) {
      const json = await runJson({
        system: '你是一个语音克隆训练助手，只输出 JSON，不要解释。',
        prompt:
          '我在用 GPT-SoVITS 训练一个语音模型。请根据素材情况给出训练参数。\n' +
          `素材文件夹：${folder}\n音频文件数：${files}\n总大小：${(bytes / 1024 / 1024).toFixed(1)} MB\n` +
          `可选版本：${versions.join('、')}\n` +
          (hint ? `补充说明：${hint}\n` : '') +
          '\n请只返回这个 JSON：\n' +
          '{"expName":"中文或英文模型名，不含标点","version":"从可选版本里挑一个","asrLanguage":"zh|ja|en|ko|yue",' +
          '"sovitsEpochs":整数,"sovitsBatchSize":整数,"gptEpochs":整数,"gptBatchSize":整数,"notes":"一句话建议"}',
        maxTokens: 900,
        temperature: 0.2,
      })
      return {
        expName: typeof json.expName === 'string' ? json.expName : '',
        version: typeof json.version === 'string' ? json.version : 'v2',
        asrLanguage: typeof json.asrLanguage === 'string' ? json.asrLanguage : 'zh',
        sovitsEpochs: Number(json.sovitsEpochs) || undefined,
        sovitsBatchSize: Number(json.sovitsBatchSize) || undefined,
        gptEpochs: Number(json.gptEpochs) || undefined,
        gptBatchSize: Number(json.gptBatchSize) || undefined,
        notes: typeof json.notes === 'string' ? json.notes : '',
      }
    },

    /**
     * Repair obvious ASR mistakes in a transcript list.
     *
     * Only the text column is touched: the audio path must stay byte-identical or
     * the labels stop matching the sliced wav files.
     */
    async repairTranscript(rows, { language = 'zh' } = {}) {
      const batch = []
      let budget = 0
      for (const row of rows) {
        if (budget + row.text.length > MAX_TRANSCRIPT_CHARS) break
        budget += row.text.length
        batch.push(row)
      }
      if (batch.length === 0) return rows
      const fixed = await runJson({
        system: '你是语音数据标注员，只输出 JSON 数组，不要解释。',
        prompt:
          '下面是语音识别得到的标注文本，可能有同音字、专有名词或标点错误。' +
          `请只做必要修正（同音字、明显错词、补标点），不要改写句式、不要扩写、不要删除信息。语言：${language}。\n` +
          '返回 JSON 数组，每项 {"i":序号,"text":"修正后文本"}，序号从 0 开始，必须覆盖每一项。\n\n' +
          batch.map((row, index) => `${index}. ${row.text}`).join('\n'),
        maxTokens: 2400,
        temperature: 0.2,
      })
      const out = rows.map((row) => ({ ...row }))
      if (Array.isArray(fixed)) {
        for (const item of fixed) {
          const index = Number(item?.i)
          if (!Number.isInteger(index) || index < 0 || index >= out.length) continue
          if (typeof item.text === 'string' && item.text.trim() !== '') out[index].text = item.text.trim()
        }
      }
      return out
    },
  }
}
