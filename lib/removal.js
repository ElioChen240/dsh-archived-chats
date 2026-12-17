/**
 * Hard deletion of DSH conversations.
 *
 * DSH 0.3.0-rc.3 has no session-delete seam. This module centralizes the one
 * place that knows how to combine public Host services with the on-disk
 * artifacts those services own:
 *
 *   - the session log directory (all format generations) from
 *     ctx.sessionPersistence.stat(id).location.path
 *   - the native workspace registry account (membership / archive / pin)
 *   - the per-session projection cache document
 *   - the derived full-text index, via sessionQuery.searchSessions reconciliation
 *
 * It is deliberately defensive: validate every location before touching the
 * file system, never delete a live session, and return partial failures
 * instead of reporting success.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { releaseLiveSession } from './live-session.js'

export class ChatRemovalError extends Error {
  /** @param {string} code @param {string} message @param {unknown} [details] */
  constructor(code, message, details) {
    super(message)
    this.name = 'ChatRemovalError'
    this.code = code
    this.details = details
  }
}

/** Session ids are generated ids (`session-<uuid>` or a bare uuid). */
export function isSafeSessionId(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 200 &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value) &&
    !value.includes('..')
  )
}

/**
 * Mirror of the JSONL backend's injective path-segment encoding for session
 * ids. Kept local because the persistence backend does not export it as a
 * public contract and this plugin should not import Harness internals.
 */
export function encodedSessionSegment(raw) {
  if (raw === '.') return '~002E'
  if (raw === '..') return '~002E~002E'
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = String.fromCharCode(raw.charCodeAt(i))
    if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) out += ch
    else out += '~' + raw.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')
  }
  return out
}

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function defaultDshHome() {
  if (process.env.DSH_HOME) return process.env.DSH_HOME
  return path.join(os.homedir(), '.dsh')
}

async function exists(p) {
  try { await fs.access(p); return true } catch { return false }
}

function uniqueStrings(list) {
  const out = []
  const seen = new Set()
  for (const x of list) {
    if (typeof x !== 'string' || seen.has(x)) continue
    seen.add(x)
    out.push(x)
  }
  return out
}

/**
 * @param {{
 *   sessionPersistence: any,
 *   workspaceRegistry: any,
 *   sessions: any,
 *   sessionQuery?: any,
 *   dshHome?: string,
 *   logger?: { warn?: Function, info?: Function },
 *   waitForReleaseMs?: number,
 *   sleep?: (ms: number) => Promise<void>,
 * }} deps
 */
