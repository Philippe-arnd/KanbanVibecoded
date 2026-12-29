// Writes the API client from the OpenAPI document (called by generate-docs.js):
// plain JavaScript without dependencies, typed with JSDoc.

/** JSON Schema → a JSDoc type. */
function typeOf(schema) {
  if (!schema) return 'unknown'
  if (schema.const !== undefined) return JSON.stringify(schema.const).replace(/"/g, "'")
  if (schema.enum) return schema.enum.map((v) => `'${v}'`).join(' | ')
  const union = schema.anyOf ?? schema.oneOf
  if (union) return union.map(typeOf).join(' | ')
  if (Array.isArray(schema.type)) {
    return schema.type.map((type) => typeOf({ ...schema, type })).join(' | ')
  }
  if (schema.type === 'array') return `Array<${typeOf(schema.items)}>`
  if (schema.type === 'object') {
    const required = new Set(schema.required)
    const fields = Object.entries(schema.properties ?? {}).map(
      ([name, value]) => `${name}${required.has(name) ? '' : '?'}: ${typeOf(value)}`
    )
    return `{ ${fields.join(', ')} }`
  }
  return (
    { integer: 'number', number: 'number', boolean: 'boolean', null: 'null' }[schema.type] ??
    'string'
  )
}

function method(path, verb, op) {
  const inPath = op.parameters.filter((p) => p.in === 'path')
  const inQuery = op.parameters.filter((p) => p.in === 'query')
  const body = op.requestBody?.content['application/json'].schema
  const [answer] = Object.entries(op.responses).filter(([status]) => status !== 'default')
  const params = inPath.map((p) => [p.name, 'string'])
  if (body) params.push(['body', typeOf(body)])
  if (inQuery.length > 0) {
    const fields = inQuery.map((p) => `${p.name}?: ${typeOf(p.schema)}`).join(', ')
    params.push(['query', `{ ${fields} }`, true])
  }
  const url = path.replace(/\{(\w+)\}/g, '${encodeURIComponent($1)}')
  const args = [...params.map(([name]) => name), 'options']
  const details = [body && 'body', inQuery.length > 0 && 'query'].filter(Boolean)
  return `
    /**
     * ${op.summary}. ${op.description}
${params.map(([name, type, optional]) => `     * @param {${type}} ${optional ? `[${name}]` : name}`).join('\n')}
     * @param {RequestOptions} [options]
     * @returns {Promise<${typeOf(answer[1].content['application/json'].schema)}>}
     */
    ${op.operationId}: (${args.join(', ')}) =>
      call('${verb.toUpperCase()}', \`${url}\`, { ${[...details, '...options'].join(', ')} }),`.replace(
    /\n\n/g,
    '\n'
  )
}

export function generateClient(spec) {
  const methods = Object.entries(spec.paths).flatMap(([path, verbs]) =>
    Object.entries(verbs).map(([verb, op]) => method(path, verb, op))
  )
  return `// Generated from docs/openapi.json by \`npm run docs:generate\`: do not edit.
// The client of the Kanban API: no dependency, works in a browser and in Node.
// Copy this file into your own project.

/** @typedef {{ signal?: AbortSignal, keepalive?: boolean }} RequestOptions */

/** A refused request. Branch on \`code\`; \`message\` says how to fix it. */
export class KanbanApiError extends Error {
  constructor(status, error) {
    super(error?.message ?? \`HTTP \${status}\`)
    this.name = 'KanbanApiError'
    this.status = status
    this.code = error?.code ?? 'unknown'
    /** The rest of the answer, e.g. \`current\` on a conflict. */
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
    const search = given.length > 0 ? \`?\${new URLSearchParams(given)}\` : ''
    const headers = {}
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = \`Bearer \${token}\`
    if (client) headers['X-Client'] = client
    const res = await (send ?? fetch)(\`\${baseUrl}/api/v1\${path}\${search}\`, {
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

  return {${methods.join('')}
  }
}
`
}
