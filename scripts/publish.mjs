import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const packagePath = resolve(root, 'package.json')
const originalPackage = readFileSync(packagePath, 'utf8')
const names = process.argv.slice(2)
const token = process.env.NPM_TOKEN
const npmCliPath = process.env.npm_execpath
const useNpmCli = Boolean(npmCliPath && npmCliPath.endsWith('.js'))

if (!names.length) {
  console.error('用法：NPM_TOKEN=xxx node scripts/publish.mjs <包名...>')
  process.exit(1)
}

if (!token) {
  console.error('缺少 NPM_TOKEN 环境变量。')
  process.exit(1)
}

let exitCode = 0

try {
  for (const name of names) {
    const pkg = JSON.parse(originalPackage)
    pkg.name = name
    writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')

    console.log(`正在发布 ${name}@${pkg.version} ...`)
    const npmCommand = useNpmCli
      ? process.execPath
      : (process.platform === 'win32' ? 'npm.cmd' : 'npm')
    const result = spawnSync(
      npmCommand,
      [
        ...(useNpmCli ? [npmCliPath] : []),
        'publish',
        '--access',
        'public',
        '--registry',
        'https://registry.npmjs.org',
        `--//registry.npmjs.org/:_authToken=${token}`,
      ],
      {
        cwd: root,
        stdio: 'inherit',
        // 通过 npm run 调用时使用 npm-cli.js，无需 shell；直接运行脚本时兼容 Windows。
        shell: !useNpmCli && process.platform === 'win32',
      },
    )

    if (result.error) {
      console.error(`发布 ${name} 失败：${result.error.message}`)
      exitCode = 1
      break
    }

    if (result.status !== 0) {
      exitCode = result.status ?? 1
      break
    }

    console.log(`${name}@${pkg.version} 发布完成。`)
  }
} finally {
  // 无论成功或失败，都恢复仓库中的正式包名。
  writeFileSync(packagePath, originalPackage, 'utf8')
}

process.exitCode = exitCode
