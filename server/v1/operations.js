// The v1 API, one entry per operation. The router (index.js) and the OpenAPI
// file (openapi.js) are both made from this list, so they cannot disagree.
//
// access: 'read' (any token or session), 'write' (session or write token),
//         'session' (a signed-in person, never a token).
// run({ tx, ctx, params, query, body }) returns the answer. `raw(req, res)`
// replaces it for answers that are not plain JSON values.
import { boardFileSchema } from '../board-file.js'
import { ACTIVITY_DAYS, TRASH_DAYS } from '../maintenance.js'
import { MAX_SUBTASKS, MAX_TITLE } from '../validation.js'
import { listConnections, revokeConnection } from '../oauth.js'
import * as service from '../tasks-service.js'
import { IMPORT_LIMIT, exportBoard, importBoard } from './board-file.js'
import * as s from './schemas.js'
import * as tokens from './tokens.js'

const META = {
  columns: [
    { id: 'today', title: 'Today' },
    { id: 'tomorrow', title: 'Tomorrow' },
    { id: 'week', title: 'This Week' },
    { id: 'month', title: 'This Month' },
    { id: 'later', title: 'Later' },
  ],
  types: [
    { id: 'pro', title: 'Pro' },
    { id: 'perso', title: 'Personal' },
  ],
  limits: {
    titleLength: MAX_TITLE,
    subtasks: MAX_SUBTASKS,
    trashDays: TRASH_DAYS,
    activityDays: ACTIVITY_DAYS,
  },
}