export function createChatRemoval(deps) {
  const {
    sessionPersistence,
    workspaceRegistry,
    sessions,
    sessionQuery,
    agents,
    logger,
    waitForReleaseMs = 3000,
    sleep = defaultSleep,
  } = deps
  const dshHome = deps.dshHome || defaultDshHome()
  const warn = (...args) => {
    try { logger?.warn?.(...args) } catch { /* logging must not break deletion */ }
  }

  function cacheFileFor(id) {
    return path.join(dshHome, 'storages', 'session_projcache', 'sessions', id + '.json')
  }

  function archivedList() {
    return Array.isArray(workspaceRegistry.archivedSessionIds) ? workspaceRegistry.archivedSessionIds : []
  }

  function pinnedList() {
    return Array.isArray(workspaceRegistry.pinnedSessionIds) ? workspaceRegistry.pinnedSessionIds : []
  }

  function workspaceList() {
    try { return workspaceRegistry.list() ?? [] } catch { return [] }
  }

  /**
   * Validate the location reported by sessionPersistence before deleting
   * anything. The real persistence service returns an absolute file inside
   * `<root>/<project>/<encoded-session-id>/<generation-file>`.
   */
  function sessionDirectoryFor(id, snapshot) {
    if (snapshot?.location === undefined) return undefined
    const loc = snapshot.location
    if (loc === null || typeof loc !== 'object' || loc.kind !== 'jsonl' || typeof loc.path !== 'string') {
      throw new ChatRemovalError('invalid_location', `未识别的会话存储位置（${id}）`)
    }
    if (!path.isAbsolute(loc.path)) {
      throw new ChatRemovalError('invalid_location', `会话存储位置不是绝对路径（${id}）`)
    }
    const file = path.resolve(loc.path)
    const dir = path.dirname(file)
    const parent = path.dirname(dir)
    const base = path.basename(file)
    if (!/^session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/.test(base)) {
      throw new ChatRemovalError('invalid_location', `会话存储文件名不符合预期（${id}）`)
    }
    if (parent === dir || path.dirname(parent) === parent) {
      throw new ChatRemovalError('invalid_location', `会话存储目录层级不符合预期（${id}）`)
    }
    if (path.basename(dir) !== encodedSessionSegment(id) && path.basename(dir) !== id) {
      throw new ChatRemovalError('invalid_location', `会话存储目录与会话 id 不匹配（${id}）`)
    }
    return { dir, file }
  }

  /** Verify every target's path and directory type before the first mutation. */
  async function validateLocations(targets, snapshotById) {
    const plans = new Map()
    for (const id of targets) {
      const snapshot = snapshotById.get(id)
      const loc = sessionDirectoryFor(id, snapshot)
      if (!loc) continue
      let st
      try { st = await fs.lstat(loc.dir) } catch (error) {
        if (error?.code === 'ENOENT') { plans.set(id, null); continue }
        throw error
      }
      if (!st.isDirectory() || st.isSymbolicLink()) {
        throw new ChatRemovalError('unsafe_location', `会话存储位置不是普通目录（${id}）`)
      }
      plans.set(id, loc)
    }
    return plans
  }

  /**
   * Known can be true even when the log is already gone: a stale archive id,
   * pin, workspace account or projection cache still needs cleanup.
   */
  async function isKnown(id, snapshotById) {
    if (snapshotById.has(id)) return true
    if (sessions.get(id) !== undefined) return true
    if (archivedList().includes(id) || pinnedList().includes(id)) return true
    if (workspaceList().some(w => Array.isArray(w.sessionIds) && w.sessionIds.includes(id))) return true
    if (await exists(cacheFileFor(id))) return true
    return false
  }

  /**
   * Recursively find sessions that name this session as parentSession.
   * sessionQuery.traceSession uses the same header lineage and can add records
   * it knows about; header scanning is the fallback when query is absent.
   * Ordinary forks intentionally omit parentSession in DSH's public header, so
   * they are not discoverable through this contract and are not auto-selected.
   */
  async function collectDescendantIds(rootId, snapshots) {
    const byParent = new Map()
    for (const snapshot of snapshots) {
      const parent = snapshot?.header?.parentSession
      if (typeof parent !== 'string') continue
      const list = byParent.get(parent) ?? []
      list.push(snapshot)
      byParent.set(parent, list)
    }
    const order = []
    const seen = new Set([rootId])
    const visit = parent => {
      for (const snapshot of byParent.get(parent) ?? []) {
        const id = snapshot.header.id
        if (seen.has(id)) continue
        seen.add(id)
        order.push(id)
        visit(id)
      }
    }
    visit(rootId)

    if (typeof sessionQuery?.traceSession === 'function') {
      try {
        const trace = await sessionQuery.traceSession(rootId)
        const walk = node => {
          const id = node?.session?.id
          if (typeof id === 'string' && id !== rootId && !seen.has(id)) {
            seen.add(id)
            order.push(id)
          }
          for (const child of node?.descendants ?? []) walk(child)
        }
        for (const node of trace?.descendants ?? []) walk(node)
      } catch (error) {
        warn('[dsh-archived-chats] traceSession failed; using header lineage only:', error)
      }
    }
    return order
  }

  async function waitUntilCold(ids, waitMs) {
    const start = Date.now()
    for (;;) {
      const live = ids.filter(id => sessions.get(id) !== undefined)
      if (live.length === 0) return []
      if (waitMs <= 0 || Date.now() - start >= waitMs) return live
      await sleep(Math.min(80, Math.max(1, waitMs - (Date.now() - start))))
    }
  }

  /**
   * Clean one validated target. Registry state is removed first so a failed
   * file removal never leaves a still-existing log hidden only by dangling
   * pointers; every step is idempotent so a retry can finish the job.
   */
  async function deleteOne(id, snapshot) {
    let changed = false

    for (const workspace of workspaceList()) {
      if (!Array.isArray(workspace.sessionIds) || !workspace.sessionIds.includes(id)) continue
      if (typeof workspace.detachSession !== 'function') {
        throw new ChatRemovalError('unsupported_workspace', `当前 DSH 的 Workspace 接口不支持移除会话成员（${id}）`)
      }
      await workspace.detachSession(id)
      changed = true
    }
    if (archivedList().includes(id)) {
      await workspaceRegistry.unarchiveSession(id)
      changed = true
    }
    if (pinnedList().includes(id)) {
      await workspaceRegistry.unpinSession(id)
      changed = true
    }

    const cacheFile = cacheFileFor(id)
    if (await exists(cacheFile)) {
      await fs.rm(cacheFile, { force: true, maxRetries: 3, retryDelay: 40 })
      if (await exists(cacheFile)) throw new Error('projection cache still exists')
      changed = true
    }

    const loc = sessionDirectoryFor(id, snapshot)
    if (loc) {
      let st
      try { st = await fs.lstat(loc.dir) } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
      if (st) {
        if (!st.isDirectory() || st.isSymbolicLink()) {
          throw new ChatRemovalError('unsafe_location', `会话存储位置不是普通目录（${id}）`)
        }
        await fs.rm(loc.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 })
        changed = true
      }
    }
    return changed
  }

  async function reconcileIndex() {
    if (typeof sessionQuery?.searchSessions !== 'function') return 'skipped'
    try {
      // Any valid search runs the query subsystem's built-in reconciliation;
      // persistent rows that no longer exist in sessionPersistence.list() are
      // removed by the service itself. Never edit the SQLite file directly.
      await sessionQuery.searchSessions({ query: 'dsh-archived-chats-delete-reconcile', limit: 1 })
      return 'done'
    } catch (error) {
      warn('[dsh-archived-chats] search index reconciliation failed (next search will retry):', error)
      return 'failed'
    }
  }

  /**
   * @param {string} sessionId
   * @param {{includeDescendants?: boolean, waitForReleaseMs?: number}} [options]
   * @returns {Promise<{status: 'deleted'|'alreadyGone'|'busy'|'partial'|'failed', deleted: string[], alreadyGone: string[], busy: string[], failures: {id: string, code: string, message: string}[], reconcile: 'done'|'failed'|'skipped'}>}
   */
  async function deleteConversation(sessionId, options = {}) {
    if (!isSafeSessionId(sessionId)) {
      throw new ChatRemovalError('invalid_session_id', '无效的会话 id')
    }

    let snapshots
    try { snapshots = await sessionPersistence.list() } catch (error) {
      throw new ChatRemovalError('persistence_unavailable', '无法读取会话列表，未做任何删除：' + String(error?.message ?? error))
    }
    const snapshotById = new Map(snapshots.map(snapshot => [snapshot.header.id, snapshot]))

    const targets = [sessionId]
    if (options.includeDescendants === true) {
      targets.push(...await collectDescendantIds(sessionId, snapshots))
    }
    const targetIds = uniqueStrings(targets)

    const known = []
    for (const id of targetIds) {
      if (!isSafeSessionId(id)) continue
      if (await isKnown(id, snapshotById)) known.push(id)
    }
    if (known.length === 0) {
      return { status: 'alreadyGone', deleted: [], alreadyGone: [sessionId], busy: [], failures: [], reconcile: 'skipped' }
    }

    const locations = await validateLocations(known, snapshotById)

    const waitFor = options.waitForReleaseMs ?? waitForReleaseMs
    const liveNow = known.filter(id => sessions.get(id) !== undefined)

    if (liveNow.length > 0 && agents && typeof agents.get === 'function') {
      // DSH keeps an archived Session's Agent resident until process exit and
      // exposes no dispose-by-id API. Mirror AgentHandle.dispose() before
      // touching the files, otherwise the live writer would resurrect them.
      for (const id of liveNow) {
        if (sessions.get(id) === undefined) continue
        const released = await releaseLiveSession({
          agents, sessions, id,
          timeoutMs: Math.max(1000, Number.isFinite(waitFor) ? waitFor : 3000),
        })
        if (!released && sessions.get(id) !== undefined) {
          throw new ChatRemovalError('live_session_release_failed', `未能释放实时会话（${id}），未删除任何数据。`)
        }
      }
    }

    const stillLive = await waitUntilCold(known, Number.isFinite(waitFor) ? Math.max(0, waitFor) : 0)
    if (stillLive.length > 0) {
      return { status: 'busy', deleted: [], alreadyGone: [], busy: stillLive, failures: [], reconcile: 'skipped' }
    }

    const deleted = []
    const alreadyGone = []
    const failures = []
    for (const id of known) {
      try {
        const snapshot = snapshotById.get(id)
        const changed = await deleteOne(id, snapshot)
        if (changed) deleted.push(id)
        else alreadyGone.push(id)
      } catch (error) {
        failures.push({
          id,
          code: error instanceof ChatRemovalError ? error.code : 'delete_failed',
          message: error instanceof Error ? error.message : String(error),
        })
        warn('[dsh-archived-chats] failed to delete', id, error)
      }
    }

    const reconcile = deleted.length > 0 ? await reconcileIndex() : 'skipped'
    let status
    if (failures.length > 0) status = deleted.length > 0 ? 'partial' : 'failed'
    else if (deleted.length > 0) status = 'deleted'
    else status = 'alreadyGone'

    return { status, deleted, alreadyGone, busy: [], failures, reconcile }
  }

  /**
   * Read-only preview used by the confirmation dialog. Returns the same
   * descendant set an includeDescendants delete would remove.
   */
  async function listDescendants(sessionId) {
    if (!isSafeSessionId(sessionId)) throw new ChatRemovalError('invalid_session_id', '无效的会话 id')
    const snapshots = await sessionPersistence.list()
    return await collectDescendantIds(sessionId, snapshots)
  }

  return {
    deleteConversation,
    listDescendants,
    collectDescendantIds,
    sessionDirectoryFor,
    cacheFileFor,
  }
}
