# What we learned

What broke, what was tried and dropped, and why. Added to when something is learned, not on a schedule.

## A key shipped to the browser protects nothing

Tasks used to be encrypted in the browser, with a key that was part of the public JavaScript bundle. Anyone could read it. The text looked encrypted in the database, and that was all.

Encryption now happens on the server, with one key per user derived from a master key that never leaves it. Every task was encrypted again and the old key was dropped. The privacy page says plainly what this protects (a stolen database) and what it does not (whoever runs the server).

## Two versions run at the same time during a deploy

For a few seconds, the old container still serves requests on a database the new one has already migrated. A renamed or dropped column breaks it. So migrations only add, and removals wait for a later release.

## "Healthy" must include the database

The first health check only said that the web server was up. A container with a wrong database address passed it, and would have replaced a working one. The check now runs a query through the application's own connection.

## Closing the door too early causes the errors you wanted to avoid

On shutdown, the server used to stop accepting connections at once. The proxy still sent it requests for a moment, and users got errors. It now keeps serving during a short drain, then exits.

## The database moved out of the compose file

App and database in one compose stack meant that each deploy restarted both. The database is now separate, with its own backups, and only the app is replaced.

## Optimistic screens need an honest server

The board updates before the server answers. When a write failed, the change used to stay on screen and disappear at the next visit. A failed write now says so and reloads the board.

## Sequence numbers are not identities

The first idea for importing a board twice without duplicates was to keep each task's number. But task 12 of one instance and task 12 of another are different tasks. Each task now has a random identifier that follows it everywhere.

## Pseudonymous is not anonymous

Usage statistics had their texts masked, and still carried the account's identifier, a browser identifier and session recordings. That is personal data. All of it is gone. Error messages were the least obvious leak: a failed database query puts its parameters in its message.
