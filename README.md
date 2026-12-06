# plugin-autosummary

VuePress 2 插件：在构建期自动生成文章摘要、结构化导读与 SEO description。默认使用纯本地抽取策略，不依赖任何外部服务；可选 OpenAI 兼容接口，所有网络调用都发生在 Node 端构建期，`apiKey` 不会进入客户端产物。

同时发布为 [`autosummary`](https://www.npmjs.com/package/autosummary) 与 [`plugin-autosummary`](https://www.npmjs.com/package/plugin-autosummary)，两者 API 一致。

## 特性

- `extendsPage` 构建期处理，零客户端运行时开销。
- 手动分隔符 `<!-- more -->` 优先，适合人工精修摘要。
- 本地结构化抽取：标题层级、各节首句、列表项、代码块语言分布按权重组合。
- 可选 AI 摘要：接口配置不完整或请求失败时自动回退本地策略。
- 写入 `page.data.summary`，客户端通过 `usePageData()` 直接读取。
- 自动同步 `frontmatter.description`，并注入 `description` / `og:description`。
- 已有 `description` 默认跳过，`overwrite: true` 可显式覆盖。
- 构建结束输出中文统计，并对跳过页面给出中文原因与文件路径。
- 符合 VuePress 2 的 ESM + TypeScript + peerDependencies 规范。

## 目录结构

```text
vuepress-plugin-autosummary/
├─ package.json
├─ tsconfig.json
├─ tsup.config.ts
├─ .gitignore
├─ LICENSE
├─ README.md
├─ src/
│  ├─ index.ts          # 插件入口：extendsPage / onGenerated / SEO head 写入
│  ├─ extract.ts        # 本地抽取与手动分隔符
│  ├─ ai.ts             # Node 端模型接口调用与失败回退
│  └─ types.ts          # 配置、统计与客户端读取类型声明
├─ scripts/
│  └─ publish.mjs       # 双包名发布脚本（失败自动恢复 package.json）
├─ tests/
│  └─ run.mjs           # 回归测试
├─ example/
│  └─ .vuepress/
│     └─ config.ts      # VuePress 配置示例
└─ dist/                # tsup 构建产物
   ├─ index.js
   ├─ index.js.map
   └─ index.d.ts
```

## 安装

```bash
npm install plugin-autosummary
# 或使用兼容别名
npm install autosummary
```

要求 Node.js 18+，VuePress 2（`>=2.0.0-rc.0 <3`）。

## 使用

在 `.vuepress/config.ts` 中：

```ts
import { defineUserConfig } from 'vuepress'
import autoSummaryPlugin from 'plugin-autosummary'

export default defineUserConfig({
  lang: 'zh-CN',
  title: '我的站点',
  description: '站点级默认描述',
  plugins: [
    autoSummaryPlugin({
      length: 120,
      separator: '<!-- more -->',
      overwrite: false,
      insertToHead: true,
      strategy: 'local',
      filter: (page) => !page.path.startsWith('/404'),
    }),
  ],
})
```

使用 `autosummary` 别名时，只需替换 import：

```ts
import autoSummaryPlugin from 'autosummary'
```

### 手动摘要

文章中放置分隔符后，标记之前的内容会优先成为摘要：

```md
这是人工撰写的摘要。

<!-- more -->

这里是正文其余部分。
```

### 客户端读取

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { usePageData } from 'vuepress/client'
import type { PageDataWithSummary } from 'plugin-autosummary'

const page = usePageData()
const summary = computed(() => (page.value as PageDataWithSummary).summary)
</script>

<template>
  <p v-if="summary">{{ summary }}</p>
</template>
```

### AI 策略

```ts
autoSummaryPlugin({
  strategy: 'ai',
  api: 'https://api.example.com/v1/chat/completions',
  apiKey: process.env.OPENAI_API_KEY,
  model: 'gpt-4o-mini',
  prompt: '请用中文写一段约 {length} 字的导读摘要，只输出摘要正文。',
})
```

接口需兼容 OpenAI Chat Completions 的请求格式。响应支持 `choices[0].message.content`、`choices[0].text`、`output.text`、`summary` 等常见字段。缺少 `api` / `apiKey` / `model` 任一项，或请求失败、超时、返回空文本时，都会回退本地策略，不会影响站点构建。

## 配置项

| 配置 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `length` | `number` | `120` | 摘要目标字数 |
| `separator` | `string` | `<!-- more -->` | 手动摘要分隔符，传空字符串关闭 |
| `overwrite` | `boolean` | `false` | 是否覆盖已有 `frontmatter.description` |
| `filter` | `(page: Page) => boolean` | - | 返回 `false` 的页面不处理 |
| `insertToHead` | `boolean` | `true` | 是否写入 `description` / `og:description` |
| `strategy` | `'local' \| 'ai'` | `'local'` | 摘要策略；AI 不可用时自动回退 local |
| `minLength` | `number` | `40` | 正文低于该字数时跳过自动摘要 |
| `api` | `string` | - | OpenAI 兼容聊天接口地址 |
| `apiKey` | `string` | - | 接口密钥，仅 Node 端使用 |
| `model` | `string` | - | 模型名称 |
| `prompt` | `string` | 内置提示词 | 支持 `{length}` 占位符 |

## 构建统计

构建结束后终端会打印：

```text
[AutoSummary] 构建期摘要统计
  共处理篇数：N
  使用手动摘要：N
  自动生成：N
  因内容过短跳过：N
```

跳过页面会输出中文原因、相对路径或路由路径，例如：

```text
[AutoSummary] 跳过 guide/intro.md：正文仅 12 字，少于 40 字
```

## VuePress Marketplace

所属分区：**站点管理 → SEO**。

投稿时应编辑 `vuepress/marketplace` 仓库的 `config/plugins/manage.json`，将下面条目追加到 `"SEO"` 分组的 `items` 末尾：

```json
{
  "name": "plugin-autosummary",
  "icon": "wrench",
  "tag": "latest",
  "desc": {
    "/": "Generate summaries, structured reading guides and SEO descriptions at build time for VuePress 2.",
    "/zh/": "在构建期为 VuePress 2 文章生成摘要、结构化导读与 SEO description，支持纯本地抽取与可选 AI 接口。"
  },
  "source": "techjiang/vuepress-plugin-autosummary",
  "url": "github.com/techjiang/vuepress-plugin-autosummary"
}
```

PR 正文应包含贡献指南要求的声明：作品是 VuePress 2 插件、开源且使用 MIT 协议、已有详细文档、兼容最新 VuePress 2 并将持续支持、放弃维护时会提交 PR 移除条目。

## 开发

```bash
npm install
npm run verify
```

`npm run verify` 会依次执行类型检查、tsup 构建与回归测试。

## 作者

作者：科技酱

作者描述：同一个世界，同一个互联网！

- 科技酱的技术文档：https://docs.asoe.cn
- GitHub：https://github.com/techjiang/
- 哔哩哔哩：https://space.bilibili.com/1768832152
- 邮箱：official@tech.asoe.cn
- 玲珑：https://forums.asoe.cn/
- QQ群：291974598
- QQ群②：474819022
- QQ群③：631167288

## 许可证

[MIT](./LICENSE) © 科技酱
