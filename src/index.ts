import type {
  HeadConfig,
  Page,
  PageData,
  Plugin,
} from 'vuepress/core'
import { isAiConfigured, generateAiSummary } from './ai.js'
import {
  extractLocalSummary,
  extractPlainText,
  fitSummary,
  getManualSummary,
  isTextTooShort,
} from './extract.js'
import type {
  AutoSummaryOptions,
  AutoSummaryStats,
  RequiredAutoSummaryOptions,
} from './types.js'

/** 默认配置。所有接口调用都发生在 Node 端构建期。 */
const DEFAULT_OPTIONS: RequiredAutoSummaryOptions = {
  length: 120,
  minLength: 40,
  separator: '<!-- more -->',
  overwrite: false,
  insertToHead: true,
  strategy: 'local',
}

/** 创建一份独立的统计数据，避免多次使用插件时互相污染。 */
function createStats(): AutoSummaryStats {
  return {
    total: 0,
    written: 0,
    manual: 0,
    generated: 0,
    tooShort: 0,
    existingDescription: 0,
    filtered: 0,
    aiFallback: 0,
  }
}

/** 补齐默认值，并对非法 strategy 做容错。 */
function resolveOptions(options: AutoSummaryOptions): RequiredAutoSummaryOptions {
  if (
    options.strategy
    && options.strategy !== 'local'
    && options.strategy !== 'ai'
  ) {
    console.warn(
      `[AutoSummary] 未知 strategy：${String(options.strategy)}，已回退为 local。`,
    )
  }

  const length = Number.isFinite(options.length)
    ? Math.max(1, Math.floor(options.length!))
    : DEFAULT_OPTIONS.length
  const minLength = Number.isFinite(options.minLength)
    ? Math.max(1, Math.floor(options.minLength!))
    : DEFAULT_OPTIONS.minLength

  const resolved: RequiredAutoSummaryOptions = {
    ...DEFAULT_OPTIONS,
    ...options,
    length,
    minLength,
    strategy: options.strategy === 'ai' ? 'ai' : 'local',
  }

  // AI 策略缺少 api / apiKey / model 中任意一项时，静默回退本地策略。
  if (resolved.strategy === 'ai' && !isAiConfigured(resolved)) {
    console.warn(
      '[AutoSummary] ai 策略缺少 api / apiKey / model，已自动回退 local 策略。',
    )
    resolved.strategy = 'local'
  }

  return resolved
}

/** 获取用于日志的页面路径。 */
function pageLabel(page: Page): string {
  return page.filePathRelative || page.filePath || page.path || '<未知页面>'
}

/** 统一输出中文跳过提示，并带上文件路径。 */
function logSkip(page: Page, reason: string): void {
  console.warn(`[AutoSummary] 跳过 ${pageLabel(page)}：${reason}`)
}

/** 判断页面是否已有非空 description。 */
function hasExistingDescription(page: Page): boolean {
  const frontmatter = page.frontmatter as Record<string, unknown>
  const dataFrontmatter = page.data.frontmatter as Record<string, unknown>

  return [frontmatter.description, dataFrontmatter.description].some(
    (value) => typeof value === 'string' && value.trim().length > 0,
  )
}

/** 判断是否为需要替换的 description meta。 */
function isTargetMeta(
  tag: HeadConfig,
  attribute: 'name' | 'property',
  value: string,
): boolean {
  if (!Array.isArray(tag) || tag[0] !== 'meta') return false

  const attrs = tag[1] as Record<string, boolean | string> | undefined
  return attrs?.[attribute] === value
}

/** 写入 description / og:description，并移除页面内已有的同名标签。 */
function upsertHead(page: Page, summary: string): void {
  const frontmatter = page.frontmatter as Record<string, unknown>
  const currentHead = Array.isArray(frontmatter.head)
    ? (frontmatter.head as HeadConfig[])
    : []

  const nextHead = currentHead.filter(
    (tag) => !isTargetMeta(tag, 'name', 'description')
      && !isTargetMeta(tag, 'property', 'og:description'),
  )

  nextHead.push(
    ['meta', { name: 'description', content: summary }],
    ['meta', { property: 'og:description', content: summary }],
  )

  frontmatter.head = nextHead

  // page.data 是客户端真正读取的对象；同步一份避免主题拿到旧的 frontmatter。
  const data = page.data as PageData & { summary?: string }
  const dataFrontmatter = data.frontmatter as Record<string, unknown>
  dataFrontmatter.head = nextHead
}

