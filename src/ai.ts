import { normalizeText } from './extract.js'
import type { RequiredAutoSummaryOptions } from './types.js'

// 注意：本文件只会被插件的 Node 入口引入。
// 不要从任何客户端组件中 import 本模块，否则 apiKey 可能被打进浏览器产物。

/** 默认接口超时时间。 */
const DEFAULT_TIMEOUT_MS = 30_000

/** 默认发送给模型的最大正文字符数，避免单次请求过大。 */
const DEFAULT_MAX_INPUT_CHARS = 12_000

/** 默认提示词，{length} 会被替换成配置的目标字数。 */
const DEFAULT_PROMPT = `请为以下 Markdown 文章生成一段中文导读摘要，约 {length} 字。要求：只输出摘要正文；概括文章主题、核心结论和主要内容；不要输出“摘要：”等前缀，不要使用 Markdown 或 HTML。`

/** 判断 AI 接口三要素是否齐全。 */
export function isAiConfigured(options: RequiredAutoSummaryOptions): boolean {
  return Boolean(options.api && options.apiKey && options.model)
}

/** 递归提取模型返回中的文本字段，兼容常见 OpenAI 兼容接口。 */
function readText(value: unknown): string {
  if (typeof value === 'string') return value.trim()

  if (Array.isArray(value)) {
    return value
      .map((item) => readText(item))
      .filter(Boolean)
      .join('\n')
      .trim()
  }

  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['text', 'content', 'value', 'message']) {
      const text = readText(record[key])
      if (text) return text
    }
  }

  return ''
}

/** 从响应体中读取摘要文本。 */
function pickAiText(data: unknown): string {
  if (!data || typeof data !== 'object') return ''

  const record = data as Record<string, unknown>
  const choices = record.choices

  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0]
    const text = readText(first)
    if (text) return text
  }

  for (const key of ['summary', 'response', 'output', 'content', 'text']) {
    const text = readText(record[key])
    if (text) return text
  }

  return ''
}

/** 截断正文，保护大文章不超出接口预算。 */
function truncateInput(content: string): string {
  const chars = Array.from(content)
  if (chars.length <= DEFAULT_MAX_INPUT_CHARS) return content
  return `${chars.slice(0, DEFAULT_MAX_INPUT_CHARS).join('')}\n\n[正文已截断]`
}

/** 脱敏错误信息，绝不将 apiKey 原样输出到终端。 */
function sanitizeError(message: string, options: RequiredAutoSummaryOptions): string {
  let result = message

  if (options.apiKey) result = result.split(options.apiKey).join('***')
  if (options.api) result = result.split(options.api).join('[API]')

  return result
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer ***')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
}

/**
 * 在 Node 端构建期调用大模型接口生成摘要。
 * 配置不完整或请求失败时返回 null，由调用方回退本地策略。
 */
export async function generateAiSummary(
  content: string,
  options: RequiredAutoSummaryOptions,
): Promise<string | null> {
  if (!isAiConfigured(options)) return null

  const prompt = (options.prompt ?? DEFAULT_PROMPT).replaceAll(
    '{length}',
    String(options.length),
  )
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS)

  try {
    const response = await fetch(options.api!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({
        model: options.model,
        stream: false,
        temperature: 0.2,
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: truncateInput(content) },
        ],
      }),
      signal: controller.signal,
    })

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`)
    }

    const data: unknown = await response.json()
    const summary = normalizeText(pickAiText(data))
    return summary || null
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error)
    console.warn(
      `[AutoSummary] AI 摘要调用失败，已回退本地策略：${sanitizeError(rawMessage, options)}`,
    )
    return null
  } finally {
    clearTimeout(timer)
  }
}
