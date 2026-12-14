# Auth Trace Lab · 身份认证实验室

[![Verify](https://github.com/ITQAQTI/auth-trace-lab/actions/workflows/verify.yml/badge.svg)](https://github.com/ITQAQTI/auth-trace-lab/actions/workflows/verify.yml)
[**在线体验**](https://auth-trace-lab-itqaqti.sharpsalmon8.chatgpt.site/) · [在线版指南](docs/online.md) · [本地版指南](docs/authentication.md) · [English walkthrough](docs/authentication.en.md) · [手机界面](docs/online-mobile.png)

**退出后，刚才的令牌还能读取个人资料吗？** 在浏览器中跑完六次真实请求，看同一个接口从 `200` 变成 `401`。每一步都可以对照脱敏报文、凭据的存放位置和实际执行的源码。

![在线版六次 HTTPS 请求全部完成，最后一次读取资料返回预期的 401](docs/online-desktop.png)

## 在其他电脑或手机上打开

直接分享 [身份认证实验室](https://auth-trace-lab-itqaqti.sharpsalmon8.chatgpt.site/)。在线版无需安装或登录。点击 **运行全流程** 即可体验，页面自动生成临时凭据。每次实验使用独立会话。

## 在本机运行

使用 Node.js 22.14 或更高版本。项目仅使用 Node.js 内置模块和浏览器 API，无需安装第三方依赖、配置数据库或申请密钥。

```sh
git clone https://github.com/ITQAQTI/auth-trace-lab.git
cd auth-trace-lab
npm start
```

打开 [http://localhost:4317/](http://localhost:4317/)，点击 **运行全流程**。浏览器会生成一次性实验账号和随机密码。请使用单个标签页，允许本机 Cookie。用 `Ctrl+C` 停止服务。

- **单步执行** 按顺序发送下一条请求。选择序列中的任意一行，只会预览或回看那一步。
- **凭据去向** 说明密码、Cookie 和两类令牌分别由谁持有、何时失效。
- **关联源码** 显示当前版本的函数，点击文件名可查看 GitHub 上的对应行。
- **重置** 在有活动会话时先请求退出，再生成新的临时凭据。

## 六次请求

| 步骤 | 请求 | 预期结果 | 代码入口 |
| --- | --- | --- | --- |
| 注册 | `POST /auth/register` | `201` 保存随机盐和 scrypt 验证值 | [Accounts.register](server/accounts.js#L37-L47) |
| 登录 | `POST /auth/login` | `200` 通过 JSON 和 Cookie 分开发放两枚令牌 | [API.login](server/api.js#L54-L62) |
| 读取 | `GET /api/me` | `200` 只返回当前会话对应的别名 | [profile](server/api.js#L28-L33) |
| 刷新 | `POST /auth/refresh` | `200` 使旧访问令牌失效，轮换两枚令牌 | [Sessions.rotate](server/sessions.js#L48-L60) |
| 退出 | `POST /auth/logout` | `204` 撤销本次会话，清除 Cookie | [Sessions.logout](server/sessions.js#L62-L70) |
| 验证 | `GET /api/me` | `401` 再次使用已撤销的访问令牌被拒绝 | [Trace.advance](public/flow.js#L79-L114) |

最后一次 `401 Unauthorized` 是预期结果，浏览器控制台可能把它显示成红色。想确认新令牌在退出前确实有效，可查看[轮换测试](test/http.test.js)，其中还验证了旧刷新令牌被再次使用时会撤销整个会话。

## 验证项目

```sh
npm run lint
npm test
```

测试覆盖真实 HTTP 服务、凭据校验、令牌过期与重用、退出撤销、错误处理、页面资源和报文脱敏。[GitHub Actions](.github/workflows/verify.yml) 还会在三个 Node.js 版本上检查锁文件和依赖审计。

## 使用边界

此项目仅供学习，请勿输入真实凭据或分享未脱敏的网络抓包。[在线版](docs/online.md)使用独立的 Worker 和会话数据库。上表的服务端代码对应[本地版](docs/authentication.md)，它只监听 `127.0.0.1`，重启进程即清空内存记录。请勿将本地服务直接对公网开放。
