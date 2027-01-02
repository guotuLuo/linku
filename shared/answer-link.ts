// Model output is untrusted. Both the renderer and the desktop process use this
// allowlist. Never resolve a relative path against the local workspace server.
export function answerLink(raw: unknown): string | undefined {
  if (
    typeof raw !== 'string' ||
    raw.length > 8192 ||
    !/^https?:\/\/[^/?#]/i.test(raw) ||
    /[\s\\\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(raw) ||
    /^https?:\/\/[^/?#]*@/i.test(raw)
  )
    return
  try {
    const url = new URL(raw)
    if (!url.hostname || url.username || url.password || url.href.length > 8192) return
    return url.href
  } catch {
    return
  }
}
