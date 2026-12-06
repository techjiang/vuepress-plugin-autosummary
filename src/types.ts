import type { Page, PageData } from 'vuepress/core'

/** 摘要生成策略。 */
export type SummaryStrategy = 'local' | 'ai'

/** 摘要来源，仅用于内部统计。 */
export type SummarySource = 'manual' | 'local' | 'ai'

/**
 * 插件配置。
 * apiKey 只会在 Node 端构建期使用，不会写入 page.data 或客户端产物。
 */
export interface AutoSummaryOptions {
  /** 摘要目标字数，默认 120。 */
  length?: number
  /** 正文低于该字数时跳过自动摘要，默认 40；手动摘要不受影响。 */
  minLength?: number
  /** 手动摘要分隔符，默认 `<!-- more -->`；传空字符串可关闭。 */
  separator?: string
  /** 页面已有 frontmatter.description 时是否覆盖，默认 false。 */
  overwrite?: boolean
  /** 页面过滤函数，返回 false 的页面不处理。 */
  filter?: (page: Page) => boolean
  /** 是否向页面 head 写入 description / og:description，默认 true。 */
  insertToHead?: boolean
  /** 摘要策略，默认 local；配置为 ai 但接口参数不完整时自动回退 local。 */
  strategy?: SummaryStrategy
  /** OpenAI 兼容的聊天接口地址。 */
  api?: string
  /** 接口密钥，仅在 Node 端使用。 */
  apiKey?: string
  /** 模型名称。 */
  model?: string
  /** 自定义提示词，可用 `{length}` 占位符。 */
  prompt?: string
}

/** 完成默认值补齐后的配置。 */
export interface RequiredAutoSummaryOptions {
  length: number
  minLength: number
  separator: string
  overwrite: boolean
  filter?: (page: Page) => boolean
  insertToHead: boolean
  strategy: SummaryStrategy
  api?: string
  apiKey?: string
  model?: string
  prompt?: string
}

/** 本地抽取出的 Markdown 结构信息。 */
export interface ExtractedMarkdown {
  /** 去除 Markdown 标记后的正文，用于判断内容长度。 */
  plainText: string
  /** 一级标题，若没有则取首句。 */
  title: string
  /** 标题层级及各节首句。 */
  sections: Array<{
    level: number
    title: string
    firstSentence: string
  }>
  /** 列表项文本。 */
  listItems: string[]
  /** 按出现次数降序排列的代码块语言。 */
  codeLanguages: string[]
  /** 代码块语言计数。 */
  codeLanguageCounts: Record<string, number>
}

/** 参与权重排序的候选片段。 */
export interface CandidateSegment {
  text: string
  weight: number
  kind: 'title' | 'section' | 'sentence' | 'list' | 'code'
}

/** 最终摘要结果。 */
export interface SummaryResult {
  summary: string
  source: SummarySource
}

/** 客户端 usePageData() 读取 summary 时可用的类型。 */
export type PageDataWithSummary = PageData & { summary?: string }

/** 构建结束时的统计信息。 */
export interface AutoSummaryStats {
  /** 进入插件的页面总数。 */
  total: number
  /** 实际写入 summary 的页面数。 */
  written: number
  /** 使用手动分隔符的页面数。 */
  manual: number
  /** 自动生成的页面数（本地 + AI）。 */
  generated: number
  /** 因正文过短跳过的页面数。 */
  tooShort: number
  /** 因已有 description 跳过的页面数。 */
  existingDescription: number
  /** 被 filter 排除的页面数。 */
  filtered: number
  /** AI 调用失败后回退本地策略的页面数。 */
  aiFallback: number
}
