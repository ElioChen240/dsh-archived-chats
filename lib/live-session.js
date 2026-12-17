/**
 * Release a Host-live session before its durable log is deleted.
 *
 * DSH 0.3.0-rc.3 has no public "dispose this session by id" API: the only
 * AgentHandle.dispose() capability belongs to whoever resumed the Agent, and
 * the session controller discards that handle. `ctx.sessions.get(id)` keeps
 * returning the Session (and the archived gate only stops new model work), so
 * waiting for the session to disappear on its own would block deletion until
 * the whole app restarts.
 *
 * This module mirrors the teardown the shipped AgentHandle performs, using the
 * live objects reachable from the public registries on this exact DSH version:
 * cancel with a disposed cause → wait idle → dispose the agent scope → close
 * the writable session data → detach the agent and session registry entries.
 *
 * Every shape is checked before the first mutation. If a future DSH changes
 * these internals the operation fails closed (leaving the files untouched)
 * instead of guessing. The integration is deliberately limited to
 * `^0.3.0-rc.3` by the bundle's engines.dsh.
 */

export class LiveSessionReleaseError extends Error {
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'LiveSessionReleaseError'
    this.code = code
  }
}

function unsupported(id, detail) {
  return new LiveSessionReleaseError('unsupported_live_session', `无法安全释放实时会话（${id}）：${detail}`)
}

/**
 * @param {{ agents: any, sessions: any, id: string, timeoutMs?: number }} options
 * @returns {Promise<boolean>} true when a live agent/session was released, false when nothing was live
 */
export async function releaseLiveSession({ agents, sessions, id, timeoutMs = 8000 }) {
  const agent = agents && typeof agents.get === 'function' ? agents.get(id) : undefined
  const session = sessions && typeof sessions.get === 'function' ? sessions.get(id) : undefined

  if (agent === undefined && session === undefined) return false
  if (agent === undefined || session === undefined) {
    throw unsupported(id, 'agent 与 session 只存在其一')
  }
  if (typeof agent.cancel !== 'function' || typeof agent.whenIdle !== 'function' || typeof agent.scope?.dispose !== 'function') {
    throw unsupported(id, 'Agent 的停止接口与预期不符')
  }
  const agentEntry = agents.store && typeof agents.store.get === 'function' ? agents.store.get(id) : undefined
  const sessionEntry = sessions.store && typeof sessions.store.get === 'function' ? sessions.store.get(id) : undefined
  if (!agentEntry || agentEntry.agent !== agent) throw unsupported(id, '找不到对应的 Agent 注册项')
  if (!sessionEntry || sessionEntry.session !== session) throw unsupported(id, '找不到对应的 Session 注册项')
  if (typeof agents.detachEntered !== 'function' || typeof sessions.detachEntered !== 'function') {
    throw unsupported(id, '注册表缺少 detachEntered')
  }

  const data = session.data
  let closeData
  if (data && typeof data.close === 'function') closeData = data.close.bind(data)
  else if (data?.writable && typeof data.writable.close === 'function') closeData = data.writable.close.bind(data.writable)
  if (!closeData) throw unsupported(id, '找不到可关闭的会话数据句柄')

  // From here on this is the same order the shipped AgentHandle teardown uses.
  agent.cancel({ kind: 'disposed' }, { keepInbox: false })

  let timer
  try {
    const idle = Promise.resolve(agent.whenIdle())
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      await Promise.race([
        idle,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new LiveSessionReleaseError('live_session_timeout', `实时会话未在 ${timeoutMs}ms 内停止（${id}）`)), timeoutMs)
        }),
      ])
    } else {
      await idle
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }

  await agent.scope.dispose()
  await closeData()

  try {
    agents.detachEntered(agentEntry)
  } finally {
    sessions.detachEntered(sessionEntry)
  }

  if (agents.get(id) !== undefined || sessions.get(id) !== undefined) {
    throw new LiveSessionReleaseError('live_session_release_failed', `实时会话在释放后仍然存在（${id}）`)
  }
  return true
}
