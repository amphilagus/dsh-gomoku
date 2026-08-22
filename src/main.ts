import { serve } from '@hono/node-server'
import {
  assertPublicSpectatorReachable,
  createGomokuApp,
  heartbeat,
  registerWithPlatform,
  type GomokuConfig,
} from './server.ts'
import { DEFAULT_GAME_SECRET, DEFAULT_PORT } from './version.ts'

const config: GomokuConfig = {
  secret: process.env.GAME_SECRET ?? DEFAULT_GAME_SECRET,
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? `http://127.0.0.1:${DEFAULT_PORT}`,
  platformUrl: process.env.PLATFORM_URL,
  dataDir: process.env.DATA_DIR,
}

const port = Number(process.env.PORT ?? DEFAULT_PORT)
const { app } = createGomokuApp(config)

serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`dsh-gomoku listening on 0.0.0.0:${info.port}`)
  console.log(`spectator probe: ${config.publicBaseUrl}/spectate/probe`)
  void start()
})

async function connectPlatform() {
  if (!config.platformUrl) return
  for (let i = 0; i < 30; i++) {
    try {
      await registerWithPlatform(config)
      console.log(`registered with ${config.platformUrl}`)
      return
    } catch (err) {
      console.warn(`register retry ${i + 1}:`, err instanceof Error ? err.message : err)
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  console.error('gave up registering with platform')
}

async function start() {
  try {
    await assertPublicSpectatorReachable(config.publicBaseUrl)
  } catch (err) {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  }
  await connectPlatform()
}

setInterval(() => {
  void heartbeat(config).catch((err) => {
    console.warn('heartbeat failed', err instanceof Error ? err.message : err)
  })
}, 15_000)
