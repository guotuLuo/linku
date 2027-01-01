// Start the arc on the first paint. Rendering the workspace and reading
// the initial snapshot happen underneath it, never behind a startup timer.
export function launchCover() {
  const cover = document.getElementById('desktopLaunch')
  const html = document.documentElement
  if (!cover || !html.hasAttribute('data-cold-start')) {
    cover?.remove()
    return () => {}
  }
  const root = document.getElementById('root')!
  const arc = cover.querySelector('path')!
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  root.inert = true
  let ready = false, turned = false, leaving = false
  function finish() {
    if (leaving || !ready || !turned) return
    leaving = true
    const fade = cover!.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: reduced ? 110 : 180, easing: 'ease-out', fill: 'forwards',
    })
    fade.finished.then(remove, remove)
  }
  function remove() {
    if (!cover!.isConnected) return
    root.inert = false
    html.removeAttribute('data-cold-start')
    cover!.remove()
    performance.mark('linku-ready')
  }
  // A failed data load must still show its own retry UI.
  setTimeout(remove, 2400)
  requestAnimationFrame(() => {
    if (!cover.isConnected) return
    performance.mark('linku-launch')
    if (reduced) {
      turned = true
      finish()
      return
    }
    const rotation = arc.animate(
      [{ transform: 'rotate(0turn)' }, { transform: 'rotate(1turn)' }],
      { duration: 680, delay: 65, easing: 'cubic-bezier(.333,0,.667,1)', fill: 'both' }
    )
    rotation.finished.then(() => { turned = true; finish() }, remove)
  })
  return () => { ready = true; finish() }
}
