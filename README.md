# discord-auto-react

Tiny auto-react service. One Discord account, one job: react to chosen users.

## Commands (type from the owner main account `@p4xg`, prefix `xar`)

- `xar add 🔥 @user` — react 🔥 to every message from that user
- `xar remove @user` — stop reacting to that user
- `xar remove 🔥 @user` — remove only that emoji for that user
- `xar list` — show the auto-react list
- `xar clear` — clear the whole list
- `xar help`

The command message is deleted automatically; the bot replies with a confirmation.

## Railway variables

Required:

- `DISCORD_TOKEN` — user token of the reacting account (never share it)

Recommended:

- `DATABASE_URL` — Railway Postgres reference `${{Postgres.DATABASE_URL}}` so rules survive redeploys

Optional:

- `REACT_DELAY_MS` — base delay before reacting (default `1200`)
- `COMMAND_USERNAME` — only this username may use `xar` commands (default `p4xg`)
- `COMMAND_USER_ID` — optional, stronger check: only this user ID may use commands
- `PROXY_URL` — optional Philippines residential proxy (`http://user:pass@host:port` or `socks5://...`); Discord login then exits from a PH IP. Without it, login comes from the Railway region — deploy in Singapore (Southeast Asia), closest to PH.

Do not set `PORT`; Railway provides it. Health check: `GET /healthz`.

## Notes

- Invalid tokens never crash-loop: the health server stays up and `/healthz`
  shows the exact offline reason.
- Using a user token (selfbot) violates Discord ToS and can get the account
  flagged or banned, and logging in from a server can log out your browser
  session. Use an alt account, not your main.
