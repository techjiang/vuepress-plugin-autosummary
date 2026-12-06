import assert from 'node:assert/strict'
import http from 'node:http'
import autoSummaryPlugin from '../dist/index.js'

let checks = 0

function check(condition, message) {
  assert.ok(condition, message)
  checks += 1
}

function makePage(path, content, frontmatter = {}) {
  return {
    path,
    filePathRelative: path.replace(/^\//, ''),
    filePath: null,
    content,
    frontmatter,
    data: { path, title: '', lang: 'zh-CN', frontmatter },
  }
}

async function withCapturedConsole(fn) {
  const logs = []
  const warns = []
  const originalLog = console.log
  const originalWarn = console.warn

  console.log = (...args) => logs.push(args.join(' '))
  console.warn = (...args) => warns.push(args.join(' '))

  try {
    await fn()
  } finally {
    console.log = originalLog
    console.warn = originalWarn
  }

  return { logs, warns }
}

const article = [
  '# VuePress 摘要插件',
  '插件在构建期生成摘要，不需要浏览器环境。',
  '## 本地策略',
  '解析标题层级与各节首句，输出结构化导读。',
  '- 标题权重高',
  '- 列表项补充细节',
  '```ts',
  'const summary = generate()',
  '```',
  '## AI 策略',
  '可选调用大模型接口，失败时回退本地策略。',
].join('\n')

// 1. 本地策略：写入 summary、description、head，并遵守 length。
{
  const { logs } = await withCapturedConsole(async () => {
    const plugin = autoSummaryPlugin({ length: 120 })
    const page = makePage('/local', article)

    await plugin.extendsPage(page)
    plugin.onGenerated()

    check(Boolean(page.data.summary), '本地策略应生成 summary')
    check(page.data.summary.length <= 120, '摘要不应超过 length')
    check(page.data.summary.includes('VuePress 摘要插件'), '摘要应包含标题')
    check(page.data.summary.includes('ts'), '摘要应包含代码语言分布')
    check(page.data.frontmatter.description === page.data.summary, 'description 应与摘要一致')

    const tags = page.data.frontmatter.head
    check(tags.some((tag) => tag[1]?.name === 'description'), '应注入 meta description')
    check(tags.some((tag) => tag[1]?.property === 'og:description'), '应注入 og:description')
  })

  check(logs.some((line) => line.includes('共处理篇数：1')), '应输出构建统计')
}

// 2. 手动分隔符优先。
{
  await withCapturedConsole(async () => {
    const plugin = autoSummaryPlugin({})
    const page = makePage('/manual', '这是手动摘要。\n\n<!-- more -->\n\n正文其余部分。')

    await plugin.extendsPage(page)
    check(page.data.summary === '这是手动摘要。', '分隔符前内容应作为摘要')
  })
}

// 3. 内容过短跳过，并输出中文路径提示。
{
  const { warns } = await withCapturedConsole(async () => {
    const plugin = autoSummaryPlugin({})
    const page = makePage('/short', '太短')
    await plugin.extendsPage(page)
    check(page.data.summary === undefined, '过短页面不应写入 summary')
  })

  check(warns.some((line) => line.includes('short') && line.includes('跳过')), '跳过提示应包含路径')
}

// 4. 已有 description 默认跳过，overwrite=true 时覆盖。
{
  const { warns } = await withCapturedConsole(async () => {
    const skipped = makePage('/existing', article, { description: '人工描述' })
    await autoSummaryPlugin({}).extendsPage(skipped)
    check(skipped.data.summary === undefined, '已有 description 默认应跳过')

    const overwritten = makePage('/overwrite', article, { description: '旧描述' })
    await autoSummaryPlugin({ overwrite: true }).extendsPage(overwritten)
    check(Boolean(overwritten.data.summary), 'overwrite=true 应生成摘要')
    check(overwritten.data.frontmatter.description !== '旧描述', 'overwrite=true 应覆盖 description')
  })

  check(warns.some((line) => line.includes('overwrite=false')), '跳过原因应明确')
}

// 5. filter 与 insertToHead。
{
  const { warns } = await withCapturedConsole(async () => {
    const filtered = makePage('/skip', article)
    await autoSummaryPlugin({ filter: (page) => !page.path.startsWith('/skip') }).extendsPage(filtered)
    check(filtered.data.summary === undefined, 'filter 排除的页面不应处理')

    const noHead = makePage('/no-head', article)
    await autoSummaryPlugin({ insertToHead: false }).extendsPage(noHead)
    check(Boolean(noHead.data.summary), 'insertToHead=false 仍应写入 summary')
    check(noHead.data.frontmatter.head === undefined, 'insertToHead=false 不应注入 head')
  })

  check(warns.some((line) => line.includes('filter')), 'filter 排除应输出提示')
}

// 6. minLength 可配置。
{
  const { warns } = await withCapturedConsole(async () => {
    const text = '这是一段用于测试阈值的短文内容。'
    check(text.length < 40, '测试文本应短于默认阈值')

    const skipped = makePage('/default-threshold', text)
    await autoSummaryPlugin({}).extendsPage(skipped)
    check(skipped.data.summary === undefined, '默认阈值下应跳过')

    const accepted = makePage('/custom-threshold', text)
    await autoSummaryPlugin({ minLength: 10 }).extendsPage(accepted)
    check(Boolean(accepted.data.summary), '自定义阈值下应生成摘要')
  })

  check(warns.some((line) => line.includes('少于 40 字')), '默认阈值提示应为 40 字')
}

// 7. AI 策略调用成功，且不把 apiKey 写入页面数据。
{
  const secret = 'sk-test-do-not-leak'
  const request = {}
  const server = http.createServer((req, res) => {
    request.authorization = req.headers.authorization
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      request.payload = JSON.parse(body)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: '模型生成的导读摘要。' } }] }))
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

  try {
    const port = server.address().port
    await withCapturedConsole(async () => {
      const plugin = autoSummaryPlugin({
        strategy: 'ai',
        api: `http://127.0.0.1:${port}/v1/chat/completions`,
        apiKey: secret,
        model: 'test-model',
      })
      const page = makePage('/ai', article, {
        head: [['meta', { name: 'description', content: '旧描述' }]],
      })

      await plugin.extendsPage(page)

      check(page.data.summary === '模型生成的导读摘要。', 'AI 文本应作为摘要')
      check(request.authorization === `Bearer ${secret}`, '请求应携带 Bearer 密钥')
      check(request.payload.model === 'test-model', '请求应携带模型名称')
      check(!JSON.stringify(page.data).includes(secret), 'apiKey 不应写入 page.data')
      check(page.data.frontmatter.head.filter((tag) => tag[1]?.name === 'description').length === 1, 'description meta 应去重')
    })
  } finally {
    server.close()
  }
}

// 8. AI 配置不完整时自动回退本地策略。
{
  const { warns } = await withCapturedConsole(async () => {
    const plugin = autoSummaryPlugin({ strategy: 'ai', apiKey: 'x' })
    const page = makePage('/ai-fallback', article)
    await plugin.extendsPage(page)
    check(Boolean(page.data.summary), 'AI 配置不完整时仍应生成摘要')
    check(page.data.summary.includes('VuePress 摘要插件'), '回退摘要应来自本地策略')
  })

  check(warns.some((line) => line.includes('自动回退 local')), '应提示 AI 回退')
}

console.log(`AutoSummary tests passed: ${checks} checks`)
