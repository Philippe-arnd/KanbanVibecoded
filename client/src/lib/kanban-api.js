// Generated from docs/openapi.json by `npm run docs:generate`: do not edit.
// The client of the Kanban API: no dependency, works in a browser and in Node.
// Copy this file into your own project.

/** @typedef {{ signal?: AbortSignal, keepalive?: boolean }} RequestOptions */

/** A refused request. Branch on `code`; `message` says how to fix it. */
export class KanbanApiError extends Error {
  constructor(status, error) {
    super(error?.message ?? `HTTP ${status}`)
    this.name = 'KanbanApiError'
    this.status = status
    this.code = error?.code ?? 'unknown'
    /** The rest of the answer, e.g. `current` on a conflict. */
    this.details = error ?? {}
  }
}

/**
 * @param {object} [settings]
 * @param {string} [settings.baseUrl] The instance, e.g. https://kanban.example.org. Default: this site.
 * @param {string} [settings.token] A personal access token. Default: the browser's session.
 * @param {string} [settings.client] Your app's name and version, shown in the activity log.
 * @param {typeof fetch} [settings.fetch]
 */
export function createKanbanApi({ baseUrl = '', token, client, fetch: send } = {}) {
  async function call(method, path, { body, query, signal, keepalive } = {}) {
    const given = Object.entries(query ?? {}).filter(([, value]) => value !== undefined)
    const search = given.length > 0 ? `?${new URLSearchParams(given)}` : ''
    const headers = {}
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = `Bearer ${token}`
    if (client) headers['X-Client'] = client
    const res = await (send ?? fetch)(`${baseUrl}/api/v1${path}${search}`, {
      method,
      headers,
      // A string is sent as it is: an exported file, already JSON.
      body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
      credentials: token ? 'omit' : 'same-origin',
      signal,
      keepalive,
    })
    if (!res.ok) {
      const answer = await res.json().catch(() => null)
      throw new KanbanApiError(res.status, answer?.error)
    }
    return res.json()
  }

  return {
    /**
     * Columns, boards and limits. Any token.
     * @param {RequestOptions} [options]
     * @returns {Promise<{ columns: Array<{ id: 'today' | 'tomorrow' | 'week' | 'month' | 'later', title: string }>, types: Array<{ id: 'pro' | 'perso', title: string }>, limits: { titleLength: number, subtasks: number, trashDays: number, activityDays: number } }>}
     */
    getMeta: (options) => call('GET', `/meta`, { ...options }),
    /**
     * List tasks, in board order. Any token.
     * @param {{ columnId?: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type?: 'pro' | 'perso', completed?: 'true' | 'false', q?: string, limit?: number, cursor?: string }} [query]
     * @param {RequestOptions} [options]
     * @returns {Promise<{ items: Array<{ id: string, title: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, subtasks: Array<{ id: string, title: string, completed: boolean }>, createdAt: string | null, updatedAt: string, unreadable: boolean }>, nextCursor: string | null }>}
     */
    listTasks: (query, options) => call('GET', `/tasks`, { query, ...options }),
    /**
     * Create a task. Answers 201, or 200 when a task with this id already existed. Needs a token with write access.
     * @param {{ id?: string, title: string, columnId?: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type?: 'pro' | 'perso', completed?: boolean, subtasks?: Array<{ id?: string, title: string, completed?: boolean }>, position?: number }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ id: string, title: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, subtasks: Array<{ id: string, title: string, completed: boolean }>, createdAt: string | null, updatedAt: string, unreadable: boolean }>}
     */
    createTask: (body, options) => call('POST', `/tasks`, { body, ...options }),
    /**
     * Move tasks to the trash. Ids that are not on the board are ignored. The trash is emptied after 30 days. Needs a token with write access.
     * @param {{ ids: Array<string> }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ deleted: Array<string> }>}
     */
    deleteTasks: (body, options) => call('DELETE', `/tasks`, { body, ...options }),
    /**
     * Several operations at once, all or nothing. Needs a token with write access.
     * @param {{ operations: Array<{ op: 'create', id?: string, title: string, columnId?: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type?: 'pro' | 'perso', completed?: boolean, subtasks?: Array<{ id?: string, title: string, completed?: boolean }>, position?: number } | { op: 'update', id: string, title?: string, columnId?: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type?: 'pro' | 'perso', completed?: boolean, subtasks?: Array<{ id?: string, title: string, completed?: boolean }>, position?: number, ifUpdatedAt?: string } | { op: 'move', id: string, columnId?: 'today' | 'tomorrow' | 'week' | 'month' | 'later', before?: string, after?: string, ifUpdatedAt?: string } | { op: 'delete', ids: Array<string> }> }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ results: Array<{ id: string, title: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, subtasks: Array<{ id: string, title: string, completed: boolean }>, createdAt: string | null, updatedAt: string, unreadable: boolean } | { deleted: Array<string> }> }>}
     */
    batchTasks: (body, options) => call('POST', `/tasks/batch`, { body, ...options }),
    /**
     * Move the completed tasks of a column to the trash. Needs a token with write access.
     * @param {{ columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso' }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ deleted: Array<string> }>}
     */
    clearCompleted: (body, options) => call('POST', `/tasks/clear-completed`, { body, ...options }),
    /**
     * Read a task. Any token.
     * @param {string} id
     * @param {RequestOptions} [options]
     * @returns {Promise<{ id: string, title: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, subtasks: Array<{ id: string, title: string, completed: boolean }>, createdAt: string | null, updatedAt: string, unreadable: boolean }>}
     */
    getTask: (id, options) => call('GET', `/tasks/${encodeURIComponent(id)}`, { ...options }),
    /**
     * Change a task. Only the fields you send change. Needs a token with write access.
     * @param {string} id
     * @param {{ title?: string, columnId?: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type?: 'pro' | 'perso', completed?: boolean, subtasks?: Array<{ id?: string, title: string, completed?: boolean }>, position?: number, ifUpdatedAt?: string }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ id: string, title: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, subtasks: Array<{ id: string, title: string, completed: boolean }>, createdAt: string | null, updatedAt: string, unreadable: boolean }>}
     */
    updateTask: (id, body, options) =>
      call('PATCH', `/tasks/${encodeURIComponent(id)}`, { body, ...options }),
    /**
     * Move a task to a column, or before or after another task. Without before or after, the task goes to the end of the column. Needs a token with write access.
     * @param {string} id
     * @param {{ columnId?: 'today' | 'tomorrow' | 'week' | 'month' | 'later', before?: string, after?: string, ifUpdatedAt?: string }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ id: string, title: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, subtasks: Array<{ id: string, title: string, completed: boolean }>, createdAt: string | null, updatedAt: string, unreadable: boolean }>}
     */
    moveTask: (id, body, options) =>
      call('POST', `/tasks/${encodeURIComponent(id)}/move`, { body, ...options }),
    /**
     * What changed since the last call. Without a cursor: the whole board. Repeat while hasMore is true, then keep the cursor for next time. A task may come twice. Any token.
     * @param {{ cursor?: string }} [query]
     * @param {RequestOptions} [options]
     * @returns {Promise<{ changed: Array<{ id: string, title: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, subtasks: Array<{ id: string, title: string, completed: boolean }>, createdAt: string | null, updatedAt: string, unreadable: boolean }>, ids: Array<string> | null, hasMore: boolean, cursor: string }>}
     */
    syncTasks: (query, options) => call('GET', `/sync`, { query, ...options }),
    /**
     * Tasks in the trash, last deleted first. Any token.
     * @param {{ limit?: number }} [query]
     * @param {RequestOptions} [options]
     * @returns {Promise<{ items: Array<{ id: string, title: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, subtasks: Array<{ id: string, title: string, completed: boolean }>, createdAt: string | null, updatedAt: string, unreadable: boolean, deletedAt: string }> }>}
     */
    listTrash: (query, options) => call('GET', `/trash`, { query, ...options }),
    /**
     * Put tasks back on the board, where they were. Needs a token with write access.
     * @param {{ ids: Array<string> }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ restored: Array<string> }>}
     */
    restoreTasks: (body, options) => call('POST', `/trash/restore`, { body, ...options }),
    /**
     * Who changed what, last first. Never a title. Any token.
     * @param {{ limit?: number, cursor?: string }} [query]
     * @param {RequestOptions} [options]
     * @returns {Promise<{ items: Array<{ id: number, at: string, channel: 'web' | 'token' | 'mcp', tokenId: string | null, tokenName: string | null, client: string | null, action: string, taskIds: Array<string>, count: number }>, nextCursor: string | null }>}
     */
    listActivity: (query, options) => call('GET', `/activity`, { query, ...options }),
    /**
     * The whole board as one file. Any token.
     * @param {RequestOptions} [options]
     * @returns {Promise<{ format: 'kanban-export', version: 1, exportedAt: string, appVersion: string, tasks: Array<{ id: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, createdAt: string | null, title: string, subtasks: Array<{ id: string, title: string, completed: boolean }> }>, unreadable: Array<{ id: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, createdAt: string | null }> }>}
     */
    exportBoard: (options) => call('GET', `/export`, { ...options }),
    /**
     * Add the tasks of an exported file. All or nothing. A task already on the board is left as it is; nothing is replaced or deleted. At most 25 MB. Needs a token with write access.
     * @param {{ format: 'kanban-export', version: 1, exportedAt: string, appVersion: string, tasks: Array<{ id: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, createdAt: string | null, title: string, subtasks: Array<{ id: string, title: string, completed: boolean }> }>, unreadable: Array<{ id: string, columnId: 'today' | 'tomorrow' | 'week' | 'month' | 'later', type: 'pro' | 'perso', completed: boolean, position: number, createdAt: string | null }> }} body
     * @param {{ dryRun?: 'true' | 'false' }} [query]
     * @param {RequestOptions} [options]
     * @returns {Promise<{ dryRun: boolean, added: number, alreadyPresent: number, unreadable: number }>}
     */
    importBoard: (body, query, options) => call('POST', `/import`, { body, query, ...options }),
    /**
     * Your personal access tokens. For a signed-in person only: refused to tokens.
     * @param {RequestOptions} [options]
     * @returns {Promise<{ items: Array<{ id: string, name: string, start: string | null, access: 'read' | 'write', createdAt: string, expiresAt: string | null, lastUsedAt: string | null }> }>}
     */
    listTokens: (options) => call('GET', `/tokens`, { ...options }),
    /**
     * Create a personal access token. For a signed-in person only: refused to tokens.
     * @param {{ name: string, access: 'read' | 'write', expiresInDays: number | null }} body
     * @param {RequestOptions} [options]
     * @returns {Promise<{ id: string, name: string, start: string | null, access: 'read' | 'write', createdAt: string, expiresAt: string | null, lastUsedAt: string | null, token: string }>}
     */
    createToken: (body, options) => call('POST', `/tokens`, { body, ...options }),
    /**
     * Revoke a token, at once. For a signed-in person only: refused to tokens.
     * @param {string} id
     * @param {RequestOptions} [options]
     * @returns {Promise<{ ok: true }>}
     */
    revokeToken: (id, options) =>
      call('DELETE', `/tokens/${encodeURIComponent(id)}`, { ...options }),
    /**
     * Applications you connected, such as claude.ai. For a signed-in person only: refused to tokens.
     * @param {RequestOptions} [options]
     * @returns {Promise<{ items: Array<{ id: string, name: string, host: string, access: 'read' | 'write', createdAt: string }> }>}
     */
    listConnections: (options) => call('GET', `/connections`, { ...options }),
    /**
     * Disconnect an application, at once. For a signed-in person only: refused to tokens.
     * @param {string} id
     * @param {RequestOptions} [options]
     * @returns {Promise<{ ok: true }>}
     */
    revokeConnection: (id, options) =>
      call('DELETE', `/connections/${encodeURIComponent(id)}`, { ...options }),
  }
}
