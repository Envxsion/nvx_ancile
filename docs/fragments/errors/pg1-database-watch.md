## The database dies under the desktop app (PG1)
The desktop app watches Postgres and starts it again (docs/self-healing.md, "In the desktop app"). Its own words (a notification and the tray) are not API errors: the headlines are "Restarting the database", "The disk is full", "The database looks damaged" and "The database keeps stopping". What a request sees while it restarts is:
| Code | Status | Message / what to do |
|---|---|---|
| `system.database_unreachable` | 503 | "The database is not answering." / NVX Ancile starts it again by itself, so try again in a minute. If this stays, open Settings, Health: it says what the database is doing, and what to do if it cannot start. Retryable. Raised for the driver's own connection errors (closed, destroyed, ended, timed out), Postgres's shutdown and start-up codes (57P01, 57P02, 57P03) and a refused connection to the database's port. |
