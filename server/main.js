import { createLab } from './http.js'
import { loadAssets } from './assets.js'

const port = Number(process.env.PORT ?? 4317)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')

const server = createLab({ assets: loadAssets() })
server.listen(port, '127.0.0.1', () => {
  console.log(`Auth Trace Lab    http://localhost:${port}/`)
})
