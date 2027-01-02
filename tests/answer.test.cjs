const { test } = require('node:test')
const assert = require('node:assert/strict')
const { answerLink } = require('../build/shared/answer-link')

test('answer links preserve browser destinations including path, query and fragment', () => {
  const github = 'https://github.com/guotuLuo/linku/releases/tag/v1.8.3'
  assert.equal(answerLink(github), github)
  assert.equal(
    answerLink('https://EXAMPLE.ORG/docs_(test)?a=1&b=2#part'),
    'https://example.org/docs_(test)?a=1&b=2#part'
  )
  assert.equal(answerLink('http://localhost:4242/中文'), 'http://localhost:4242/%E4%B8%AD%E6%96%87')
  assert.equal(
    answerLink('https://example.org/text%20file?x=1%2F2'),
    'https://example.org/text%20file?x=1%2F2'
  )
})

test('only absolute HTTP(S) reply links without credentials can reach the browser', () => {
  for (const raw of [
    undefined,
    null,
    1,
    {},
    ['https://example.org'],
    'javascript:void(0)',
    'data:text/html,example',
    'blob:https://example.org/123',
    'linku://phone',
    'file:///tmp/example',
    'shell:Downloads',
    'mailto:hello@example.org',
    'C:/Desktop/notes.md',
    './file',
    '/api/threads',
    '//example.org/path',
    '#fragment',
    'https:example.org',
    'https:///example.org',
    'http://',
    'http://[invalid',
    'https://me:pass@example.org',
    'https://@example.org',
    'https://example.org\\test',
    ' https://example.org',
    'https://example.org\nmore',
    'https://example.org/\u202ehi',
    'https://example.org/' + 'x'.repeat(8192),
  ])
    assert.equal(answerLink(raw), undefined, String(raw))
})
