// CI: fails when the API no longer accepts what it accepted, or no longer
// answers what it answered. Usage: check-api-compat.js <old.json> <new.json>
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const typesOf = (s) => [s.type ?? s.anyOf?.map((o) => o.type) ?? 'any'].flat().sort()

/** `side`: 'request' (clients write it) or 'answer' (clients read it). */
function compare(before, after, side, where, problems) {
  if (!before) return
  if (!after) return void problems.push(`${where}: removed`)

  const [had, has] = [typesOf(before), typesOf(after)]
  const [narrow, wide] = side === 'request' ? [had, has] : [has, had]
  if (!wide.includes('any') && narrow.some((t) => !wide.includes(t))) {
    problems.push(`${where}: type ${had.join('|')} became ${has.join('|')}`)
  }
  if (side === 'request' && after.enum) {
    const missing = before.enum
      ? before.enum.filter((v) => !after.enum.includes(v))
      : ['any other value']
    if (missing.length) problems.push(`${where}: no longer accepts ${missing.join(', ')}`)
  }
  if (side === 'request') {
    for (const [key, tighter] of [
      ['maxLength', (a, b) => b < a],
      ['maxItems', (a, b) => b < a],
      ['maximum', (a, b) => b < a],
      ['minLength', (a, b) => b > a],
      ['minItems', (a, b) => b > a],
      ['minimum', (a, b) => b > a],
    ]) {
      if (before[key] !== undefined && after[key] !== undefined && tighter(before[key], after[key]))
        problems.push(`${where}: ${key} went from ${before[key]} to ${after[key]}`)
    }
  }

  const [wasRequired, isRequired] = [before.required ?? [], after.required ?? []]
  if (side === 'request') {
    for (const name of isRequired.filter((n) => !wasRequired.includes(n)))
      problems.push(`${where}.${name}: became required`)
  } else {
    for (const name of wasRequired.filter((n) => !isRequired.includes(n)))
      problems.push(`${where}.${name}: may now be missing`)
  }
  for (const [name, schema] of Object.entries(before.properties ?? {})) {
    compare(schema, after.properties?.[name], side, `${where}.${name}`, problems)
  }
  if (before.items) compare(before.items, after.items, side, `${where}[]`, problems)
  const variants = (s) => s.oneOf ?? s.anyOf ?? []
  variants(before).forEach((variant, i) => {
    const op = variant.properties?.op?.const
    const match = op
      ? variants(after).find((v) => v.properties?.op?.const === op)
      : variants(after)[i]
    compare(variant, match, side, `${where}<${op ?? i}>`, problems)
  })
}

const RANK = { read: 0, write: 1, session: 2 }

export function breakingChanges(before, after) {
  const problems = []
  for (const [path, verbs] of Object.entries(before.paths)) {
    for (const [verb, op] of Object.entries(verbs)) {
      const where = `${verb.toUpperCase()} ${path}`
      const now = after.paths[path]?.[verb]
      if (!now) {
        problems.push(`${where}: removed`)
        continue
      }
      if (RANK[now['x-access']] > RANK[op['x-access']])
        problems.push(`${where}: access went from ${op['x-access']} to ${now['x-access']}`)
      for (const p of op.parameters) {
        const same = now.parameters.find((q) => q.name === p.name && q.in === p.in)
        compare(p.schema, same?.schema, 'request', `${where} ?${p.name}`, problems)
      }
      for (const p of now.parameters.filter((q) => q.required)) {
        if (!op.parameters.some((q) => q.name === p.name && q.required))
          problems.push(`${where} ?${p.name}: became required`)
      }
      const body = (o) => o.requestBody?.content['application/json'].schema
      if (body(now) && !body(op)) problems.push(`${where}: now needs a body`)
      compare(body(op), body(now), 'request', `${where} body`, problems)
      for (const [status, answer] of Object.entries(op.responses)) {
        if (status === 'default') continue
        compare(
          answer.content['application/json'].schema,
          now.responses[status]?.content['application/json'].schema,
          'answer',
          `${where} → ${status}`,
          problems
        )
      }
    }
  }
  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [before, after] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, 'utf8')))
  const problems = breakingChanges(before, after)
  if (problems.length > 0) {
    console.error(`Breaking changes in the v1 API (docs/api.md, "Versions"):\n`)
    problems.forEach((p) => console.error(`- ${p}`))
    process.exit(1)
  }
  console.log('The v1 API only gained things.')
}
