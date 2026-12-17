import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createDeleteHandler, createPreviewHandler, DELETE_PATH, PREVIEW_PATH, MAX_BODY_BYTES } from '../lib/http.js'
import { ChatRemovalError } from '../lib/removal.js'

function makeReq(method, body, url = DELETE_PATH) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))])
  req.method = method
  req.url = url
  req.headers = { 'content-type': 'application/json' }
  return req
}

function makeRes() {
  const res = {
    status: 0,
    headers: {},
    body: '',
    ended: false,
    writeHead(status, headers = {}) { this.status = status; this.headers = headers; return this },
    end(body) { if (body !== undefined) this.body += body; this.ended = true; return this },
  }
  return res
}

test('DELETE route handler rejects non-POST methods with 405 and an Allow header', async () => {
  let calls = 0
  const handler = createDeleteHandler({ deleteConversation: async () => { calls++; return { status: 'deleted' } } })
  const req = makeReq('GET')
  const res = makeRes()
  await handler(req, res)
  assert.equal(res.status, 405)
  assert.equal(res.headers.allow, 'POST')
  assert.equal(calls, 0)
  assert.equal(JSON.parse(res.body).error.code, 'method_not_allowed')
})

test('DELETE route handler rejects malformed or too-large JSON without touching deletion logic', async () => {
  let calls = 0
  const handler = createDeleteHandler({ deleteConversation: async () => { calls++; return { status: 'deleted' } } })

  let res = makeRes()
  await handler(makeReq('POST', '{nope'), res)
  assert.equal(res.status, 400)
  assert.equal(JSON.parse(res.body).error.code, 'invalid_json')

  res = makeRes()
  await handler(makeReq('POST', '{"padding":"' + 'x'.repeat(MAX_BODY_BYTES + 10) + '"}'), res)
  assert.equal(res.status, 413)
  assert.equal(JSON.parse(res.body).error.code, 'payload_too_large')
  assert.equal(calls, 0)
})

test('DELETE route handler rejects non-string or path-like session ids before calling the removal service', async () => {
  let calls = 0
  const handler = createDeleteHandler({ deleteConversation: async () => { calls++; return { status: 'deleted' } } })

  for (const bad of [42, null, '../x', 'a/b', '']) {
    const res = makeRes()
    await handler(makeReq('POST', { sessionId: bad }), res)
    assert.equal(res.status, 400)
    assert.equal(JSON.parse(res.body).error.code, 'invalid_session_id')
  }
  assert.equal(calls, 0)
})

test('DELETE route handler forwards the session id and the descendant choice, returning a JSON success', async () => {
  const calls = []
  const handler = createDeleteHandler({
    deleteConversation: async (id, options) => {
      calls.push([id, options])
      return { status: 'deleted', deleted: [id], alreadyGone: [], busy: [], failures: [], reconcile: 'done' }
    },
  })
  const res = makeRes()
  await handler(makeReq('POST', { sessionId: 'session-abc', includeDescendants: true, waitForReleaseMs: 500 }), res)

  assert.equal(res.status, 200)
  assert.deepEqual(calls, [['session-abc', { includeDescendants: true, waitForReleaseMs: 500 }]])
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  const data = JSON.parse(res.body)
  assert.equal(data.ok, true)
  assert.equal(data.status, 'deleted')
  assert.deepEqual(data.deleted, ['session-abc'])
})

test('DELETE route handler maps busy to 409 and partial failure to 500, never false success', async () => {
  let result = { status: 'busy', deleted: [], alreadyGone: [], busy: ['session-abc'], failures: [], reconcile: 'skipped' }
  const handler = createDeleteHandler({ deleteConversation: async () => result })

  let res = makeRes()
  await handler(makeReq('POST', { sessionId: 'session-abc' }), res)
  assert.equal(res.status, 409)
  assert.equal(JSON.parse(res.body).ok, false)
  assert.equal(JSON.parse(res.body).error.code, 'session_busy')
  assert.deepEqual(JSON.parse(res.body).busy, ['session-abc'])

  result = { status: 'partial', deleted: ['session-abc'], alreadyGone: [], busy: [], failures: [{ id: 'session-child', code: 'delete_failed', message: 'boom' }], reconcile: 'failed' }
  res = makeRes()
  await handler(makeReq('POST', { sessionId: 'session-abc', includeDescendants: true }), res)
  assert.equal(res.status, 500)
  assert.equal(JSON.parse(res.body).ok, false)
  assert.equal(JSON.parse(res.body).status, 'partial')
  assert.equal(JSON.parse(res.body).failures[0].message, 'boom')
})

test('DELETE route handler maps a ChatRemovalError validation failure to a structured 400', async () => {
  const handler = createDeleteHandler({
    deleteConversation: async () => { throw new ChatRemovalError('invalid_location', 'bad location') },
  })
  const res = makeRes()
  await handler(makeReq('POST', { sessionId: 'session-abc' }), res)
  assert.equal(res.status, 400)
  assert.equal(JSON.parse(res.body).ok, false)
  assert.equal(JSON.parse(res.body).error.code, 'invalid_location')
})

test('DELETE route handler treats alreadyGone as a successful idempotent result', async () => {
  const handler = createDeleteHandler({
    deleteConversation: async id => ({ status: 'alreadyGone', deleted: [], alreadyGone: [id], busy: [], failures: [], reconcile: 'skipped' }),
  })
  const res = makeRes()
  await handler(makeReq('POST', { sessionId: 'session-abc' }), res)
  assert.equal(res.status, 200)
  assert.equal(JSON.parse(res.body).ok, true)
  assert.equal(JSON.parse(res.body).status, 'alreadyGone')
})

test('preview route returns the descendant ids from the read-only lookup and validates input', async () => {
  let calls = []
  const handler = createPreviewHandler({ listDescendants: async id => { calls.push(id); return ['child-1', 'grandchild-1'] } })

  let res = makeRes()
  await handler(makeReq('POST', { sessionId: 'session-parent' }, PREVIEW_PATH), res)
  assert.equal(res.status, 200)
  assert.deepEqual(JSON.parse(res.body), { ok: true, sessionId: 'session-parent', descendants: ['child-1', 'grandchild-1'] })
  assert.deepEqual(calls, ['session-parent'])

  res = makeRes()
  await handler(makeReq('GET', undefined, PREVIEW_PATH), res)
  assert.equal(res.status, 405)

  res = makeRes()
  await handler(makeReq('POST', { sessionId: '../escape' }, PREVIEW_PATH), res)
  assert.equal(res.status, 400)
  assert.equal(JSON.parse(res.body).error.code, 'invalid_session_id')
  assert.deepEqual(calls, ['session-parent'])
})
