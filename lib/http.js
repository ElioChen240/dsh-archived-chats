/**
 * The one mutation route owned by dsh-archived-chats.
 *
 * It is registered on the Host WebServer with the default (required) auth
 * policy, so the Connection's origin/credential checks apply. The browser
 * only sends a session id and an explicit descendant flag; no path or shell
 * input crosses this boundary.
 */
import { ChatRemovalError, isSafeSessionId } from './removal.js'

export const DELETE_PATH = '/api/archived-chats/delete'
export const PREVIEW_PATH = '/api/archived-chats/preview'
export const MAX_BODY_BYTES = 16 * 1024

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

function sendJson(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(body)),
    ...headers,
  })
  res.end(body)
}

async function readJsonBody(req, limit = MAX_BODY_BYTES) {
  let bytes = 0
  const chunks = []
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buf.length
    if (bytes > limit) throw new HttpError(413, 'payload_too_large', '请求内容过大')
    chunks.push(buf)
  }
  if (bytes === 0) throw new HttpError(400, 'invalid_json', '请求体不能为空')
  let parsed
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {
    throw new HttpError(400, 'invalid_json', '请求体必须是合法 JSON')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'invalid_request', '请求体必须是 JSON 对象')
  }
  return parsed
}

/**
 * @param {{ deleteConversation: (id: string, options: {includeDescendants?: boolean, waitForReleaseMs?: number}) => Promise<any> }} options
 */
export function createDeleteHandler({ deleteConversation }) {
  return async function handleDelete(req, res) {
    try {
      if (String(req.method ?? '').toUpperCase() !== 'POST') {
        sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 POST' } }, { allow: 'POST' })
        return
      }
      const body = await readJsonBody(req)
      const sessionId = body.sessionId
      if (!isSafeSessionId(sessionId)) {
        sendJson(res, 400, { ok: false, error: { code: 'invalid_session_id', message: '无效的会话 id' } })
        return
      }
      const includeDescendants = body.includeDescendants === true
      // The client archives/stops the session before calling this. Give the
      // Host a short grace period for that release to arrive.
      const waitForReleaseMs = Number.isFinite(body.waitForReleaseMs) ? Math.max(0, Math.min(10000, body.waitForReleaseMs)) : 3000
      const result = await deleteConversation(sessionId, { includeDescendants, waitForReleaseMs })
      if (result.status === 'busy') {
        sendJson(res, 409, {
          ok: false,
          ...result,
          error: { code: 'session_busy', message: '这条对话仍被占用或正在运行，尚未删除。请关闭其他窗口或等待运行结束后重试。' },
        })
        return
      }
      if (result.status === 'failed' || result.status === 'partial') {
        sendJson(res, 500, {
          ok: false,
          ...result,
          error: { code: result.status === 'partial' ? 'partial_delete' : 'delete_failed', message: '部分或全部本地数据删除失败，请查看详情后重试。' },
        })
        return
      }
      sendJson(res, 200, { ok: true, ...result })
    } catch (error) {
      sendFailure(res, error)
    }
  }
}

function sendFailure(res, error) {
  if (error instanceof HttpError) {
    sendJson(res, error.status, { ok: false, error: { code: error.code, message: error.message } })
    return
  }
  if (error instanceof ChatRemovalError) {
    sendJson(res, 400, { ok: false, error: { code: error.code, message: error.message } })
    return
  }
  const message = error instanceof Error ? error.message : String(error)
  sendJson(res, 500, { ok: false, error: { code: 'internal_error', message } })
}

/**
 * Read-only preview of the sessions a descendant-aware delete would target.
 * @param {{ listDescendants: (id: string) => Promise<string[]> }} options
 */
export function createPreviewHandler({ listDescendants }) {
  return async function handlePreview(req, res) {
    try {
      if (String(req.method ?? '').toUpperCase() !== 'POST') {
        sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 POST' } }, { allow: 'POST' })
        return
      }
      const body = await readJsonBody(req)
      if (!isSafeSessionId(body.sessionId)) {
        sendJson(res, 400, { ok: false, error: { code: 'invalid_session_id', message: '无效的会话 id' } })
        return
      }
      const descendants = await listDescendants(body.sessionId)
      sendJson(res, 200, { ok: true, sessionId: body.sessionId, descendants })
    } catch (error) {
      sendFailure(res, error)
    }
  }
}
