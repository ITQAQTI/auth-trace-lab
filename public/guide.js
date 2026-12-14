import { online } from './flow.js'

export const guide = [
  {
    summary: '浏览器生成一组临时凭据。服务端用随机盐和 scrypt 计算密码验证值。',
    nodes: ['生成临时账号和密码', '用 scrypt 处理密码', '保存盐和验证值'],
    operation: '写入账号', material: 'salt + verifier',
    custody: [
      ['临时密码', '浏览器用 Web Crypto 生成 24 字节随机值，转为十六进制。明文只用于本次注册和下一步登录。'],
      ['密码验证值', '服务端生成 16 字节随机盐，用 scrypt 推导 32 字节验证值。内存表保存别名、盐、验证值和过期时间。'],
      ['保存期限', '账号在注册或最近一次成功登录 30 分钟后失效。重启服务会清空全部记录。'],
    ],
  },
  {
    summary: '服务端验证密码，签发一枚访问令牌和一枚刷新令牌。两者通过不同渠道返回。',
    nodes: ['提交临时凭据', '验证密码并签发令牌', '保存两枚令牌的摘要'],
    operation: '建立会话', material: 'SHA-256',
    custody: [
      ['密码', '按注册时的盐和参数重新计算验证值，用 timingSafeEqual 比较。登录成功后页面丢弃密码引用。'],
      ['访问令牌 A', '响应 JSON 交给页面，最长有效 5 分钟。页面只在内存中保留，后续通过 Bearer 请求头发送。'],
      ['刷新令牌 A', '浏览器接收 HttpOnly Cookie，页面脚本读不到它。两个令牌各有 32 字节随机值，服务端保存其 SHA-256 摘要。'],
    ],
  },
  {
    summary: '页面只发送访问令牌。服务端通过摘要查找会话，校验有效期后返回账号别名。',
    nodes: ['发送访问令牌 A', '校验 Bearer 令牌', '按摘要查找会话'],
    operation: '读取会话', material: 'access → name',
    custody: [
      ['请求头', 'Authorization 携带访问令牌 A。此请求明确省略 Cookie，不会附带刷新令牌。'],
      ['访问范围', '账号由服务端从会话中确定。调用者不能在 URL 或请求体中指定另一个账号。'],
      ['响应', '成功时只返回账号别名。令牌不存在或已过期时返回 401 和 Bearer 认证提示。'],
    ],
  },
  {
    summary: '浏览器自动附带刷新 Cookie。服务端撤销旧访问令牌，轮换两枚令牌，保留最初的到期时间。',
    nodes: ['自动携带刷新 Cookie', '轮换两枚令牌', '旧摘要用于识别重用'],
    operation: '更新会话', material: 'A → B',
    custody: [
      ['刷新令牌 A', '服务端按摘要找到当前会话。用过的刷新摘要保留到会话结束，再次收到旧令牌就撤销整组会话。'],
      ['新令牌 B', '访问令牌 B 通过 JSON 返回，刷新令牌 B 替换 Cookie。访问令牌 A 立即失效。'],
      ['时间边界', '会话从登录算起最多 15 分钟。刷新不会延长这个期限，单个会话最多成功轮换 32 次。'],
    ],
  },
  {
    summary: '服务端清除这次登录的全部令牌摘要，同时让浏览器删除刷新 Cookie。',
    nodes: ['携带刷新令牌 B', '撤销整组会话', '删除关联摘要'],
    operation: '删除会话', material: 'revoke',
    custody: [
      ['撤销范围', '服务端查找刷新令牌 B 所属会话，删除当前访问摘要以及该会话的全部刷新摘要。'],
      ['刷新 Cookie', '响应设置同名、同路径的空 Cookie，并将 Max-Age 设为 0。重复退出也返回 204。'],
      ['访问令牌 B', '实验暂时留着已撤销的访问令牌 B，供最后一次验证使用。真实应用通常在此立即清除本地引用。'],
    ],
  },
  {
    summary: '退出后再次发送访问令牌 B。预期收到 401，说明它已经无法读取资料。',
    nodes: ['再用访问令牌 B', '拒绝读取资料', '没有匹配的有效会话'],
    operation: '查询未命中', material: 'no session',
    custody: [
      ['验证条件', '使用刚刚撤销的令牌 B 请求同一个 /api/me 接口，不发送 Cookie，也不自动刷新。'],
      ['预期结果', '只有 HTTP 401 且错误码为 invalid_token 才算完成。若等待过久，还需排除令牌自然过期的可能。'],
      ['实验结束', '页面丢弃访问令牌引用。你仍可回看每一步的脱敏报文，或重新运行并生成另一组凭据。'],
    ],
  },
]

