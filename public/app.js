import { Trace, steps } from './flow.js'
import { guide, messages, statusText } from './guide.js'

const id = key => document.getElementById(key)
function el(tag, content, className) {
  const node = document.createElement(tag)
  if (content != null) node.textContent = content
  if (className) node.className = className
  return node
}
const trace = new Trace()
let selected = 0
let results = []
let busy = false
let playing = false
let timer
let excerpts
const run = id('run-button')
const stepButton = id('step-button')
const reset = id('reset-button')
const diagram = document.querySelector('.diagram')
const tabs = Array.from(document.querySelectorAll('[role="tab"]'))
const checkIcon = document.querySelector('#check').firstElementChild

const rows = steps.map((step, index) => {
  const li = el('li')
  const button = el('button')
  const endpoint = el('small')
  endpoint.append(el('b', step.method, step.method.toLowerCase()), ' ' + step.path)
  button.append(el('span', '', 'number'), el('span', step.name, 'step-name'), endpoint, el('span', '', 'badge'))
  button.addEventListener('click', () => {
    pause()
    selected = index
    render()
  })
  li.append(button)
  id('steps').append(li)
  return button
})

function selectTab(tab) {
  for (const item of tabs) {
    const active = item === tab
    item.setAttribute('aria-selected', String(active))
    item.tabIndex = active ? 0 : -1
    id(item.getAttribute('aria-controls')).hidden = !active
  }
}

tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => selectTab(tab))
  tab.addEventListener('keydown', event => {
    const target = {
      ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i + tabs.length - 1) % tabs.length,
      Home: 0, End: tabs.length - 1,
    }[event.key]
    if (typeof target !== 'number') return
    event.preventDefault()
    selectTab(tabs[target])
    tabs[target].focus()
  })
})

function renderRows() {
  id('count').textContent = trace.next
  rows.forEach((row, i) => {
    const info = results[i]
    row.setAttribute('aria-current', String(i === selected))
    row.classList.toggle('success', !!info && !info.error)
    row.classList.toggle('failed', !!info?.error)
    row.classList.toggle('expected', i === 5 && info?.status === 401 && !info.error)
    const number = row.querySelector('.number')
    number.textContent = i + 1
    if (info && !info.error) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('viewBox', '0 0 24 24')
      svg.append(checkIcon.cloneNode(true))
      number.replaceChildren(svg)
    }
    row.querySelector('.badge').textContent = info?.status ?? (i === selected ? '›' : '')
  })
}

function renderControls() {
  const done = trace.next === steps.length
  stepButton.disabled = busy || playing || done
  reset.disabled = busy || playing || (trace.next === 0 && results.length === 0)
  run.disabled = busy && !playing
  run.querySelector('use').setAttribute('href', playing ? '#pause' : '#play')
  run.querySelector('span').textContent = playing ? '暂停流程'
    : done ? '重新运行' : trace.next ? '继续运行' : '运行全流程'
  stepButton.title = done ? '已完成' : `下一步将执行「${steps[trace.next].name}」`
}

function renderSource() {
  const area = id('source')
  area.replaceChildren()
  if (!excerpts) {
    area.textContent = '正在读取本机源码…'
    return
  }
  if (!excerpts.length) {
    area.textContent = '未能加载源码，请重新打开页面或查看认证指南。'
    return
  }
  for (const entry of excerpts[selected]) {
    const card = el('div', '', 'snippet')
    const link = el('a', `${entry.file}  ·  L${entry.first}–${entry.last} ↗`)
    link.href = `https://github.com/ITQAQTI/auth-trace-lab/blob/main/${entry.file}#L${entry.first}-L${entry.last}`
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    card.append(link, el('pre', entry.code))
    area.append(card)
  }
  area.scrollTop = 0
}

