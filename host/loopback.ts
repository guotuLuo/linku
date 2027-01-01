import { once } from 'node:events'
import type { Server } from 'node:http'

// TCP can bind ports that browsers and fetch cannot use, even on loopback.
// https://fetch.spec.whatwg.org/#port-blocking (0 requests OS assignment).
const blocked = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109,
  110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530,
  531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045,
  4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
])

export async function listenLocal(server: Server, port = 0) {
  if (blocked.has(port)) throw Error('浏览器不支持指定的本机端口，请更换端口或使用自动分配')
  for (let attempt = 0; attempt < 5; attempt++) {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address && typeof address !== 'string' && !blocked.has(address.port)) return address.port

    // Release the unused listener before asking the OS for another port.
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
    if (port) break
  }
  throw Error('本机服务未能分配浏览器可用的端口')
}
