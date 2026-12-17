import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createChatRemoval, ChatRemovalError, isSafeSessionId } from '../lib/removal.js'

async function exists(p) {
  try { await access(p); return true } catch { return false }
}

function descendantIds(node) {
  return [node.session.id, ...node.descendants.flatMap(descendantIds)]
}

class FakeWorkspaceRegistry {
  constructor() {
    this.archivedSessionIds = []
    this.pinnedSessionIds = []
    this.workspaces = []
    this.calls = { unarchive: [], unpin: [], detach: [] }
  }

  addWorkspace(id, title, sessionIds) {
    const registry = this
    const workspace = {
      id,
      title,
      sessionIds: [...sessionIds],
      async detachSession(sessionId) {
        registry.calls.detach.push([id, sessionId])
        workspace.sessionIds = workspace.sessionIds.filter(x => x !== sessionId)
      },
    }
    this.workspaces.push(workspace)
    return workspace
  }

  list() { return this.workspaces }

  async unarchiveSession(id) {
    this.calls.unarchive.push(id)
    this.archivedSessionIds = this.archivedSessionIds.filter(x => x !== id)
  }

  async unpinSession(id) {
    this.calls.unpin.push(id)
    this.pinnedSessionIds = this.pinnedSessionIds.filter(x => x !== id)
  }
}

/**
 * Build a real temp directory and lightweight services over it.
 * Only the small seams the removal module consumes are implemented.
 */
const tempRoots = new Set()
after(async () => {
  for (const dir of tempRoots) await rm(dir, { recursive: true, force: true })
})

async function makeFixture() {
  const dshHome = await mkdtemp(path.join(tmpdir(), 'dsh-chats-test-'))
  tempRoots.add(dshHome)
  const sessionsDir = path.join(dshHome, 'sessions')
  const cacheDir = path.join(dshHome, 'storages', 'session_projcache', 'sessions')
  await mkdir(cacheDir, { recursive: true })

  const snapshots = new Map()
  const live = new Set()

  async function addSession(id, { parentSession, createdAt = 1000, makeCache = true, extraFiles = ['session.v3.jsonl.zstd'] } = {}) {
    const dir = path.join(sessionsDir, '--project--', id)
    await mkdir(dir, { recursive: true })
    const file = path.join(dir, 'session.v4.jsonl.zstd')
    await writeFile(file, 'log:' + id)
    for (const extra of extraFiles) await writeFile(path.join(dir, extra), 'old:' + id)
    snapshots.set(id, {
      header: { id, cwd: 'C:\\project', createdAt, ...(parentSession ? { parentSession } : {}) },
      revision: 'r1',
      location: { kind: 'jsonl', path: file },
    })
    if (makeCache) await writeFile(path.join(cacheDir, id + '.json'), JSON.stringify({ id }))
    return dir
  }

  const sessionPersistence = {
    async list() {
      const list = []
      for (const [id, snap] of snapshots) {
        if (await exists(path.dirname(snap.location.path))) list.push(snap)
      }
      return list
    },
    async stat(id) {
      const snap = snapshots.get(id)
      if (!snap) return undefined
      return await exists(path.dirname(snap.location.path)) ? snap : undefined
    },
  }

  const workspaceRegistry = new FakeWorkspaceRegistry()
  const sessions = { get: id => (live.has(id) ? { id } : undefined) }
  const queryCalls = { search: [], trace: [] }
  const sessionQuery = {
    async searchSessions(request) { queryCalls.search.push(request); return { items: [] } },
    async traceSession(id) {
      queryCalls.trace.push(id)
      const root = { id, children: [] }
      const byId = new Map([[id, root]])
      for (const [sid, snap] of snapshots) {
        if (!snap.header.parentSession) continue
        const node = { id: sid, children: [] }
        byId.set(sid, node)
        const parent = byId.get(snap.header.parentSession)
        if (parent) parent.children.push(node)
      }
      const build = node => ({ session: { id: node.id }, descendants: node.children.map(build) })
      return { target: { id }, ancestors: [], descendants: root.children.map(build), complete: true, root: { id } }
    },
  }

  const svc = createChatRemoval({
    sessionPersistence,
    workspaceRegistry,
    sessions,
    sessionQuery,
    dshHome,
    logger: { warn() {}, info() {} },
    waitForReleaseMs: 0,
    sleep: async () => {},
  })

  return { dshHome, sessionsDir, cacheDir, snapshots, live, sessionPersistence, workspaceRegistry, sessions, sessionQuery, queryCalls, svc, addSession }
}