function renderHTTP(element, lines) {
  element.replaceChildren()
  lines.forEach((line, index) => {
    const row = el('span', '', 'line')
    if (index === 0) {
      const split = line.indexOf(' ')
      row.append(el('b', line.slice(0, split), 'verb'), line.slice(split))
    } else {
      const split = line.indexOf(':')
      if (split > 0) row.append(el('span', line.slice(0, split), 'field'), ':', el('span', line.slice(split + 1), 'value'))
      else row.textContent = line || ' '
    }
    element.append(row)
  })
}

function render() {
  const detail = guide[selected]
  const step = steps[selected]
  const info = results[selected]
  const sending = busy && trace.next === selected
  renderControls()
  renderRows()
  for (const [i, key] of ['browser', 'service', 'storage'].entries()) id(key).textContent = detail.nodes[i]
  id('endpoint').textContent = `${step.method} ${step.path}`
  id('operation').textContent = detail.operation
  id('material').textContent = detail.material
  const status = info?.status ?? step.status
  id('reply').textContent = sending ? '请求中…'
    : `${info ? '' : '预期 '}${status} ${statusText[status] ?? ''}`
  diagram.classList.toggle('confirmed', !!info && !info.error)
  diagram.classList.toggle('sending', sending)
  id('selection').textContent = step.name
  id('state').textContent = sending ? '执行中' : info?.error ? '未完成' : info ? '已执行' : '预览'
  id('state').className = info?.error ? 'error' : info ? 'complete' : ''
  id('summary').textContent = detail.summary
  const [request, response] = messages(selected, step, info, trace.alias)
  renderHTTP(id('req'), request)
  renderHTTP(id('res'), response)
  id('duration').textContent = info ? `${info.ms} ms` : 'Response'
  id('response-title').textContent = info ? '响应摘要' : '预期响应'
  id('hint').textContent = [1, 3, 4].includes(selected)
    ? '只展示关键字段。Cookie 按服务端逻辑示意，页面脚本无法读取 HttpOnly 值。'
    : info ? '只展示关键字段，敏感值已替换。' : '当前为报文预览。单步执行会按序发送下一条请求。'
  id('custody').replaceChildren(...detail.custody.map(([name, text]) => {
    const section = el('div')
    section.append(el('h3', name), el('p', text))
    return section
  }))
  renderSource()
}

function notify(text = '', error = false) {
  id('notice').hidden = !text
  id('notice').textContent = text
  id('notice').classList.toggle('error', error)
}

function pause() {
  clearTimeout(timer)
  playing = false
  renderControls()
}

async function advance() {
  if (busy || trace.next === steps.length) return
  const index = trace.next
  selected = index
  busy = true
  notify()
  render()
  try {
    const info = await trace.advance()
    results[index] = info
    id('live').textContent = `${steps[index].name}，HTTP ${info.status}`
    if (info.error) {
      pause()
      notify(info.error, true)
    } else if (trace.next === steps.length) {
      pause()
      notify(info.mayHaveExpired
        ? '旧令牌返回 401，但它可能已自然过期。重新连续运行可验证即时撤销。'
        : '6 次请求已完成。退出后再次读取资料返回了预期的 401，旧令牌已失效。')
    }
  } catch {
    pause()
    notify('请求未能完成。请确认本机服务仍在运行，然后重置重试。', true)
  } finally {
    busy = false
    render()
    if (playing) timer = setTimeout(advance, 1250)
  }
}

async function restart() {
  pause()
  busy = true
  renderControls()
  try {
    await trace.reset()
    results = []
    selected = 0
    notify()
    return true
  } catch {
    notify('未能确认服务端退出。请检查本机服务，稍后重试。', true)
    return false
  } finally {
    busy = false
    render()
  }
}

run.addEventListener('click', async () => {
  if (playing) return pause()
  if (busy) return
  if (trace.next === steps.length && !await restart()) return
  playing = true
  advance()
})
stepButton.addEventListener('click', advance)
reset.addEventListener('click', restart)
render()
fetch('/source.json', { credentials: 'omit' })
  .then(response => response.json())
  .then(data => { excerpts = data })
  .catch(() => { excerpts = [] })
  .finally(renderSource)
