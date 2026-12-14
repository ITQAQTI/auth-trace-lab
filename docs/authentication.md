# 一次登录的完整生命周期

[项目首页](../README.md) · [English](authentication.en.md) · [在线版指南](online.md)

本页说明本机 Node.js 版本。其他电脑和手机可直接[打开在线实验室](https://auth-trace-lab-itqaqti.sharpsalmon8.chatgpt.site/)。

这套实验用服务端会话和两枚随机令牌来回答一个问题。浏览器已经拿到访问令牌，服务端还能立刻让它失效吗？可以。每次读取资料都必须命中仍然有效的服务端记录。退出时删除这条记录，即使浏览器保留了原值，也不能再用它读取资料。

## 组件和边界

| 组件 | 入口 | 负责的工作 |
| --- | --- | --- |
| 浏览器 | [Trace](../public/flow.js#L48-L115) | 生成实验账号、按顺序发请求、短暂持有密码和访问令牌 |
| 讲解面板 | [messages](../public/guide.js#L84-L111) 和 [sourceGuide](../server/assets.js#L5-L29) | 用限定字段重建脱敏报文，从固定文件摘取函数和行号 |
| HTTP 服务 | [createLab](../server/http.js#L67-L112) | 校验 Host、Origin、方法、请求大小、内容类型和频率，统一响应头 |
| 接口层 | [API.handle](../server/api.js#L74-L85) | 区分 JSON 凭据、Bearer 请求头和刷新 Cookie，限定响应字段 |
| 账号表 | [Accounts](../server/accounts.js#L17-L66) | 生成盐、推导密码验证值、比较并清理过期账号 |
| 会话表 | [Sessions](../server/sessions.js#L9-L78) | 签发令牌、按摘要查找、轮换、识别重用并撤销会话 |

这个服务没有接入 GitHub 登录、OAuth 授权服务器或外部身份提供商。GitHub 只托管代码。令牌是随机字符串，既不携带用户信息，也不需要 JWT 签名密钥。

## 请求顺序

图中的 A 和 B 表示刷新前后的两组令牌，AT 指访问令牌，RT 指刷新令牌。

```mermaid
sequenceDiagram
    participant UI as 浏览器
    participant API as 认证服务
    participant DB as 内存表
    UI->>API: POST /auth/register · 别名和随机密码
    API->>DB: 写入随机盐和 scrypt 验证值
    API-->>UI: 201 · 账号别名
    UI->>API: POST /auth/login · 同一组凭据
    API->>DB: 校验密码并写入 AT-A 和 RT-A 的摘要
    API-->>UI: 200 · JSON 返回 AT-A，Cookie 写入 RT-A
    UI->>API: GET /api/me · Bearer AT-A
    API->>DB: 查找访问摘要并检查有效期
    API-->>UI: 200 · 本人别名
    UI->>API: POST /auth/refresh · Cookie 携带 RT-A
    API->>DB: 作废 AT-A，标记 RT-A 已用，记录新摘要
    API-->>UI: 200 · JSON 返回 AT-B，Cookie 写入 RT-B
    UI->>API: POST /auth/logout · Cookie 携带 RT-B
    API->>DB: 删除本会话全部令牌摘要
    API-->>UI: 204 · 清除 Cookie
    UI->>API: GET /api/me · 再用 AT-B
    API-->>UI: 401 · invalid_token
```

### 1. 注册和登录

[浏览器](../public/flow.js#L12-L29)使用 Web Crypto 生成随机别名和 24 字节随机密码。注册请求省略 Cookie。登录再次提交相同的 JSON 字段，成功后页面只保留别名和当前访问令牌。

服务端只接受 `name` 和 `password` 两个字段。别名格式为 `lab_` 加 12 位小写十六进制字符。密码至少 15 个 UTF-16 代码单元，UTF-8 编码后最多 128 字节。请求体总上限为 2 KiB。具体检查见[输入校验](../server/accounts.js#L9-L15)和 [readJSON](../server/http.js#L26-L44)。

[注册](../server/accounts.js#L37-L47)为每个账号生成 16 字节随机盐，调用 Node.js 异步 scrypt，参数为 `N=32768, r=8, p=3`，输出 32 字节。相同密码搭配不同盐会产生不同的验证值。参数选择参照 [OWASP 密码存储指南](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt) 和 [Node.js crypto.scrypt](https://nodejs.org/api/crypto.html#cryptoscryptpassword-salt-keylen-options-callback)。

[登录校验](../server/accounts.js#L49-L58)重新推导候选值，通过 `timingSafeEqual` 比较固定长度缓冲区。未知账号也执行一次推导。密码错误、账号过期和账号不存在都返回 `401 invalid_credentials`。这只统一了登录失败响应，注册接口仍会对重复别名返回 `409`。

### 2. 签发和访问

[签发函数](../server/sessions.js#L18-L40)独立生成两个 32 字节随机值，编码成 Base64URL。服务端长期持有的是 SHA-256 摘要和会话元数据。密码需要成本较高的推导函数，令牌已由安全随机源生成，可以用摘要做索引。随机会话标识的设计参考 [OWASP 会话管理指南](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)。

[sendPair](../server/api.js#L15-L26) 只把访问令牌放在 JSON 里。以下为脱敏示例，尖括号内均为占位符。

```http
HTTP/1.1 200 OK
Cache-Control: no-store
Set-Cookie: __Secure-trace=<RT-A>; Path=/auth; Max-Age=900; HttpOnly; Secure; SameSite=Strict
Content-Type: application/json; charset=utf-8

{"accessToken":"<AT-A>","tokenType":"Bearer","expiresIn":300}
```

[读取资料](../public/flow.js#L31-L37)明确使用 `credentials: 'omit'`，只设置 `Authorization: Bearer <AT-A>`。服务端 [profile](../server/api.js#L28-L33) 严格解析格式后调用 [identify](../server/sessions.js#L42-L46)。返回的别名来自匹配的会话，调用方不能指定别人的账号。项目没有角色或管理员权限模型。

### 3. 刷新和重用

刷新和退出都发送空 JSON 对象 `{}`。浏览器按 Cookie 规则携带刷新令牌。服务端拒绝重复的同名 Cookie，刷新失败时返回 `401 invalid_refresh` 并清除该 Cookie。

[rotate](../server/sessions.js#L48-L60) 先按刷新摘要找到本次登录关联的一组记录。如果它仍是当前刷新令牌，就删除旧访问摘要，再签发 B 组。旧刷新摘要留下来识别重用。若收到已经用过的 RT-A，服务端会删除这一次登录的全部记录，包括此刻仍有效的 B 组。其他独立会话不受牵连。

轮换不会重置 15 分钟的绝对到期时间。剩余时间不足 1 秒或尝试第 33 次轮换时，服务端也会撤销会话。这里借鉴了 [RFC 9700 第 4.14.2 节](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2) 的重用检测思路。

### 4. 退出并验证

[退出处理](../server/api.js#L69-L72)调用 [Sessions.logout](../server/sessions.js#L62-L70)，删除当前访问摘要及关联的全部刷新摘要，再以相同路径、`Max-Age=0` 删除 Cookie。重复退出仍返回 `204`。

实验特意保留 AT-B 到最后一次 `GET /api/me`。只有 `401` 且响应是 `invalid_token` 才标记验证完成，之后丢弃引用。若单步操作等待太久，令牌可能已自然过期，页面会提示重新连续运行。自动测试还单独确认 AT-B 在撤销前可用，并用可控时钟分开验证到期和撤销。

## 凭据存放位置

| 材料 | 浏览器 | 服务端 | 失效或清理 |
| --- | --- | --- | --- |
| 随机密码 | 页面内存，提交注册和登录时使用 | 请求处理期间参与推导，账号表只存盐和验证值 | 登录成功或重置后丢弃页面引用 |
| 临时账号 | 本次实验别名 | 别名、盐、验证值和过期时间 | 注册或最近一次登录成功后 30 分钟失效 |
| 访问令牌 | 页面内存，通过 Bearer 发送 | 当前访问摘要指向会话 | 最多 5 分钟，轮换或退出可提前撤销 |
| 刷新令牌 | 由浏览器管理的 HttpOnly Cookie | 当前及已用刷新摘要指向同一会话 | 单次使用，整个会话自登录起最多 15 分钟 |

- 页面不把凭据写入 URL、Web Storage 或界面日志。开发者工具仍能看到原始网络数据。请勿公开 HAR、原始请求头或未脱敏截图。丢弃 JavaScript 引用不保证立即擦除内存。
- Cookie 省略 `Domain`，路径限定为 `/auth`。`HttpOnly` 限制脚本读取，`SameSite=Strict` 限制跨站发送。`Secure` 在本机实验中使用 [localhost 例外](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#secure)，请用 `http://localhost:4317/` 打开。页面的 Cookie 行是根据服务端代码生成的示意。
- 一个浏览器配置文件中的标签页会共享 Cookie。请用单个标签页运行，避免多次登录或并发刷新互相影响。重新加载页面会丢弃内存中的跟踪和访问令牌，刷新 Cookie 可能仍然存在。下一次成功登录会撤销随请求带来的旧会话。
- 服务端每分钟清理过期记录，读取时也检查有效期。每个进程最多容纳 256 个账号和 256 个会话，同时执行的密码推导最多两个。停止进程会清空内存表。

## 本机边界和复现

[HTTP 层](../server/http.js#L67-L112)要求 Host 匹配当前 localhost 端口，所有 POST 的 Origin 必须同源，且只接受 JSON。响应默认禁止缓存、页面嵌入和第三方脚本。进程每分钟允许 120 次 API 请求，其中注册与登录合计最多 12 次。遇到 `429` 时按 `Retry-After` 等待。

这个项目只面向本机演示，使用回环 HTTP、内存存储和单进程限流。不要直接对公网部署。对外提供真实认证还需专门设计 HTTPS、共享持久化存储、事务化轮换、账号找回、审计和滥用防护。HttpOnly 无法阻止同源恶意脚本代发请求。

```sh
npm test
node --test test/http.test.js
node --test test/sessions.test.js
```

[HTTP 测试](../test/http.test.js)启动临时本机服务并发送真实请求。[会话测试](../test/sessions.test.js)注入时钟，验证过期、轮换上限和会话隔离。[页面测试](../test/flow.test.js)检查脱敏结果及源码行号。浏览器中最后一次 `401` 属于预期行为，若第 3 或第 4 步就遇到 `401`，请检查是否使用 localhost、是否允许 Cookie，或重置后连续运行。
