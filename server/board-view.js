// "Show my week": the board inside a conversation, for assistants that render
// MCP Apps. The page is one self-contained document: the host runs it in a
// sandbox, without access to the app, its cookies or the network. It acts only
// through the same tools as the agent.
import { readFileSync } from 'node:fs'
import { RESOURCE_MIME_TYPE, RESOURCE_URI_META_KEY } from '@modelcontextprotocol/ext-apps/server'

const URI = 'ui://kanban/board.html'

/** For the tool that shows it: both spellings are in use among hosts. */
export const boardViewMeta = { ui: { resourceUri: URI }, [RESOURCE_URI_META_KEY]: URI }

// The official client library, ready to be put in the page: its last statement
// exports names, and a script inside a page has nothing to export to.
function library() {
  const file = import.meta.resolve('@modelcontextprotocol/ext-apps/app-with-deps')
  const source = readFileSync(new URL(file), 'utf8')
  const name = /export\s*\{[^}]*?([\w$]+) as App\b[^}]*\};?\s*$/.exec(source)
  if (!name || source.includes('</script')) throw new Error('board view: unexpected library format')
  return `${source.slice(0, name.index)}\nconst App = ${name[1]};\n`
}

let page
const boardPage = () =>
  (page ??= readFileSync(new URL('./board-view.html', import.meta.url), 'utf8').replace(
    '/* LIBRARY */',
    library
  ))

export function registerBoardView(server) {
  server.registerResource(
    'board',
    URI,
    { title: 'Board', description: 'Interactive view of the board', mimeType: RESOURCE_MIME_TYPE },
    () => ({
      contents: [
        {
          uri: URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: boardPage(),
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    })
  )
}
