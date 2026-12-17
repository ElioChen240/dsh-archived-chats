/**
 * Host half of dsh-archived-chats.
 *
 * Owns every destructive operation: the Client only calls two authenticated
 * JSON routes on the Host WebServer. Deleting a conversation is never
 * delegated to the browser, and no path/shell input is accepted from it.
 */
import os from 'node:os'
import path from 'node:path'
import { createChatRemoval } from './lib/removal.js'
import { createDeleteHandler, createPreviewHandler, DELETE_PATH, PREVIEW_PATH } from './lib/http.js'

export const inject = ['sessions', 'sessionPersistence', 'workspaceRegistry', 'webServer']

export function apply(ctx) {
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const sessionQuery = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : ctx.sessionQuery
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents
  const removal = createChatRemoval({
    sessionPersistence: ctx.sessionPersistence,
    workspaceRegistry: ctx.workspaceRegistry,
    sessions: ctx.sessions,
    agents,
    sessionQuery,
    dshHome,
    logger: ctx.logger,
    waitForReleaseMs: 3000,
  })

  const handleDelete = createDeleteHandler({ deleteConversation: removal.deleteConversation })
  const handlePreview = createPreviewHandler({ listDescendants: removal.listDescendants })

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: DELETE_PATH,
      // Default auth is required: the Connection applies its origin/credential policy.
      handler: handleDelete,
    }),
    'dsh-archived-chats: delete route',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: PREVIEW_PATH,
      handler: handlePreview,
    }),
    'dsh-archived-chats: preview route',
  )
}
