import { readFileSync } from 'node:fs'

const read = relative => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8')

// Fixed excerpts only. No client-supplied filename or range crosses the file boundary.
export function sourceGuide() {
  function snippet(file, signature) {
    const lines = read(file).split(/\r?\n/)
    const first = lines.findIndex(line => line.trimStart().startsWith(signature))
    if (first < 0) throw new Error(`Missing snippet ${signature}`)
    const indent = lines[first].match(/^\s*/)[0]
    const last = lines.indexOf(indent + '}', first + 1)
    if (last < 0) throw new Error(`Incomplete snippet ${signature}`)
    const code = lines.slice(first, last + 1).map(line => line.slice(indent.length)).join('\n')
    return { file, code, first: first + 1, last: last + 1 }
  }
  const api = method => snippet('server/api.js', method)
  const accounts = method => snippet('server/accounts.js', method)
  const sessions = method => snippet('server/sessions.js', method)
  const flow = method => snippet('public/flow.js', method)
  return [
    [accounts('async register('), accounts('async #hash('), flow('function makeAccount(')],
    [accounts('async authenticate('), api('async login('), api('export function sendPair('), api('export function cookie(')],
    [api('export function profile('), sessions('identify('), flow('function readProfile(')],
    [sessions('rotate('), sessions('#issue('), api('refresh(')],
    [sessions('logout('), sessions('#revoke('), api('logout(')],
    [sessions('identify('), api('export function profile('), flow('function readProfile(')],
  ]
}

export function loadAssets() {
  const assets = new Map()
  for (const [file, mime] of [
    ['index.html', 'text/html'], ['style.css', 'text/css'],
    ['app.js', 'text/javascript'], ['flow.js', 'text/javascript'], ['guide.js', 'text/javascript'],
    ['browser.svg', 'image/svg+xml'], ['service.svg', 'image/svg+xml'],
    ['store.svg', 'image/svg+xml'], ['mark.svg', 'image/svg+xml'],
  ]) {
    const url = file === 'index.html' ? '/' : '/' + file
    assets.set(url, { type: `${mime}; charset=utf-8`, content: read('public/' + file) })
  }
  assets.set('/source.json', {
    type: 'application/json; charset=utf-8',
    content: JSON.stringify(sourceGuide()),
  })
  return assets
}
