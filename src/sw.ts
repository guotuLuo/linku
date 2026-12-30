export {}
declare const self: ServiceWorkerGlobalScope
// Intentionally never cache messages, questions, account data or authorization.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate')
    e.respondWith(
      fetch(e.request).catch(
        () =>
          new Response(
            '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><h2>BullBear</h2><p>工作台暂时离线，请检查网络和桌面端。</p><a href="/">重新连接</a>',
            { headers: { 'Content-Type': 'text/html;charset=utf-8' } }
          )
      )
    )
})
self.addEventListener('push', (event) => {
  const messages: Record<string, string> = {
    inbox: '收件箱有待审核的问题',
    approval: '任务需要审批',
    complete: '任务已完成',
    error: '任务已中止',
  }
  event.waitUntil(
    self.registration.showNotification('BullBear', {
      body: messages[event.data?.text() || ''] || '工作台有更新',
      icon: '/icon-192.png',
    })
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      const active = clients.find((c) => new URL(c.url).origin === self.location.origin)
      if (active) await active.focus()
      else await self.clients.openWindow('/')
    })
  )
})
