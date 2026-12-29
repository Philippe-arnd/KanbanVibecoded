// Writes the documents generated from the code: `npm run docs:generate`.
// server/tests/generated-docs.test.js fails when a committed file is stale.
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import prettier from 'prettier'
import { z } from 'zod'
import { boardFileSchema } from '../server/board-file.js'

const json = (value) => JSON.stringify(value, null, 2)

/** Path from the repository root → content. */
export async function generatedDocs() {
  const files = {
    'docs/board-file.schema.json': json({
      title: 'Kanban export file',
      ...z.toJSONSchema(boardFileSchema),
    }),
  }
  const options = await prettier.resolveConfig(fileURLToPath(import.meta.url))
  for (const [path, content] of Object.entries(files)) {
    files[path] = await prettier.format(content, { ...options, filepath: path })
  }
  return files
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [path, content] of Object.entries(await generatedDocs())) {
    writeFileSync(new URL(`../${path}`, import.meta.url), content)
    console.log(path)
  }
}