/** 把摘要写入 page.data、frontmatter.description 与 head。 */
function writeSummary(page: Page, summary: string, insertToHead: boolean): void {
  const data = page.data as PageData & { summary?: string }
  data.summary = summary

  const frontmatter = page.frontmatter as Record<string, unknown>
  frontmatter.description = summary

  const dataFrontmatter = data.frontmatter as Record<string, unknown>
  dataFrontmatter.description = summary

  if (insertToHead) upsertHead(page, summary)
}

/** 处理单个页面。 */
async function processPage(
  page: Page,
  options: RequiredAutoSummaryOptions,
  stats: AutoSummaryStats,
): Promise<void> {
  // 1. 页面过滤。
  if (options.filter) {
    let allowed = false
    try {
      allowed = options.filter(page) !== false
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`[AutoSummary] filter 执行失败，已跳过该页面：${message}`)
    }

    if (!allowed) {
      stats.filtered += 1
      logSkip(page, '被 filter 配置排除')
      return
    }
  }

  // 2. 已有 description 时默认跳过，避免覆盖人工撰写的 SEO 文案。
  if (hasExistingDescription(page) && !options.overwrite) {
    stats.existingDescription += 1
    logSkip(page, '已存在 description，且 overwrite=false')
    return
  }

  const content = typeof page.content === 'string' ? page.content : ''

  // 3. 优先使用手动分隔符之前的正文。
  const manual = getManualSummary(content, options.separator)
  let summary: string

  if (manual !== null) {
    if (!manual) {
      stats.tooShort += 1
      logSkip(page, '手动摘要分隔符之前没有可用正文')
      return
    }

    summary = fitSummary(manual, options.length)
    stats.manual += 1
  } else {
    // 4. 自动摘要前先判断正文长度，太短的文章不生成。
    const plainText = extractPlainText(content)
    if (isTextTooShort(plainText, options.minLength)) {
      stats.tooShort += 1
      logSkip(
        page,
        `正文仅 ${plainText.length} 字，少于 ${options.minLength} 字`,
      )
      return
    }

    if (options.strategy === 'ai') {
      const aiSummary = await generateAiSummary(content, options)
      if (aiSummary) {
        summary = fitSummary(aiSummary, options.length)
      } else {
        // 接口缺失或调用失败都会走到这里，保证站点构建不被外部服务阻塞。
        stats.aiFallback += 1
        summary = extractLocalSummary(content, options.length)
      }
    } else {
      summary = extractLocalSummary(content, options.length)
    }

    stats.generated += 1
  }

  // 5. 写入页面数据与 SEO 元信息。
  writeSummary(page, summary, options.insertToHead)
  stats.written += 1
}

/** 构建结束后在终端打印统计。 */
function printStats(stats: AutoSummaryStats): void {
  const lines = [
    '',
    '[AutoSummary] 构建期摘要统计',
    `  共处理篇数：${stats.total}`,
    `  使用手动摘要：${stats.manual}`,
    `  自动生成：${stats.generated}`,
    `  因内容过短跳过：${stats.tooShort}`,
    `  已有 description 跳过：${stats.existingDescription}`,
    `  被 filter 排除：${stats.filtered}`,
  ]

  if (stats.aiFallback > 0) {
    lines.push(`  AI 回退本地：${stats.aiFallback}`)
  }

  lines.push(`  实际写入 page.data.summary：${stats.written}`, '')

  console.log(lines.join('\n'))
}

/**
 * AutoSummary 插件入口。
 *
 * 只返回 VuePress Node 端插件对象，不注册任何客户端配置，
 * 因此 apiKey 不会出现在浏览器产物中。
 */
export const autoSummaryPlugin = (options: AutoSummaryOptions = {}): Plugin => {
  const resolvedOptions = resolveOptions(options)
  const stats = createStats()

  return {
    name: 'plugin-autosummary',
    multiple: false,

    extendsPage: async (page) => {
      stats.total += 1
      await processPage(page, resolvedOptions, stats)
    },

    onGenerated: () => {
      printStats(stats)
    },
  }
}

export default autoSummaryPlugin

export type {
  AutoSummaryOptions,
  PageDataWithSummary,
  SummarySource,
  SummaryStrategy,
} from './types.js'
