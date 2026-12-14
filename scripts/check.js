import { readdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

for (const dir of ['server', 'public', 'scripts', 'test']) {
  for (const file of readdirSync(dir).filter(file => file.endsWith('.js'))) {
    const path = join(dir, file)
    execFileSync(process.execPath, ['--check', path], { stdio: 'inherit' })
    const source = readFileSync(path, 'utf8')
    if (/[ \t]+$/m.test(source)) throw new Error(`Trailing whitespace in ${path}`)
    if (dir === 'public' && /\b(localStorage|sessionStorage|indexedDB|innerHTML|console)\b/.test(source)) {
      throw new Error(`Keep the browser demo ephemeral and render only safe text in ${path}`)
    }
  }
}
