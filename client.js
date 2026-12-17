/* global window document fetch */
/**
 * Client half of dsh-archived-chats.
 *
 * Adds three seats:
 *   - settings.section       "已归档的聊天" management page
 *   - settings.section.icon  small icon for its settings nav row
 *   - sidebar.workspaces.session.menu.item   "删除对话" in the Session menu
 *
 * A single shell.overlay host owns the shared delete-confirmation dialog and
 * its toast. No destructive work happens in the browser itself.
 */
window.__ModuleLoader__.load({
  id: 'dsh-archived-chats',
  factory(require) {
    const React = require('react')
    const {
      Fragment, useEffect, useId, useMemo, useRef, useState,
    } = React
    const h = React.createElement

    const NS = 'dsh-archived-chats'
    const DELETE_PATH = '/api/archived-chats/delete'
    const PREVIEW_PATH = '/api/archived-chats/preview'
    const UNGROUPED = '__ungrouped__'

    const zh = {
      nav: '已归档的聊天',
      pageTitle: '已归档的聊天',
      pageSubtitle: '查找已归档的聊天，并恢复你想继续使用的聊天',
      searchPlaceholder: '搜索已归档的聊天',
      searchLabel: '搜索已归档的聊天',
      allProjects: '所有项目',
      projectFilterLabel: '按项目筛选',
      ungrouped: '未分组',
      chatCount: '{n} 个聊天',
      unarchive: '取消归档',
      unarchiving: '正在恢复…',
      delete: '删除',
      unarchiveAria: '取消归档「{title}」',
      deleteAria: '删除对话「{title}」',
      loading: '正在读取已归档的聊天…',
      emptyTitle: '暂无已归档的聊天',
      emptyHint: '在侧栏对话的「…」菜单里选择「归档」后，会出现在这里。',
      noResults: '没有匹配的已归档聊天',
      noResultsHint: '换个关键词或项目筛选试试。',
      clearFilters: '清除筛选',
      untitled: '未命名对话',
      noticeUnarchiveFailed: '取消归档失败：{msg}',
      toastUnarchived: '已取消归档「{title}」',
      toastDeleted: '已永久删除「{title}」',
      deleteMenu: '删除对话',
      dialogTitle: '永久删除这条对话？',
      dialogLead: '“{title}”将从这台电脑移除。',
      dialogScopeTitle: '会删除的内容',
      dialogScopeItems: '对话日志（包括旧格式代际）、归档与置顶记录、Workspace 中的会话登记、投影缓存，以及全文搜索索引中对应条目。',
      dialogIrreversible: '删除后无法在 DSH 中恢复。',
      dialogImmutable: '不会删除你的项目文件或交付物，也不会删除其他对话。',
      dialogAttachments: '共享的图片附件对象由 DSH 单独保存、可能被多条对话共用，本次不会随对话删除。',
      checkDescendants: '同时删除由它派生的 {n} 个子会话（子代理等）',
      previewLoading: '正在检查是否有派生会话…',
      previewFailed: '无法确认派生会话；删除时只会删这一条对话。',
      cancel: '取消',
      close: '关闭',
      confirmDelete: '永久删除',
      deleting: '正在删除…',
      errorBusy: '这条对话仍被占用或正在运行，尚未删除。请关闭其他窗口或等待运行结束后重试。',
      errorDelete: '删除失败：{msg}',
      errorArchiving: '准备删除失败：{msg}',
      errorPreviewFailed: '无法检查派生会话：{msg}',
      unnamedWorkspace: '未命名项目',
    }

    const en = {
      nav: 'Archived chats',
      pageTitle: 'Archived chats',
      pageSubtitle: 'Find archived chats and restore the ones you want to keep using',
      searchPlaceholder: 'Search archived chats',
      searchLabel: 'Search archived chats',
      allProjects: 'All projects',
      projectFilterLabel: 'Filter by project',
      ungrouped: 'Ungrouped',
      chatCount: '{n} chats',
      unarchive: 'Unarchive',
      unarchiving: 'Restoring…',
      delete: 'Delete',
      unarchiveAria: 'Unarchive “{title}”',
      deleteAria: 'Delete chat “{title}”',
      loading: 'Loading archived chats…',
      emptyTitle: 'No archived chats',
      emptyHint: 'Archive a chat from its “…” menu in the sidebar and it will show up here.',
      noResults: 'No matching archived chats',
      noResultsHint: 'Try another keyword or project filter.',
      clearFilters: 'Clear filters',
      untitled: 'Untitled chat',
      noticeUnarchiveFailed: 'Could not unarchive: {msg}',
      toastUnarchived: 'Unarchived “{title}”',
      toastDeleted: 'Permanently deleted “{title}”',
      deleteMenu: 'Delete chat',
      dialogTitle: 'Permanently delete this chat?',
      dialogLead: '“{title}” will be removed from this computer.',
      dialogScopeTitle: 'What will be deleted',
      dialogScopeItems: 'The conversation log (including older format generations), archive and pin entries, its Workspace account, projection cache, and the matching full-text search index entries.',
      dialogIrreversible: 'It cannot be recovered in DSH after deletion.',
      dialogImmutable: 'Your project files and deliverables will not be deleted, and other chats are untouched.',
      dialogAttachments: 'Shared image attachment objects are stored separately by DSH and may be used by several chats; they are not deleted with this chat.',
      checkDescendants: 'Also delete its {n} derived child sessions (subagents, etc.)',
      previewLoading: 'Checking for derived sessions…',
      previewFailed: 'Could not check for derived sessions; only this chat will be deleted.',
      cancel: 'Cancel',
      close: 'Close',
      confirmDelete: 'Delete permanently',
      deleting: 'Deleting…',
      errorBusy: 'This chat is still in use or running, so it has not been deleted. Close other windows or wait for it to stop, then try again.',
      errorDelete: 'Delete failed: {msg}',
      errorArchiving: 'Could not prepare the chat for deletion: {msg}',
      errorPreviewFailed: 'Could not check derived sessions: {msg}',
      unnamedWorkspace: 'Untitled project',
    }

    const CSS = `
.dsh-ac-page {
  display: flex; flex-direction: column; gap: 18px;
  width: 100%; min-width: 0; padding: 8px 0 28px;
  color: var(--dsw-alias-label-primary);
  font-family: inherit; font-size: 14px; line-height: 1.45;
}
.dsh-ac-page *, .dsh-ac-dialog *, .dsh-ac-toast { box-sizing: border-box; }
.dsh-ac-head { display: flex; flex-direction: column; gap: 6px; }
.dsh-ac-title { margin: 0; font-size: 22px; line-height: 30px; font-weight: 500; letter-spacing: -0.01em; }
.dsh-ac-subtitle { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
.dsh-ac-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.dsh-ac-search { position: relative; flex: 1 1 300px; min-width: 200px; }
.dsh-ac-searchIcon { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); display: flex; color: var(--dsw-alias-label-secondary); pointer-events: none; }
.dsh-ac-search input {
  width: 100%; height: 40px; padding: 0 14px 0 36px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px;
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 13px; outline: none;
}
.dsh-ac-search input::placeholder { color: var(--dsw-alias-label-secondary); opacity: 0.82; }
.dsh-ac-search input:focus-visible { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent); }
.dsh-ac-project {
  display: flex; align-items: center; gap: 7px; height: 40px; padding: 0 10px 0 12px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px;
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
  font-size: 13px;
}
.dsh-ac-project:focus-within { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent); }
.dsh-ac-projectIcon { display: flex; color: var(--dsw-alias-label-secondary); }
.dsh-ac-project select {
  appearance: none; -webkit-appearance: none; max-width: 190px;
  border: 0; outline: 0; background: transparent; color: inherit;
  font: inherit; padding: 0 2px; cursor: pointer;
}
.dsh-ac-project select option { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-overlay); }
.dsh-ac-chevron { display: flex; color: var(--dsw-alias-label-secondary); pointer-events: none; }

.dsh-ac-group { display: flex; flex-direction: column; }
.dsh-ac-groupHead { display: flex; align-items: center; gap: 8px; padding: 0 2px 10px; }
.dsh-ac-folder { display: flex; color: var(--dsw-alias-label-primary); }
.dsh-ac-groupName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; }
.dsh-ac-count { margin-left: auto; flex: none; padding-left: 12px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; font-weight: 400; }
.dsh-ac-list { border-top: 1px solid var(--dsw-alias-border-l1); }
.dsh-ac-row { display: flex; align-items: center; gap: 16px; padding: 15px 4px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.dsh-ac-rowMain { flex: 1; min-width: 0; }
.dsh-ac-rowTitle { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; line-height: 22px; font-weight: 500; }
.dsh-ac-rowMeta { margin-top: 3px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 18px; overflow-wrap: anywhere; }
.dsh-ac-rowActions { display: flex; gap: 8px; flex: none; }
.dsh-ac-btn {
  height: 34px; padding: 0 14px; border: 0; border-radius: 10px;
  font: inherit; font-size: 13px; line-height: 1; white-space: nowrap;
  color: var(--dsw-alias-label-primary); cursor: pointer;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
  transition: background-color 120ms ease, opacity 120ms ease;
}
.dsh-ac-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent); }
.dsh-ac-btnDanger { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 15%, transparent); }
.dsh-ac-btnDanger:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 24%, transparent); }
.dsh-ac-btnSolidDanger { color: var(--dsw-alias-bg-base); background: var(--dsw-alias-state-error-primary); }
.dsh-ac-btnSolidDanger:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 88%, #000); }
.dsh-ac-btn:disabled { opacity: 0.5; cursor: default; }
.dsh-ac-btn:focus-visible, .dsh-ac-close:focus-visible, .dsh-ac-menuItem:focus-visible, .dsh-ac-linkBtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-ac-notice { padding: 10px 12px; border-radius: 10px; color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); font-size: 13px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }

.dsh-ac-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 54px 20px; text-align: center; color: var(--dsw-alias-label-secondary); border: 1px dashed var(--dsw-alias-border-l1); border-radius: 14px; }
.dsh-ac-emptyIcon { display: flex; margin-bottom: 4px; opacity: 0.75; }
.dsh-ac-emptyTitle { margin: 0; color: var(--dsw-alias-label-primary); font-size: 15px; font-weight: 500; }
.dsh-ac-emptyHint { margin: 0; max-width: 420px; font-size: 13px; line-height: 1.7; }
.dsh-ac-linkBtn { border: 0; padding: 4px 6px; background: transparent; color: var(--dsw-alias-brand-primary); font: inherit; font-size: 13px; cursor: pointer; border-radius: 6px; }
.dsh-ac-loading { padding: 36px 8px; color: var(--dsw-alias-label-secondary); font-size: 13px; }

.dsh-ac-menuItem { display: flex; align-items: center; width: 100%; box-sizing: border-box; border: 0; border-radius: 8px; background: transparent; padding: 8px 10px; color: var(--dsw-alias-state-error-primary); font: inherit; font-size: 13px; line-height: 1.4; text-align: left; white-space: nowrap; cursor: pointer; }
.dsh-ac-menuItem:hover { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }

.dsh-ac-backdrop { position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(0, 0, 0, 0.46); }
.dsh-ac-dialog { width: min(540px, 100%); max-height: calc(100vh - 48px); overflow: auto; padding: 22px 24px 20px; border-radius: 16px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3); outline: none; }
.dsh-ac-dialogHead { display: flex; align-items: flex-start; gap: 12px; }
.dsh-ac-dialogTitle { flex: 1; margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; }
.dsh-ac-close { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; margin: -3px -5px 0 0; padding: 0; border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 20px; line-height: 1; cursor: pointer; }
.dsh-ac-close:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent); color: var(--dsw-alias-label-primary); }
.dsh-ac-close:disabled { opacity: 0.45; cursor: default; }
.dsh-ac-dialogLead { margin: 12px 0 14px; font-size: 14px; line-height: 1.55; overflow-wrap: anywhere; }
.dsh-ac-scope { display: flex; flex-direction: column; gap: 5px; padding: 11px 13px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 22%, transparent); border-radius: 12px; background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); font-size: 13px; line-height: 1.55; }
.dsh-ac-scopeTitle { font-weight: 600; }
.dsh-ac-scopeText { color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.dsh-ac-irreversible { color: var(--dsw-alias-state-error-primary); }
.dsh-ac-muted { margin: 11px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 1.55; }
.dsh-ac-check { display: flex; align-items: flex-start; gap: 8px; margin-top: 12px; font-size: 13px; line-height: 1.5; cursor: pointer; }
.dsh-ac-check input { flex: none; width: 15px; height: 15px; margin: 2px 0 0; accent-color: var(--dsw-alias-brand-primary); }
.dsh-ac-previewNote { margin-top: 10px; font-size: 12.5px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dsh-ac-error { margin-top: 12px; padding: 9px 11px; border-radius: 10px; color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 11%, transparent); font-size: 13px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-ac-dialogActions { display: flex; justify-content: flex-end; gap: 8px; padding-top: 18px; }
.dsh-ac-dialogActions .dsh-ac-btn { height: 36px; padding: 0 16px; }

.dsh-ac-toast { position: fixed; left: 50%; bottom: 24px; z-index: 2147483001; max-width: min(560px, calc(100vw - 32px)); transform: translateX(-50%); padding: 10px 16px; border-radius: 999px; background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-base); box-shadow: 0 8px 28px rgba(0, 0, 0, 0.24); font-size: 13px; line-height: 1.4; text-align: center; overflow-wrap: anywhere; }

@media (max-width: 560px) {
  .dsh-ac-row { align-items: flex-start; flex-direction: column; gap: 10px; }
  .dsh-ac-rowActions { width: 100%; }
  .dsh-ac-rowActions .dsh-ac-btn { flex: 1; }
  .dsh-ac-backdrop { padding: 14px; }
  .dsh-ac-dialog { padding: 18px 16px 16px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-ac-btn { transition: none; }
}
`

    function tr(t, key, vars) {
      let out = t(key)
      if (vars !== undefined) {
        for (const name of Object.keys(vars)) out = out.split('{' + name + '}').join(String(vars[name]))
      }
      return out
    }

    function errorText(error) {
      return error && error.message ? error.message : String(error)
    }


    async function postJson(apiPath, body) {
      let response
      try {
        response = await fetch(new URL(apiPath, document.baseURI), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      } catch (error) {
        const wrapped = new Error(errorText(error))
        wrapped.code = 'network_error'
        throw wrapped
      }
      let data = null
      try { data = await response.json() } catch { /* mapped below */ }
      if (!response.ok || !data || data.ok !== true) {
        const message = data && data.error && data.error.message ? data.error.message : 'HTTP ' + response.status
        const wrapped = new Error(message)
        wrapped.code = data && data.error ? data.error.code : 'http_error'
        wrapped.status = response.status
        wrapped.data = data
        throw wrapped
      }
      return data
    }

    function createHub() {
      let snapshot = { request: null, toast: null }
      let seq = 0
      const listeners = new Set()
      const emit = () => {
        for (const listener of [...listeners]) {
          try { listener() } catch { /* one bad subscriber must not block hub updates */ }
        }
      }
      return {
        getSnapshot() { return snapshot },
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
        openDelete(request) {
          snapshot = { ...snapshot, request: { ...request, nonce: ++seq } }
          emit()
        },
        closeDelete() {
          if (snapshot.request === null) return
          snapshot = { ...snapshot, request: null }
          emit()
        },
        showToast(message) {
          snapshot = { ...snapshot, toast: { id: ++seq, message } }
          emit()
        },
        clearToast(id) {
          if (snapshot.toast !== null && snapshot.toast.id === id) {
            snapshot = { ...snapshot, toast: null }
            emit()
          }
        },
      }
    }

    function useHubState(hub) {
      const [state, setState] = useState(() => hub.getSnapshot())
      useEffect(() => hub.subscribe(() => setState(hub.getSnapshot())), [hub])
      return state
    }

    function formatWhen(updatedAt, activeLocale) {
      if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt <= 0) return ''
      try {
        const locale = typeof activeLocale === 'string' && activeLocale.toLowerCase().startsWith('zh') ? 'zh-CN' : activeLocale
        return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(updatedAt))
      } catch {
        try { return new Date(updatedAt).toLocaleString() } catch { return '' }
      }
    }

    function ArchiveGlyph({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 36 36', fill: 'none',
        xmlns: 'http://www.w3.org/2000/svg', 'aria-hidden': true, focusable: 'false',
      },
      h('rect', { x: 6.5, y: 9.2, width: 23, height: 5.4, rx: 1.9, fill: 'currentColor' }),
      h('path', { d: 'M8.8 15.4h19.4v11.9a2.5 2.5 0 0 1-2.5 2.5H11.3a2.5 2.5 0 0 1-2.5-2.5V15.4Z', fill: 'color-mix(in srgb, currentColor 13%, transparent)', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }),
      h('path', { d: 'M12.6 18.9a2.1 2.1 0 0 1 2.1-2.1h6.6a2.1 2.1 0 0 1 2.1 2.1v3.5a2.1 2.1 0 0 1-2.1 2.1h-4.1l-2.8 2.2v-2.5a2.1 2.1 0 0 1-1.8-2.1v-3.2Z', fill: 'currentColor' }),
      h('circle', { cx: 15.8, cy: 20.6, r: 0.95, fill: 'var(--dsw-alias-bg-overlay)' }),
      h('circle', { cx: 18.8, cy: 20.6, r: 0.95, fill: 'var(--dsw-alias-bg-overlay)' }),
      h('circle', { cx: 21.8, cy: 20.6, r: 0.95, fill: 'var(--dsw-alias-bg-overlay)' }))
    }

    function SearchIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', 'aria-hidden': true, focusable: 'false' },
        h('circle', { cx: 11, cy: 11, r: 7 }),
        h('path', { d: 'm20 20-3.6-3.6' }))
    }

    function FolderIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M3.5 7.8A1.8 1.8 0 0 1 5.3 6h4l2 2.1h7.4a1.8 1.8 0 0 1 1.8 1.8v7.3a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8V7.8Z' }))
    }

    function ChevronIcon() {
      return h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'm6 9 6 6 6-6' }))
    }

    function EmptyState({ kind, t, hasFilters, onClear }) {
      const isEmpty = kind === 'empty'
      return h('div', { className: 'dsh-ac-empty' },
        h('span', { className: 'dsh-ac-emptyIcon' }, h(ArchiveGlyph, { size: 36 })),
        h('p', { className: 'dsh-ac-emptyTitle' }, isEmpty ? t('emptyTitle') : t('noResults')),
        h('p', { className: 'dsh-ac-emptyHint' }, isEmpty ? t('emptyHint') : t('noResultsHint')),
        !isEmpty && hasFilters ? h('button', { type: 'button', className: 'dsh-ac-linkBtn', onClick: onClear }, t('clearFilters')) : null)
    }

    function ArchivedChatsPage({ ctx, t, hub, useWorkspaces, useSessions }) {
      const headingId = useId()
      const workspaces = useWorkspaces(state => state)
      const sessions = useSessions(state => state)
      const [query, setQuery] = useState('')
      const [projectFilter, setProjectFilter] = useState('all')
      const [pendingId, setPendingId] = useState(null)
      const [notice, setNotice] = useState(null)

      const archivedIds = Array.isArray(workspaces && workspaces.archivedSessionIds) ? workspaces.archivedSessionIds : []
      const workspaceItems = Array.isArray(workspaces && workspaces.items) ? workspaces.items : []
      const byId = (sessions && sessions.byId) || {}

      const workspaceBySession = useMemo(() => {
        const map = new Map()
        for (const workspace of workspaceItems) {
          for (const id of workspace.sessionIds || []) map.set(id, workspace)
        }
        return map
      }, [workspaceItems])

      const rows = useMemo(() => {
        const list = []
        for (let index = 0; index < archivedIds.length; index++) {
          const id = archivedIds[index]
          const summary = byId[id]
          const workspace = workspaceBySession.get(id) || null
          list.push({
            id,
            index,
            title: summary && (summary.displayTitle || summary.title) ? (summary.displayTitle || summary.title) : id,
            updatedAt: summary ? summary.updatedAt : undefined,
            running: Boolean(summary && summary.running),
            missing: !summary,
            workspaceKey: workspace ? workspace.workspaceId : UNGROUPED,
            workspaceTitle: workspace ? workspace.title : t('ungrouped'),
            workspacePath: workspace && workspace.path ? workspace.path : '',
          })
        }
        return list
      }, [archivedIds, byId, workspaceBySession, t])

      const projectOptions = useMemo(() => {
        const map = new Map()
        for (const row of rows) {
          if (!map.has(row.workspaceKey)) map.set(row.workspaceKey, row.workspaceTitle)
        }
        return [...map.entries()].map(([value, label]) => ({ value, label }))
      }, [rows])

      useEffect(() => {
        if (projectFilter !== 'all' && !projectOptions.some(option => option.value === projectFilter)) setProjectFilter('all')
      }, [projectFilter, projectOptions])

      const filteredRows = useMemo(() => {
        const needle = query.trim().toLowerCase()
        const matches = rows.filter(row => {
          if (projectFilter !== 'all' && row.workspaceKey !== projectFilter) return false
          if (needle === '') return true
          return [row.title, row.workspaceTitle, row.workspacePath].some(value => String(value || '').toLowerCase().includes(needle))
        })
        return matches.slice().sort((a, b) => {
          const at = typeof a.updatedAt === 'number' ? a.updatedAt : 0
          const bt = typeof b.updatedAt === 'number' ? b.updatedAt : 0
          return bt - at || a.index - b.index
        })
      }, [rows, query, projectFilter])

      const groups = useMemo(() => {
        const map = new Map()
        const ordered = []
        for (const row of filteredRows) {
          let group = map.get(row.workspaceKey)
          if (!group) {
            group = { key: row.workspaceKey, title: row.workspaceTitle, rows: [] }
            map.set(row.workspaceKey, group)
            ordered.push(group)
          }
          group.rows.push(row)
        }
        return ordered
      }, [filteredRows])

      const hasFilters = query.trim() !== '' || projectFilter !== 'all'
      const ready = (!workspaces || workspaces.phase !== 'pending') && (!sessions || sessions.phase !== 'pending')
      const activeLocale = ctx.locale.getSnapshot ? ctx.locale.getSnapshot().active : undefined

      async function unarchive(row) {
        setNotice(null)
        setPendingId(row.id)
        try {
          await ctx.uiWorkspace.unarchiveSession(row.id)
          hub.showToast(tr(t, 'toastUnarchived', { title: row.title }))
        } catch (error) {
          setNotice({ message: tr(t, 'noticeUnarchiveFailed', { msg: errorText(error) }) })
        } finally {
          setPendingId(null)
        }
      }

      function clearFilters() { setQuery(''); setProjectFilter('all') }

      let body
      if (!ready) {
        body = h('div', { className: 'dsh-ac-loading', role: 'status' }, t('loading'))
      } else if (rows.length === 0) {
        body = h(EmptyState, { kind: 'empty', t, hasFilters: false })
      } else if (filteredRows.length === 0) {
        body = h(EmptyState, { kind: 'no-results', t, hasFilters, onClear: clearFilters })
      } else {
        body = h('div', { className: 'dsh-ac-groups' }, groups.map(group => {
          const groupHeadingId = headingId + '-group-' + encodeURIComponent(group.key)
          return h('section', { key: group.key, className: 'dsh-ac-group', 'aria-labelledby': groupHeadingId },
            h('div', { className: 'dsh-ac-groupHead' },
              h('span', { className: 'dsh-ac-folder' }, h(FolderIcon, { size: 17 })),
              h('span', { id: groupHeadingId, className: 'dsh-ac-groupName' }, group.title),
              h('span', { className: 'dsh-ac-count' }, tr(t, 'chatCount', { n: group.rows.length }))),
            h('div', { className: 'dsh-ac-list' }, group.rows.map(row => {
              const when = formatWhen(row.updatedAt, activeLocale)
              const pending = pendingId === row.id
              const titleForAria = row.title
              return h('article', { key: row.id, className: 'dsh-ac-row' },
                h('div', { className: 'dsh-ac-rowMain' },
                  h('div', { className: 'dsh-ac-rowTitle', title: row.title }, row.title),
                  h('div', { className: 'dsh-ac-rowMeta' }, when)),
                h('div', { className: 'dsh-ac-rowActions' },
                  h('button', {
                    type: 'button', className: 'dsh-ac-btn', disabled: pending,
                    'aria-label': tr(t, 'unarchiveAria', { title: titleForAria }),
                    onClick: () => { void unarchive(row) },
                  }, pending ? t('unarchiving') : t('unarchive')),
                  h('button', {
                    type: 'button', className: 'dsh-ac-btn dsh-ac-btnDanger', disabled: pending,
                    'aria-label': tr(t, 'deleteAria', { title: titleForAria }),
                    onClick: () => hub.openDelete({ sessionId: row.id, displayTitle: row.title }),
                  }, t('delete'))))
            })))
        }))
      }

      return h('section', { className: 'dsh-ac-page', 'aria-labelledby': headingId },
        h('header', { className: 'dsh-ac-head' },
          h('h2', { id: headingId, className: 'dsh-ac-title' }, t('pageTitle')),
          h('p', { className: 'dsh-ac-subtitle' }, t('pageSubtitle'))),
        h('div', { className: 'dsh-ac-toolbar' },
          h('div', { className: 'dsh-ac-search' },
            h('span', { className: 'dsh-ac-searchIcon' }, h(SearchIcon)),
            h('input', {
              type: 'search', value: query, placeholder: t('searchPlaceholder'),
              'aria-label': t('searchLabel'), spellCheck: false,
              onChange: event => setQuery(event.target.value),
            })),
          h('label', { className: 'dsh-ac-project' },
            h('span', { className: 'dsh-ac-projectIcon' }, h(FolderIcon, { size: 16 })),
            h('select', {
              'aria-label': t('projectFilterLabel'), value: projectFilter,
              onChange: event => setProjectFilter(event.target.value),
            }, h('option', { value: 'all' }, t('allProjects')),
              projectOptions.map(option => h('option', { key: option.value, value: option.value }, option.label))),
            h('span', { className: 'dsh-ac-chevron' }, h(ChevronIcon)))),
        notice ? h('div', { className: 'dsh-ac-notice', role: 'alert' }, notice.message) : null,
        body)
    }

    function DeleteDialogHost({ ctx, t, hub }) {
      const snap = useHubState(hub)
      const request = snap.request
      const [preview, setPreview] = useState({ status: 'idle', ids: [] })
      const [includeDescendants, setIncludeDescendants] = useState(true)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const dialogRef = useRef(null)
      const previousFocusRef = useRef(null)
      const busyRef = useRef(false)
      busyRef.current = busy
      const titleId = useId()

      useEffect(() => {
        if (!request) return undefined
        let cancelled = false
        setPreview({ status: 'loading', ids: [] })
        setIncludeDescendants(true)
        setBusy(false)
        setError('')
        postJson(PREVIEW_PATH, { sessionId: request.sessionId }).then(data => {
          if (cancelled) return
          const ids = Array.isArray(data.descendants) ? data.descendants : []
          setPreview({ status: 'ready', ids })
          setIncludeDescendants(ids.length > 0)
        }).catch(err => {
          if (cancelled) return
          setPreview({ status: 'error', ids: [] })
          setIncludeDescendants(false)
          setError(tr(t, 'errorPreviewFailed', { msg: errorText(err) }))
        })
        return () => { cancelled = true }
      }, [request && request.nonce])

      useEffect(() => {
        if (!snap.toast) return undefined
        const timer = window.setTimeout(() => hub.clearToast(snap.toast.id), 4200)
        return () => window.clearTimeout(timer)
      }, [snap.toast && snap.toast.id, hub])

      useEffect(() => {
        if (!request) return undefined
        previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        const frame = window.requestAnimationFrame(() => {
          const root = dialogRef.current
          if (!root) return
          const initial = root.querySelector('[data-autofocus]')
          if (initial instanceof HTMLElement) initial.focus()
        })

        function onKeyDown(event) {
          if (event.key === 'Escape') {
            if (!busyRef.current) {
              event.preventDefault()
              event.stopPropagation()
              hub.closeDelete()
            }
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root) return
          const nodes = Array.from(root.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
          )).filter(node => node instanceof HTMLElement && node.tabIndex !== -1)
          if (nodes.length === 0) { event.preventDefault(); return }
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          const active = document.activeElement
          if (!root.contains(active)) { event.preventDefault(); first.focus(); return }
          if (event.shiftKey && active === first) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus() }
        }

        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          window.cancelAnimationFrame(frame)
          document.removeEventListener('keydown', onKeyDown, true)
          const previous = previousFocusRef.current
          if (previous && typeof previous.focus === 'function') {
            try { previous.focus() } catch { /* the trigger may have been removed after deletion */ }
          }
        }
      }, [request && request.nonce, hub])

      async function confirmDelete() {
        if (!request || busyRef.current) return
        setBusy(true)
        setError('')
        try {
          await ctx.uiWorkspace.archiveSession(request.sessionId, { stopActivity: true })
        } catch (err) {
          setError(tr(t, 'errorArchiving', { msg: errorText(err) }))
          setBusy(false)
          return
        }
        try {
          await postJson(DELETE_PATH, {
            sessionId: request.sessionId,
            includeDescendants: Boolean(includeDescendants && preview.status === 'ready' && preview.ids.length > 0),
            waitForReleaseMs: 3000,
          })
          hub.closeDelete()
          hub.showToast(tr(t, 'toastDeleted', { title: request.displayTitle || request.sessionId }))
        } catch (err) {
          setError(err && err.code === 'session_busy' ? t('errorBusy') : tr(t, 'errorDelete', { msg: errorText(err) }))
          setBusy(false)
        }
      }

      const ready = preview.status === 'ready'
      const descendants = preview.ids || []
      const deleteDisabled = busy || preview.status === 'loading'

      return h(Fragment, null,
        h('style', { 'data-dsh-archived-chats': 'styles' }, CSS),
        snap.toast ? h('div', { className: 'dsh-ac-toast', role: 'status' }, snap.toast.message) : null,
        request ? h('div', {
          className: 'dsh-ac-backdrop',
          onMouseDown: event => { if (event.target === event.currentTarget && !busyRef.current) hub.closeDelete() },
        }, h('div', {
          ref: dialogRef, className: 'dsh-ac-dialog', role: 'dialog', 'aria-modal': 'true',
          'aria-labelledby': titleId, tabIndex: -1,
        },
        h('div', { className: 'dsh-ac-dialogHead' },
          h('h2', { id: titleId, className: 'dsh-ac-dialogTitle' }, t('dialogTitle')),
          h('button', { type: 'button', className: 'dsh-ac-close', 'aria-label': t('close'), disabled: busy, onClick: () => hub.closeDelete() }, '×')),
        h('p', { className: 'dsh-ac-dialogLead' }, tr(t, 'dialogLead', { title: request.displayTitle || request.sessionId })),
        h('div', { className: 'dsh-ac-scope' },
          h('span', { className: 'dsh-ac-scopeTitle' }, t('dialogScopeTitle')),
          h('span', { className: 'dsh-ac-scopeText' }, t('dialogScopeItems')),
          h('span', { className: 'dsh-ac-scopeText dsh-ac-irreversible' }, t('dialogIrreversible'))),
        h('p', { className: 'dsh-ac-muted' }, t('dialogImmutable')),
        h('p', { className: 'dsh-ac-muted' }, t('dialogAttachments')),
        preview.status === 'loading' ? h('p', { className: 'dsh-ac-previewNote', role: 'status' }, t('previewLoading')) : null,
        preview.status === 'error' ? h('p', { className: 'dsh-ac-previewNote' }, t('previewFailed')) : null,
        ready && descendants.length > 0
          ? h('label', { className: 'dsh-ac-check' },
            h('input', {
              type: 'checkbox', checked: includeDescendants, disabled: busy,
              onChange: event => setIncludeDescendants(event.target.checked),
            }),
            h('span', null, tr(t, 'checkDescendants', { n: descendants.length })))
          : null,
        error ? h('div', { className: 'dsh-ac-error', role: 'alert' }, error) : null,
        h('div', { className: 'dsh-ac-dialogActions' },
          h('button', { type: 'button', className: 'dsh-ac-btn', 'data-autofocus': '', disabled: busy, onClick: () => hub.closeDelete() }, t('cancel')),
          h('button', { type: 'button', className: 'dsh-ac-btn dsh-ac-btnSolidDanger', disabled: deleteDisabled, onClick: () => { void confirmDelete() } }, busy ? t('deleting') : t('confirmDelete'))))
        ) : null)
    }

    function SessionDeleteMenuItem({ sessionId, displayTitle, useMenuOpenState, useSessions, hub, t }) {
      const [, setMenuOpen] = useMenuOpenState()
      const summary = useSessions(state => state.byId[sessionId])
      if (summary && summary.blank) return null
      const title = summary && (summary.displayTitle || summary.title) ? (summary.displayTitle || summary.title) : (displayTitle || sessionId)
      return h('button', {
        type: 'button', role: 'menuitem', className: 'dsh-ac-menuItem',
        onClick: () => {
          setMenuOpen(false)
          hub.openDelete({ sessionId, displayTitle: title })
        },
      }, t('deleteMenu'))
    }

    return {
      inject: ['slots', 'locale', 'uiWorkspace', 'sessions'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-archived-chats: locale')
        const t = ctx.locale.bind(NS)
        const hub = createHub()

        ctx.effect(
          () => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay', id: 'dsh-archived-chats-dialog', order: 900,
          }, props => h(DeleteDialogHost, { ...props, ctx, t, hub }))),
          'dsh-archived-chats: dialog host',
        )

        ctx.effect(
          () => ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section', id: 'archived-chats', order: 30,
            label: () => t('nav'),
          }, props => h(ArchivedChatsPage, { ...props, ctx, t, hub }))),
          'dsh-archived-chats: settings section',
        )

        ctx.effect(
          () => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
            name: 'settings.section.icon', id: 'archived-chats',
            label: () => t('nav'),
          }, props => h('span', { style: { display: 'inline-flex' } }, h(ArchiveGlyph, { size: props.size || 16 })))),
          'dsh-archived-chats: settings icon',
        )

        ctx.effect(
          () => ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
            name: 'sidebar.workspaces.session.menu.item', id: 'dsh-archived-chats.delete', order: 500,
          }, props => h(SessionDeleteMenuItem, { ...props, hub, t }))),
          'dsh-archived-chats: session menu delete',
        )

      },
    }
  },
})
