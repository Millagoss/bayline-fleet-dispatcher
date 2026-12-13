import { createApp } from './app.js'
import { demoConfig, liveConfig } from './config.js'

async function start() {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length && args[0] !== '--live')) throw new Error('Invalid arguments.')
  const config = args[0] === '--live' ? liveConfig() : demoConfig()
  const { app, initialize } = createApp(config)
  const { base } = config
  try {
    await app.listen({ host: '127.0.0.1', port: Number(new URL(base).port) })
    initialize()
    console.log('Bayline ' + config.mode + ' running at ' + base)
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
  } catch (error) {
    await app.close()
    throw error
  }
}

start().catch(error => {
  console.error(error.code === 'EADDRINUSE'
    ? 'Bayline is already listening on this port. Leave the current server running or stop it before switching.'
    : 'Bayline could not start. Check the environment, Node version and database access.')
  process.exitCode = 1
})
