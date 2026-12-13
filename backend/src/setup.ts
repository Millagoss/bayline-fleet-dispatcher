import { createSetup, origin } from './integrations/google-setup.js'

try {
  const app = createSetup()
  await app.listen({ host: '127.0.0.1', port: Number(new URL(origin).port) })
  console.log('Open ' + origin + ' to connect Google. This setup session expires in one hour.')
  setTimeout(() => void app.close(), 3600_000).unref()
} catch {
  console.error('Could not start local setup. Check access to the project settings and port 8765.')
  process.exitCode = 1
}