test('isSafeSessionId rejects path-like ids but accepts generated id shapes', () => {
  assert.equal(isSafeSessionId('session-1234-ABCD'), true)
  assert.equal(isSafeSessionId('0bdeeff9-6aba-497b-8c93-ed41acc2db7d'), true)
  assert.equal(isSafeSessionId('../outside'), false)
  assert.equal(isSafeSessionId('a/b'), false)
  assert.equal(isSafeSessionId('a\\b'), false)
  assert.equal(isSafeSessionId(''), false)
  assert.equal(isSafeSessionId(42), false)
})

test('deletes the session log directory and all metadata references, leaving neighbours intact', async () => {
  const f = await makeFixture()
  const targetDir = await f.addSession('session-target')
  const keepDir = await f.addSession('session-keep')
  f.workspaceRegistry.addWorkspace('w1', 'Project A', ['session-keep'])
  f.workspaceRegistry.addWorkspace('w2', 'Project B', ['session-target', 'session-keep'])
  f.workspaceRegistry.archivedSessionIds = ['session-target']
  f.workspaceRegistry.pinnedSessionIds = ['session-target', 'session-keep']

  const result = await f.svc.deleteConversation('session-target')

  assert.equal(result.status, 'deleted')
  assert.deepEqual(result.deleted, ['session-target'])
  assert.equal(await exists(targetDir), false, 'whole target directory is gone, including old generations')
  assert.equal(await exists(keepDir), true, 'other session directory untouched')
  assert.equal(await exists(path.join(f.cacheDir, 'session-target.json')), false)
  assert.equal(await exists(path.join(f.cacheDir, 'session-keep.json')), true)
  assert.deepEqual(f.workspaceRegistry.archivedSessionIds, [])
  assert.deepEqual(f.workspaceRegistry.pinnedSessionIds, ['session-keep'])
  assert.deepEqual(f.workspaceRegistry.workspaces.find(w => w.id === 'w2').sessionIds, ['session-keep'])
  assert.deepEqual(f.workspaceRegistry.workspaces.find(w => w.id === 'w1').sessionIds, ['session-keep'])
  assert.ok(f.workspaceRegistry.calls.detach.some(([wid, sid]) => wid === 'w2' && sid === 'session-target'))
  assert.ok(f.queryCalls.search.length >= 1, 'asks the query service to reconcile its derived index')
})

test('deleting an already missing session is idempotent', async () => {
  const f = await makeFixture()
  await f.addSession('session-target')
  const first = await f.svc.deleteConversation('session-target')
  assert.equal(first.status, 'deleted')
  const second = await f.svc.deleteConversation('session-target')
  assert.equal(second.status, 'alreadyGone')
  assert.deepEqual(second.deleted, [])
  assert.deepEqual(second.failures, [])
})

test('a live session is reported busy and nothing is removed', async () => {
  const f = await makeFixture()
  const dir = await f.addSession('session-target')
  f.workspaceRegistry.archivedSessionIds = ['session-target']
  f.live.add('session-target')

  const result = await f.svc.deleteConversation('session-target')

  assert.equal(result.status, 'busy')
  assert.deepEqual(result.busy, ['session-target'])
  assert.deepEqual(result.deleted, [])
  assert.equal(await exists(dir), true)
  assert.equal(await exists(path.join(f.cacheDir, 'session-target.json')), true)
  assert.deepEqual(f.workspaceRegistry.archivedSessionIds, ['session-target'])
})

