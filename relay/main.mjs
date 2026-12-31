import { startRelay } from './server.mjs'

const { LINKU_HOST_DIGEST: digest, LINKU_ORIGIN: origin, PORT } = process.env
if (!origin?.startsWith('https://')) throw Error('Configure LINKU_ORIGIN with the public HTTPS origin')
startRelay({ digest, origin, port: Number(PORT || 18744) }).then((server) => {
  console.log('linku relay ready on loopback port', server.port)
  process.once('SIGTERM', () => server.close())
})