export const operations = [
  {
    id: 'getMeta',
    method: 'get',
    path: '/meta',
    access: 'read',
    summary: 'Columns, boards and limits',
    answer: s.meta,
    run: () => META,
  },
  {
    id: 'listTasks',
    method: 'get',
    path: '/tasks',
    access: 'read',
    summary: 'List tasks, in board order',
    query: s.listQuery,
    answer: s.taskList,
    run: ({ tx, ctx, query: { completed, ...query } }) =>
      service.listTasks(tx, ctx, { ...query, completed: completed && completed === 'true' }),
  },
  {
    id: 'createTask',
    method: 'post',
    path: '/tasks',
    access: 'write',
    summary: 'Create a task',
    description: 'Answers 201, or 200 when a task with this id already existed.',
    body: s.createTask,
    status: 201,
    answer: s.task,
    async run({ tx, ctx, body, res }) {
      const { task, created } = await service.createTask(tx, ctx, body)
      if (!created) res.status(200)
      return task
    },
  },
  {
    id: 'deleteTasks',
    method: 'delete',
    path: '/tasks',
    access: 'write',
    summary: 'Move tasks to the trash',
    description: `Ids that are not on the board are ignored. The trash is emptied after ${TRASH_DAYS} days.`,
    body: s.deleteTasks,
    answer: s.deleted,
    run: ({ tx, ctx, body }) => service.deleteTasks(tx, ctx, body.ids),
  },
  {
    id: 'batchTasks',
    method: 'post',
    path: '/tasks/batch',
    access: 'write',
    summary: 'Several operations at once, all or nothing',
    body: s.batch,
    answer: s.batchAnswer,
    async run({ tx, ctx, body }) {
      const results = []
      for (const [i, operation] of body.operations.entries()) {
        try {
          results.push(await service.runOperation(tx, ctx, operation))
        } catch (e) {
          if (e.code && e.status) e.message = `operations[${i}]: ${e.message}`
          throw e
        }
      }
      return { results }
    },
  },
  {
    id: 'clearCompleted',
    method: 'post',
    path: '/tasks/clear-completed',
    access: 'write',
    summary: 'Move the completed tasks of a column to the trash',
    body: s.clearCompleted,
    answer: s.deleted,
    run: ({ tx, ctx, body }) => service.clearCompleted(tx, ctx, body),
  },
  {
    id: 'getTask',
    method: 'get',
    path: '/tasks/{id}',
    access: 'read',
    summary: 'Read a task',
    params: s.taskParams,
    answer: s.task,
    run: ({ tx, ctx, params }) => service.getTask(tx, ctx, params.id),
  },
  {
    id: 'updateTask',
    method: 'patch',
    path: '/tasks/{id}',
    access: 'write',
    summary: 'Change a task',
    description: 'Only the fields you send change.',
    params: s.taskParams,
    body: s.updateTask,
    answer: s.task,
    run: ({ tx, ctx, params, body }) => service.updateTask(tx, ctx, params.id, body),
  },
  {
    id: 'moveTask',
    method: 'post',
    path: '/tasks/{id}/move',
    access: 'write',
    summary: 'Move a task to a column, or before or after another task',
    description: 'Without before or after, the task goes to the end of the column.',
    params: s.taskParams,
    body: s.moveTask,
    answer: s.task,
    run: ({ tx, ctx, params, body }) => service.moveTask(tx, ctx, params.id, body),
  },
  {
    id: 'syncTasks',
    method: 'get',
    path: '/sync',
    access: 'read',
    summary: 'What changed since the last call',
    description:
      'Without a cursor: the whole board. Repeat while hasMore is true, then keep the cursor for next time. A task may come twice.',
    query: s.syncQuery,
    answer: s.syncAnswer,
    run: ({ tx, ctx, query }) => service.syncTasks(tx, ctx, query),
  },
  {
    id: 'listTrash',
    method: 'get',
    path: '/trash',
    access: 'read',
    summary: 'Tasks in the trash, last deleted first',
    query: s.trashQuery,
    answer: s.trashList,
    run: ({ tx, ctx, query }) => service.listTrash(tx, ctx, query),
  },
  {
    id: 'restoreTasks',
    method: 'post',
    path: '/trash/restore',
    access: 'write',
    summary: 'Put tasks back on the board, where they were',
    body: s.deleteTasks,
    answer: s.restored,
    run: ({ tx, ctx, body }) => service.restoreTasks(tx, ctx, body.ids),
  },
  {
    id: 'listActivity',
    method: 'get',
    path: '/activity',
    access: 'read',
    summary: 'Who changed what, last first. Never a title',
    query: s.activityQuery,
    answer: s.activityList,
    run: ({ tx, ctx, query }) => service.listActivity(tx, ctx, query),
  },
  {
    id: 'exportBoard',
    method: 'get',
    path: '/export',
    access: 'read',
    summary: 'The whole board as one file',
    answer: boardFileSchema,
    raw: exportBoard,
  },
  {
    id: 'importBoard',
    method: 'post',
    path: '/import',
    access: 'write',
    summary: 'Add the tasks of an exported file',
    description:
      'All or nothing. A task already on the board is left as it is; nothing is replaced or deleted. At most 25 MB.',
    query: s.importQuery,
    body: boardFileSchema,
    bodyLimit: IMPORT_LIMIT,
    answer: s.importAnswer,
    raw: importBoard,
  },
  {
    id: 'listTokens',
    method: 'get',
    path: '/tokens',
    access: 'session',
    summary: 'Your personal access tokens',
    answer: s.tokenList,
    raw: async (req, res) => res.json(await tokens.listTokens(req.user.id)),
  },
  {
    id: 'createToken',
    method: 'post',
    path: '/tokens',
    access: 'session',
    summary: 'Create a personal access token',
    body: s.createToken,
    status: 201,
    answer: s.createdToken,
    raw: async (req, res) =>
      res.status(201).json(await tokens.createToken(req.user.id, req.valid.body)),
  },
  {
    id: 'revokeToken',
    method: 'delete',
    path: '/tokens/{id}',
    access: 'session',
    summary: 'Revoke a token, at once',
    params: s.tokenParams,
    answer: s.ok,
    raw: async (req, res) => res.json(await tokens.revokeToken(req.user.id, req.valid.params.id)),
  },
  {
    id: 'listConnections',
    method: 'get',
    path: '/connections',
    access: 'session',
    summary: 'Applications you connected, such as claude.ai',
    answer: s.connectionList,
    raw: async (req, res) => res.json(await listConnections(req.user.id)),
  },
  {
    id: 'revokeConnection',
    method: 'delete',
    path: '/connections/{id}',
    access: 'session',
    summary: 'Disconnect an application, at once',
    params: s.tokenParams,
    answer: s.ok,
    raw: async (req, res) => res.json(await revokeConnection(req.user.id, req.valid.params.id)),
  },
]