test('a live session is released through the AgentHandle teardown sequence and then deleted', async () => {
  const f = await makeFixture()
  const dir = await f.addSession('session-target')
  f.workspaceRegistry.archivedSessionIds = ['session-target']
  const calls = []
  const agent = {
    cancel(cause, options) { calls.push(['cancel', cause, options]) },
    async whenIdle() { calls.push(['whenIdle']) },
    scope: { async dispose() { calls.push(['scope.dispose']) } },
  }
  const data = { async close() { calls.push(['data.close']) } }
  const session = { id: 'session-target', data }
  const agentsStore = new Map([['session-target', { id: 'session-target', agent }]])
  const sessionsStore = new Map([['session-target', { id: 'session-target', session }]])
  const agents = {
    get: id => agentsStore.get(id)?.agent,
    store: agentsStore,
    detachEntered(entry) { calls.push(['agents.detachEntered']); if (agentsStore.get(entry.id) === entry) agentsStore.delete(entry.id) },
  }
  const sessions = {
    get: id => sessionsStore.get(id)?.session,
    store: sessionsStore,
    detachEntered(entry) { calls.push(['sessions.detachEntered']); if (sessionsStore.get(entry.id) === entry) sessionsStore.delete(entry.id) },
  }
  const svc = createChatRemoval({
    sessionPersistence: f.sessionPersistence,
    workspaceRegistry: f.workspaceRegistry,
    sessions,
    agents,
    sessionQuery: f.sessionQuery,
    dshHome: f.dshHome,
    waitForReleaseMs: 0,
    sleep: async () => {},
  })

  const result = await svc.deleteConversation('session-target')

  assert.equal(result.status, 'deleted')
  assert.deepEqual(result.deleted, ['session-target'])
  assert.equal(await exists(dir), false)
  assert.deepEqual(calls.map(entry => entry[0]), ['cancel', 'whenIdle', 'scope.dispose', 'data.close', 'agents.detachEntered', 'sessions.detachEntered'])
  assert.deepEqual(calls[0][1], { kind: 'disposed' })
  assert.equal(agents.get('session-target'), undefined)
  assert.equal(sessions.get('session-target'), undefined)
  assert.deepEqual(f.workspaceRegistry.archivedSessionIds, [])
})

test('includeDescendants deletes the recursively derived sessions selected by the user', async () => {
  const f = await makeFixture()
  const parentDir = await f.addSession('session-parent')
  const childDir = await f.addSession('session-child', { parentSession: 'session-parent' })
  const grandchildDir = await f.addSession('session-grandchild', { parentSession: 'session-child' })
  const otherDir = await f.addSession('session-other')
  f.workspaceRegistry.addWorkspace('w1', 'Project', ['session-parent', 'session-child', 'session-grandchild', 'session-other'])

  const result = await f.svc.deleteConversation('session-parent', { includeDescendants: true })

  assert.equal(result.status, 'deleted')
  assert.deepEqual(new Set(result.deleted), new Set(['session-parent', 'session-child', 'session-grandchild']))
  assert.equal(await exists(parentDir), false)
  assert.equal(await exists(childDir), false)
  assert.equal(await exists(grandchildDir), false)
  assert.equal(await exists(otherDir), true)
  assert.deepEqual(f.workspaceRegistry.workspaces[0].sessionIds, ['session-other'])
})

test('without includeDescendants only the requested session is removed', async () => {
  const f = await makeFixture()
  await f.addSession('session-parent')
  const childDir = await f.addSession('session-child', { parentSession: 'session-parent' })

  const result = await f.svc.deleteConversation('session-parent', { includeDescendants: false })

  assert.equal(result.status, 'deleted')
  assert.deepEqual(result.deleted, ['session-parent'])
  assert.equal(await exists(childDir), true)
})

test('the header parentSession scan still finds descendants when no query service is available', async () => {
  const f = await makeFixture()
  await f.addSession('session-parent')
  const childDir = await f.addSession('session-child', { parentSession: 'session-parent' })
  const svc = createChatRemoval({
    sessionPersistence: f.sessionPersistence,
    workspaceRegistry: f.workspaceRegistry,
    sessions: f.sessions,
    sessionQuery: undefined,
    dshHome: f.dshHome,
    waitForReleaseMs: 0,
    sleep: async () => {},
  })

  const result = await svc.deleteConversation('session-parent', { includeDescendants: true })

  assert.equal(result.status, 'deleted')
  assert.deepEqual(new Set(result.deleted), new Set(['session-parent', 'session-child']))
  assert.equal(await exists(childDir), false)
})

