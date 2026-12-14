import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n')

function excerpt(file, name) {
  const lines = read(file).split('\n')
  const first = lines.findIndex(line => line.startsWith(`function ${name}(`) || line.startsWith(`async function ${name}(`))
  const last = lines.indexOf('}', first + 1)
  if (first < 0 || last < first) throw new Error('Missing function ' + name)
  return { file, first: first + 1, last: last + 1, code: lines.slice(first, last + 1).join('\n') }
}

function onlinePage() {
  const substitutions = [
    ['<html lang="zh-CN">', '<html lang="zh-CN" data-mode="online">'],
    ['用六次本机 HTTP 请求', '用六次 HTTPS 请求'],
    ['本机运行', '在线运行'],
    ['docs/authentication.md', 'docs/online.md'],
    ['6 次真实 HTTP 请求', '6 次真实 HTTPS 请求'],
    ['发送本机请求', '发送请求'],
    ['内存存储', '会话数据库'],
    ['仅供本机学习，实验自动生成临时账号，无需提供真实密码。', '无需登录，实验自动生成临时账号。请勿使用真实密码。'],
  ]
  let html = read('public/index.html')
  for (const [old, replacement] of substitutions) {
    if (!html.includes(old)) throw new Error('Check online wording for ' + old)
    html = html.replace(old, replacement)
  }
  return html
}

export function onlineAssets() {
  const worker = name => excerpt('online/worker.js', name)
  const client = name => excerpt('public/flow.js', name)
  const source = [
    [worker('register'), worker('derive'), client('makeAccount')],
    [worker('login'), worker('newPair'), worker('issue'), worker('cookie')],
    [worker('profile'), worker('digest'), client('readProfile')],
    [worker('rotate'), worker('readRefresh'), worker('newPair')],
    [worker('logout'), worker('cookie'), worker('readRefresh')],
    [worker('profile'), client('readProfile'), worker('digest')],
  ]
  const assets = new Map()
  const add = (path, type, content) => assets.set(path, { type: type + '; charset=utf-8', content })
  add('/', 'text/html', onlinePage())
  add('/source.json', 'application/json', JSON.stringify(source))
  for (const file of ['flow.js', 'guide.js', 'app.js']) add('/' + file, 'text/javascript', read('public/' + file))
  for (const file of ['browser.svg', 'service.svg', 'store.svg', 'mark.svg']) add('/' + file, 'image/svg+xml', read('public/' + file))
  add('/style.css', 'text/css', read('public/style.css') + read('online/online.css'))
  return assets
}

export function bundle() {
  const assets = JSON.stringify([...onlineAssets()])
  return read('online/worker.js') + '\nconst files = new Map(' + assets + ')\n'
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2] || 'dist/server/index.js'
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, bundle())
}
