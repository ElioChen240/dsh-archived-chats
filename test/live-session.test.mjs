import { test } from 'node:test'
import assert from 'node:assert/strict'
import { releaseLiveSession, LiveSessionReleaseError } from '../lib/live-session.js'

function makeLive(id = 'session-live') {
  const calls = []
  const agent = {
    id,
    cancel(cause, options) { calls.push(['cancel', cause, options]) },
    async whenIdle() { calls.push(['whenIdle']) },
    scope: { async dispose() { calls.push(['scope.dispose']) } },
  }
  const data = { async close() { calls.push(['data.close']) } }
  const session = { id, data }
  const agentsStore = new Map([[id, { id, agent }]])
  const sessionsStore = new Map([[id, { id, session }]])
  const agents = {
    get: key => agentsStore.get(key)?.agent,
    store: agentsStore,
    detachEntered(entry) {
      calls.push(['agents.detachEntered'])
      if (agentsStore.get(entry.id) === entry) agentsStore.delete(entry.id)
    },
  }
  const sessions = {
    get: key => sessionsStore.get(key)?.session,
    store: sessionsStore,
    detachEntered(entry) {
      calls.push(['sessions.detachEntered'])
      if (sessionsStore.get(entry.id) === entry) sessionsStore.delete(entry.id)
    },
  }
  return { id, agent, data, session, agents, sessions, agentsStore, sessionsStore, calls }
}

test('releaseLiveSession mirrors the AgentHandle teardown order and clears both registries', async () => {
  const f = makeLive()

  const released = await releaseLiveSession({ agents: f.agents, sessions: f.sessions, id: f.id, timeoutMs: 200 })

  assert.equal(released, true)
  assert.deepEqual(f.calls.map(entry => entry[0]), ['cancel', 'whenIdle', 'scope.dispose', 'data.close', 'agents.detachEntered', 'sessions.detachEntered'])
  assert.deepEqual(f.calls[0][1], { kind: 'disposed' })
  assert.deepEqual(f.calls[0][2], { keepInbox: false })
  assert.equal(f.agents.get(f.id), undefined)
  assert.equal(f.sessions.get(f.id), undefined)
  assert.equal(f.agentsStore.size, 0)
  assert.equal(f.sessionsStore.size, 0)
})

test('releaseLiveSession returns false when there is nothing live', async () => {
  const f = makeLive()
  f.agentsStore.clear()
  f.sessionsStore.clear()
  assert.equal(await releaseLiveSession({ agents: f.agents, sessions: f.sessions, id: f.id, timeoutMs: 200 }), false)
  assert.deepEqual(f.calls, [])
})

test('releaseLiveSession supports the writable-data close shape', async () => {
  const f = makeLive()
  let called = false
  f.session.data = { writable: { async close() { called = true } } }
  await releaseLiveSession({ agents: f.agents, sessions: f.sessions, id: f.id, timeoutMs: 200 })
  assert.equal(called, true)
})

test('releaseLiveSession refuses an unsupported live shape before cancelling the agent', async () => {
  const f = makeLive()
  delete f.agent.scope
  await assert.rejects(
    () => releaseLiveSession({ agents: f.agents, sessions: f.sessions, id: f.id, timeoutMs: 200 }),
    error => error instanceof LiveSessionReleaseError && error.code === 'unsupported_live_session',
  )
  assert.deepEqual(f.calls, [])
  assert.ok(f.agents.get(f.id))
})

test('releaseLiveSession fails loudly when the live agent does not become idle in time', async () => {
  const f = makeLive()
  f.agent.whenIdle = () => new Promise(() => {})
  await assert.rejects(
    () => releaseLiveSession({ agents: f.agents, sessions: f.sessions, id: f.id, timeoutMs: 30 }),
    error => error instanceof LiveSessionReleaseError && error.code === 'live_session_timeout',
  )
  assert.ok(f.agents.get(f.id), 'no registry mutation happened after the timeout')
})

test('releaseLiveSession rejects a partially live registry state', async () => {
  const f = makeLive()
  f.agentsStore.clear()
  await assert.rejects(
    () => releaseLiveSession({ agents: f.agents, sessions: f.sessions, id: f.id, timeoutMs: 200 }),
    error => error instanceof LiveSessionReleaseError && error.code === 'unsupported_live_session',
  )
  assert.ok(f.sessions.get(f.id), 'the still-live session is left untouched for diagnosis/retry')
})
