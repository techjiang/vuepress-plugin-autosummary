import { defineUserConfig } from 'vuepress'
// 实际项目中请改为：import autoSummaryPlugin from 'plugin-autosummary'
import autoSummaryPlugin from '../../src/index.js'

export default defineUserConfig({
  lang: 'zh-CN',
  title: 'AutoSummary 示例站点',
  description: '站点级默认描述，页面摘要会覆盖它',
  plugins: [
    autoSummaryPlugin({
      length: 120,
      separator: '<!-- more -->',
      overwrite: false,
      insertToHead: true,
      strategy: 'local',
      filter: (page) => !page.path.startsWith('/404'),
    }),

    // AI 策略示例（与上面的 local 实例二选一，避免重复配置）：
    // autoSummaryPlugin({
    //   strategy: 'ai',
    //   api: 'https://api.example.com/v1/chat/completions',
    //   apiKey: process.env.OPENAI_API_KEY,
    //   model: 'gpt-4o-mini',
    //   prompt: '请用中文写一段约 {length} 字的导读摘要，只输出摘要正文。',
    // }),
  ],
})
