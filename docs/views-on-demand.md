# Views on demand

Question (#234): can a sentence such as "show me X grouped by Y" produce a view that the app draws, without running generated code?

**Answer: yes, and it lives in the conversation.** The MCP tool `show_board` takes a view as plain settings. The person's own agent turns the sentence into them.

| Setting     | Values                                     |
| ----------- | ------------------------------------------ |
| `heading`   | a short title                              |
| `columns`   | any of today, tomorrow, week, month, later |
| `board`     | pro, perso, or both                        |
| `completed` | open, completed, all                       |
| `search`    | exact text in a title or subtask           |
| `groupBy`   | column, board                              |
| `sortBy`    | position, oldest, title                    |

Assistants that render MCP Apps draw it as a board where tasks can be ticked and moved. The others get the same answer as text.

## What was tried (2026-12-29)

A small model received five requests in French on the sandbox board: "my week", "my personal tasks, oldest first", "what I finished at work", "how many tasks tomorrow", "everything about bikes, split by board". Three gave exactly the right view. For the other two it looked the answer up and gave it as text, correctly.

## Decided

- **No generated code.** Titles are decrypted in the page that shows them. A wrong setting gives an empty view; wrong code could send the titles away.
- **No model call from our server.** It would cost money, need a key on each instance, and see the request. The person's agent already does this.
- **No saved views in the app, for now.** With five columns and two boards, there is little to save, and an assistant remembers a request as well as we would. If people repeat the same views, store the settings above: the format is ready.