test('listDescendants previews the same recursive set without touching files', async () => {
  const f = await makeFixture()
  const parentDir = await f.addSession('session-parent')
  await f.addSession('session-child', { parentSession: 'session-parent' })
  await f.addSession('session-grandchild', { parentSession: 'session-child' })
  await f.addSession('session-other')

  const ids = await f.svc.listDescendants('session-parent')

  assert.deepEqual(new Set(ids), new Set(['session-child', 'session-grandchild']))
  assert.equal(await exists(parentDir), true)
  assert.ok(f.queryCalls.trace.includes('session-parent'))
  await assert.rejects(() => f.svc.listDescendants('../x'), error => error.code === 'invalid_session_id')
})

test('a suspicious persistence location is rejected before any file is removed', async () => {
  const f = await makeFixture()
  const targetDir = await f.addSession('session-target')
  await f.addSession('session-other')
  const snap = f.snapshots.get('session-target')
  const foreignFile = path.join(f.dshHome, 'not-a-session', 'session.v4.jsonl.zstd')
  await mkdir(path.dirname(foreignFile), { recursive: true })
  await writeFile(foreignFile, 'must survive')
  snap.location = { kind: 'jsonl', path: foreignFile }

  await assert.rejects(
    () => f.svc.deleteConversation('session-target'),
    error => error instanceof ChatRemovalError && error.code === 'invalid_location',
  )

  assert.equal(await exists(path.join(path.dirname(foreignFile), 'session.v4.jsonl.zstd')), true)
  assert.equal(await exists(targetDir), true)
  assert.equal(await exists(path.join(f.cacheDir, 'session-target.json')), true)
  assert.deepEqual(f.workspaceRegistry.calls.unarchive, [])
})

test('invalid ids are rejected without touching the file system', async () => {
  const f = await makeFixture()
  await assert.rejects(() => f.svc.deleteConversation('../session-target'), error => error instanceof ChatRemovalError && error.code === 'invalid_session_id')
  await assert.rejects(() => f.svc.deleteConversation(''), error => error instanceof ChatRemovalError && error.code === 'invalid_session_id')
})

test('a partial failure is reported as partial instead of success', async () => {
  const f = await makeFixture()
  await f.addSession('session-parent')
  await f.addSession('session-child', { parentSession: 'session-parent' })
  const registry = f.workspaceRegistry
  registry.archivedSessionIds = ['session-parent', 'session-child']
  const original = registry.unarchiveSession.bind(registry)
  let count = 0
  registry.unarchiveSession = async id => {
    count += 1
    if (id === 'session-child') throw new Error('registry write failed')
    await original(id)
  }

  const result = await f.svc.deleteConversation('session-parent', { includeDescendants: true })

  assert.equal(result.status, 'partial')
  assert.ok(result.failures.some(x => x.id === 'session-child'))
  assert.ok(result.deleted.includes('session-parent'))
})

test('an archived id with no persisted snapshot still has its stale registrations cleaned', async () => {
  const f = await makeFixture()
  await writeFile(path.join(f.cacheDir, 'session-ghost.json'), '{}')
  f.workspaceRegistry.addWorkspace('w1', 'Project', ['session-ghost'])
  f.workspaceRegistry.archivedSessionIds = ['session-ghost']
  f.workspaceRegistry.pinnedSessionIds = ['session-ghost']

  const result = await f.svc.deleteConversation('session-ghost')

  assert.equal(result.status, 'deleted')
  assert.deepEqual(result.deleted, ['session-ghost'])
  assert.equal(await exists(path.join(f.cacheDir, 'session-ghost.json')), false)
  assert.deepEqual(f.workspaceRegistry.archivedSessionIds, [])
  assert.deepEqual(f.workspaceRegistry.pinnedSessionIds, [])
  assert.deepEqual(f.workspaceRegistry.list()[0].sessionIds, [])
})

test('an index reconciliation failure does not pretend the stored log survived', async () => {
  const f = await makeFixture()
  await f.addSession('session-target')
  f.sessionQuery.searchSessions = async () => { throw new Error('search backend unavailable') }

  const result = await f.svc.deleteConversation('session-target')

  assert.equal(result.status, 'deleted')
  assert.equal(result.reconcile, 'failed')
})
