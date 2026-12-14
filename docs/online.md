# 在线版认证指南

**[打开身份认证实验室](https://auth-trace-lab-itqaqti.sharpsalmon8.chatgpt.site/)** · [项目首页](../README.md) · [本地版认证指南](authentication.md)

用电脑或手机打开上面的 HTTPS 地址，选择 **运行全流程**。不用登录 GitHub 或 ChatGPT，也不用提供真实账号。每一步均可切换到 **凭据去向** 和 **关联源码**。最后一次 `401` 表示刚刚撤销的令牌已经不能读资料。

## 六次 HTTPS 请求

| 步骤 | 服务端的决定 | 在页面中看到的结果 |
| --- | --- | --- |
| [注册](../online/worker.js#L51-L63) | 接收浏览器生成的临时别名与随机凭据，只写入别名、盐、验证值和有效期 | `201` 和本次实验别名 |
| [登录](../online/worker.js#L91-L104) | 以一次条件更新核对验证值并清除盐和验证值，生成独立的访问令牌 A 和刷新令牌 A | `200`，JSON 返回访问令牌，浏览器接收 HttpOnly Cookie |
| [读取资料](../online/worker.js#L106-L114) | 只按访问令牌的摘要查找有效会话 | `200` 和本次实验别名 |
| [刷新](../online/worker.js#L116-L137) | 记录已用刷新摘要，替换当前令牌对，保留原始到期时间 | `200`，两枚令牌都变成 B |
| [退出](../online/worker.js#L139-L148) | 根据刷新凭据删除本次实验和关联的旧摘要，通知浏览器清除对应 Cookie | `204`，响应体为空 |
| [再次读取](../public/flow.js#L79-L114) | 访问令牌 B 在服务端已无对应记录 | `401 invalid_token`，页面丢弃令牌引用 |

## 多人如何独立使用

每次实验都会生成随机别名和 24 字节随机凭据。刷新与退出时，浏览器把别名放在 JSON 中，服务端用它选择本次实验的 [Cookie](../online/worker.js#L65-L76)。只有匹配的随机令牌才能操作该会话。不同访客、同一浏览器的不同标签页都可以分别完成实验。

[轮换逻辑](../online/worker.js#L116-L137)使用 [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) 将重用检查、记录已用摘要和签发新令牌写入同一个事务。重复使用已经消耗的刷新令牌会撤销相关会话。数据库只保存令牌的 SHA-256 摘要。

## 在线版与本地版

| 项目 | 在线版 | 本地版 |
| --- | --- | --- |
| 访问 | 分享页面顶部的公开链接 | 在运行 Node.js 服务的电脑上访问 `localhost:4317` |
| 状态 | [Worker](../online/worker.js) 与[数据库表](../online/0000_demo.sql) | Node.js 内存表 |
| 临时凭据 | Web Crypto PBKDF2-SHA256，100,000 次迭代，限实验生成的 48 位十六进制值，首次成功登录后失效 | scrypt，实验账号在有效期内可再次登录 |
| 刷新 Cookie | 每组实验使用独立名称 | 同一浏览器共用一个名称，建议使用单个标签页 |
| 有效期 | 未登录凭据 30 分钟，访问令牌最多 5 分钟，会话最多 15 分钟 | 账号 30 分钟，访问令牌最多 5 分钟，会话最多 15 分钟 |

在线版以服务端时间判断是否过期。退出会主动删除记录，未完成的过期实验会在后续注册时分批清理。关闭浏览器不会主动向服务端发送退出请求。若要提前结束，登录后点击 **重置** 即可。网页只显示脱敏摘要，浏览器开发者工具仍能查看原始网络数据，请勿分享原始请求或抓包。

这是一套随机凭据教学演示。在线版的推导参数只适用于实验，请勿用于真实用户密码系统。真实密码的存储设计应参考 [OWASP 指南](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)。

## 构建与验证

```sh
node --test test/online.test.js
node scripts/build-online.mjs
```

[测试](../test/online.test.js)在内存 SQLite 中执行相同的 SQL，覆盖并发轮换、会话隔离、过期和输入校验。[构建脚本](../scripts/build-online.mjs)将交互页面与源码片段打包进 `dist/server/index.js`。部署需要支持 Web Crypto、Worker Fetch API 与 D1 的运行环境，并将应用了 `online/0000_demo.sql` 的数据库绑定为 `DB`。线上版本与本地 Node.js 服务相互独立。
