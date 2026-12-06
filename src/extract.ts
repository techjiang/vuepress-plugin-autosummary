import type {
  CandidateSegment,
  ExtractedMarkdown,
} from './types.js'

/** 正文字数低于该阈值时视为“内容过短”，跳过自动摘要。 */
export const MIN_SUMMARY_CONTENT_LENGTH = 40

/** 压缩所有空白字符，便于计数与拼接。 */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** 按字节安全的目标字数截断，超长时以省略号结尾。 */
export function fitSummary(text: string, length: number): string {
  const normalized = normalizeText(text)
  const max = Math.max(1, Math.floor(length))
  const chars = Array.from(normalized)

  if (chars.length <= max) return normalized
  if (max === 1) return '…'

  return `${chars.slice(0, max - 1).join('')}…`
}

/** 去掉 VuePress 可能保留下来的 YAML frontmatter。 */
function stripFrontmatter(content: string): string {
  const source = content.replace(/^\uFEFF/, '')
  const match = source.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/)
  return match ? source.slice(match[0].length) : source
}

/** 将行内 Markdown 标记还原为可读文本。 */
function cleanInline(input: string): string {
  return input
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // 图片保留 alt
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // 链接保留文字
    .replace(/`([^`]*)`/g, '$1') // 行内代码
    .replace(/(\*\*|__)(.*?)\1/g, '$2') // 粗体
    .replace(/(\*|_)(.*?)\1/g, '$2') // 斜体
    .replace(/~~(.*?)~~/g, '$1') // 删除线
    .replace(/<[^>]*>/g, '') // HTML 标签
    .replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1') // 转义符
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** 取一段文本中的第一句（同时支持中英文标点）。 */
function splitFirstSentence(text: string): string {
  const normalized = normalizeText(text)
  if (!normalized) return ''

  const match = normalized.match(/^.*?(?:[。！？!?；;]+|\.(?=\s|$))/u)
  return (match?.[0] ?? normalized).trim()
}

/** 给摘要补上中文句号，让导读末尾保持完整。 */
function ensureTerminalPunctuation(text: string): string {
  if (!text) return text
  return /[。！？!?；;…]$/u.test(text) ? text : `${text}。`
}

/**
 * 解析 Markdown 结构：标题层级、各节首句、列表项、代码块语言分布。
 * 全程只做字符串处理，不依赖任何外部服务。
 */
export function extractMarkdown(content: string): ExtractedMarkdown {
  const source = stripFrontmatter(content)
  const lines = source.split(/\r?\n/)

  const bodyParts: string[] = []
  const sections: ExtractedMarkdown['sections'] = []
  const listItems: string[] = []
  const codeLanguageCounts: Record<string, number> = {}

  let inFence = false
  let fenceChar = ''
  let fenceLength = 0
  let currentSection: ExtractedMarkdown['sections'][number] | null = null
  let sectionBuffer: string[] = []

  for (const line of lines) {
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)

    if (inFence) {
      const closing = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/)
      if (
        closing
        && closing[1][0] === fenceChar
        && closing[1].length >= fenceLength
      ) {
        inFence = false
      }
      continue
    }

    if (fenceMatch) {
      inFence = true
      fenceChar = fenceMatch[1][0]
      fenceLength = fenceMatch[1].length
      const language = (fenceMatch[2] ?? '')
        .trim()
        .split(/\s+/)[0]
        ?.replace(/[^\w+#.-]/g, '')
        .toLowerCase()

      if (language) {
        codeLanguageCounts[language] = (codeLanguageCounts[language] ?? 0) + 1
      }
      continue
    }

    const headingMatch = line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (headingMatch) {
      const title = cleanInline(headingMatch[2].replace(/\s+#+\s*$/, ''))
      currentSection = {
        level: headingMatch[1].length,
        title,
        firstSentence: '',
      }
      sections.push(currentSection)
      sectionBuffer = []
      continue
    }

    const listMatch = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)$/)
    if (listMatch) {
      const item = cleanInline(listMatch[1])
      if (item.length >= 2) listItems.push(item)
      continue
    }

    const cleaned = cleanInline(line)
    if (!cleaned) continue

    bodyParts.push(cleaned)

    if (currentSection && !currentSection.firstSentence) {
      sectionBuffer.push(cleaned)
      const joined = sectionBuffer.join(' ')
      if (/[。！？!?；;]|\.(?=\s|$)/u.test(joined) || joined.length >= 160) {
        currentSection.firstSentence = splitFirstSentence(joined)
        sectionBuffer = []
      }
    }
  }

  if (currentSection && !currentSection.firstSentence && sectionBuffer.length) {
    currentSection.firstSentence = splitFirstSentence(sectionBuffer.join(' '))
  }

  const plainText = normalizeText(bodyParts.join(' '))
  const title = sections.find((section) => section.level === 1)?.title
    ?? splitFirstSentence(plainText)
  const codeLanguages = Object.entries(codeLanguageCounts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([language]) => language)

  return {
    plainText,
    title,
    sections,
    listItems,
    codeLanguages,
    codeLanguageCounts,
  }
}

/** 只取正文纯文本，用于过短判断。 */
export function extractPlainText(content: string): string {
  return extractMarkdown(content).plainText
}

/** 读取手动分隔符之前的正文；没有分隔符时返回 null。 */
export function getManualSummary(content: string, separator: string): string | null {
  if (!separator) return null

  const source = stripFrontmatter(content)
  const index = source.indexOf(separator)
  if (index < 0) return null

  return normalizeText(cleanInline(source.slice(0, index)))
}

/** 判断正文是否过短。 */
export function isTextTooShort(
  text: string,
  minLength = MIN_SUMMARY_CONTENT_LENGTH,
): boolean {
  return normalizeText(text).length < Math.max(1, Math.floor(minLength))
}

/** 同文本只保留权重最高的候选片段。 */
function dedupeCandidates(candidates: CandidateSegment[]): CandidateSegment[] {
  const map = new Map<string, CandidateSegment>()

  for (const candidate of candidates) {
    const text = normalizeText(candidate.text)
    if (text.length < 2) continue

    const previous = map.get(text)
    if (!previous || previous.weight < candidate.weight) {
      map.set(text, { ...candidate, text })
    }
  }

  return [...map.values()]
}

/**
 * 按权重挑选片段：权重高的完整保留，低权重片段只有在预算充足时才加入。
 * 只在剩余空间足够时截断最后一个长片段，避免把句子切得支离破碎。
 */
function pickByWeight(
  candidates: CandidateSegment[],
  budget: number,
  limit: number,
): string[] {
  const useful = dedupeCandidates(candidates)
  if (!useful.length || budget <= 0) return []

  const sorted = [...useful].sort((a, b) => b.weight - a.weight)
  const picked: string[] = []
  let used = 0

  for (const candidate of sorted) {
    if (picked.length >= limit || used >= budget) break

    const text = candidate.text.replace(/[。！？!?；;，,]+$/u, '')
    const length = Array.from(text).length
    if (length < 2) continue

    const remaining = budget - used
    let selected = text

    if (length > remaining) {
      // 剩余空间太少就不硬塞，保证导读由完整句子组成。
      if (remaining < 12 || length < remaining + 6) continue
      selected = `${Array.from(text).slice(0, remaining - 1).join('')}…`
    }

    picked.push(selected)
    used += Array.from(selected).length + 1
  }

  return picked
}

/**
 * 默认本地策略：
 * 1. 一级标题 / 首句作为主题；
 * 2. 二三级标题、各节首句、列表项按权重组成导读；
 * 3. 代码块语言分布作为补充说明。
 */
export function extractLocalSummary(content: string, length = 120): string {
  const extracted = extractMarkdown(content)
  const target = Math.max(1, Math.floor(length))
  const intro = splitFirstSentence(extracted.plainText)

  const introCandidates: CandidateSegment[] = intro
    ? [{ text: intro, weight: 5, kind: 'sentence' }]
    : []

  const outlineCandidates: CandidateSegment[] = []

  // 一级标题已经作为“本文围绕《...》”的前缀，不再重复放进导读提纲。
  for (const section of extracted.sections) {
    if (section.title) {
      const weight = section.level <= 2
        ? 3.4
        : Math.max(1.6, 3.4 - (section.level - 2) * 0.4)
      outlineCandidates.push({ text: section.title, weight, kind: 'section' })
    }
    if (section.firstSentence && section.firstSentence !== intro) {
      outlineCandidates.push({
        text: section.firstSentence,
        weight: 4.2,
        kind: 'sentence',
      })
    }
  }

  for (const item of extracted.listItems.slice(0, 10)) {
    if (item !== intro) {
      outlineCandidates.push({ text: item, weight: 1.8, kind: 'list' })
    }
  }

  const evidenceCandidates: CandidateSegment[] = extracted.codeLanguages
    .slice(0, 4)
    .map((language) => ({ text: language, weight: 1.2, kind: 'code' }))

  const introBudget = Math.max(20, Math.floor(target * 0.35))
  const outlineBudget = Math.max(20, Math.floor(target * 0.5))
  const evidenceBudget = Math.max(8, target - introBudget - outlineBudget)

  const introText = pickByWeight(introCandidates, introBudget, 1)[0] ?? ''
  const outline = pickByWeight(outlineCandidates, outlineBudget, 6)
  const evidence = pickByWeight(evidenceCandidates, evidenceBudget, 3)

  const parts: string[] = []
  if (extracted.title) parts.push(`本文围绕《${extracted.title}》`)
  if (introText) parts.push(introText)
  if (outline.length) parts.push(`重点包括：${outline.join('；')}`)
  if (evidence.length) parts.push(`文中结合 ${evidence.join('、')} 代码示例`)

  const summary = ensureTerminalPunctuation(
    parts.join('，').replace(/，{2,}/g, '，').replace(/；{2,}/g, '；'),
  )

  return fitSummary(summary, target)
}