if (online) {
  guide[0].summary = '浏览器生成临时凭据。在线服务用随机盐和 PBKDF2 为本次实验计算验证值。'
  guide[0].nodes[1] = '用 PBKDF2 处理临时密码'
  guide[0].custody[1][1] = '服务端生成 16 字节随机盐，经 Base64URL 编码后配合 PBKDF2-SHA256 推导 32 字节验证值。仅限自动生成的实验凭据。'
  guide[0].custody[2][1] = '未登录的临时凭据 30 分钟后失效。首次登录成功时立即清除盐和验证值。'
  guide[1].custody[0][1] = '用注册时的盐重新计算验证值。数据库只在验证值匹配且未过期时创建会话。页面随即丢弃密码引用。'
  guide[3].custody[0][1] = '每次实验使用独立的 Cookie。别名只用于选择 Cookie，服务端按令牌摘要验证。重复使用旧刷新令牌会撤销整组会话。'
  guide[4].custody[0][1] = '根据刷新令牌 B 的摘要删除本次实验记录。数据库同时删除关联的旧刷新摘要，其他访客的记录不受影响。'
}

export const statusText = {
  200: 'OK', 201: 'Created', 204: 'No Content', 400: 'Bad Request',
  401: 'Unauthorized', 403: 'Forbidden', 409: 'Conflict', 413: 'Content Too Large',
  415: 'Unsupported Media Type', 422: 'Unprocessable Content', 429: 'Too Many Requests',
  500: 'Internal Server Error', 503: 'Service Unavailable',
}

// These are redacted projections, not raw network captures. Set-Cookie is not readable by JS.
export function messages(index, step, info, alias) {
  const status = info?.status ?? step.status
  const request = [`${step.method} ${step.path}`]
  const response = [`${online ? 'HTTP' : 'HTTP/1.1'} ${status} ${statusText[status] ?? ''}`]
  const cookieName = online ? '__Secure-trace-' + alias : '__Secure-trace'
  const user = `  "name": "${alias}"`
  if (index < 2) {
    request.push('Content-Type: application/json', '', '{', user + ',', '  "password": "••••••••"', '}')
  } else if (step.method === 'GET') {
    request.push('Authorization: Bearer ••••••••')
  } else {
    request.push(`Cookie: ${cookieName}=••••••••`, 'Content-Type: application/json', '',
      online ? JSON.stringify({ name: alias }) : '{}')
  }

  if (info?.error) return [request, [...response, '', info.error]]
  if (index === 0 || index === 2) {
    response.push('', '{', user, '}')
  } else if (index === 1 || index === 3) {
    response.push(`Set-Cookie: ${cookieName}=••••••••`, '', '{', '  "accessToken": "••••••••",',
      '  "tokenType": "Bearer",', `  "expiresIn": ${info?.expiresIn ?? 300}`, '}')
  } else if (index === 4) {
    response.push(`Set-Cookie: ${cookieName}=;`, '  Max-Age=0; Path=/auth')
  } else {
    response.push('WWW-Authenticate: Bearer realm="lab"', '', '{', '  "error": "invalid_token"', '}')
  }
  return [request, response]
}
