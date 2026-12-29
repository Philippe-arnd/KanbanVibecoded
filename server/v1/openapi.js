// docs/openapi.json, from the list of operations.
import { z } from 'zod'
import { operations } from './operations.js'

const schemaOf = (schema, io) => {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io })
  return json
}
const json = (schema) => ({ 'application/json': { schema } })

const parameters = (schema, where) => {
  if (!schema) return []
  const { properties, required = [] } = schemaOf(schema, 'input')
  return Object.entries(properties).map(([name, { description, ...rest }]) => ({
    name,
    in: where,
    required: where === 'path' || required.includes(name),
    ...(description && { description }),
    schema: rest,
  }))
}

const errorSchema = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string', description: 'Stable: branch on it.' },
        message: { type: 'string', description: 'How to fix the request.' },
      },
    },
  },
}

const ACCESS = {
  read: 'Any token.',
  write: 'Needs a token with write access.',
  session: 'For a signed-in person only: refused to tokens.',
}

export function openapi() {
  const paths = {}
  for (const op of operations) {
    paths[op.path] ??= {}
    paths[op.path][op.method] = {
      operationId: op.id,
      summary: op.summary,
      description: [op.description, ACCESS[op.access]].filter(Boolean).join(' '),
      'x-access': op.access,
      ...(op.access === 'session' && { security: [{ session: [] }] }),
      parameters: [...parameters(op.params, 'path'), ...parameters(op.query, 'query')],
      ...(op.body && {
        requestBody: { required: true, content: json(schemaOf(op.body, 'input')) },
      }),
      responses: {
        [op.status ?? 200]: { description: 'Done', content: json(schemaOf(op.answer, 'output')) },
        default: { description: 'Refused', content: json({ $ref: '#/components/schemas/Error' }) },
      },
    }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Kanban API',
      version: '1',
      description:
        'Read and change a board from your own app, script or agent. Guide: /llms.txt. Changes within v1 only add.',
      license: { name: 'AGPL-3.0-only', identifier: 'AGPL-3.0-only' },
    },
    servers: [{ url: '/api/v1' }],
    security: [{ token: [] }, { session: [] }],
    paths,
    components: {
      securitySchemes: {
        token: { type: 'http', scheme: 'bearer', description: 'Settings, API tokens.' },
        session: {
          type: 'apiKey',
          in: 'cookie',
          name: '__Secure-better-auth.session_token',
          description: 'The web app’s sign-in.',
        },
      },
      schemas: { Error: errorSchema },
    },
  }
}
