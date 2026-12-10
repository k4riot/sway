# Setting up the Sway Discord

Everything except the three steps below is automated by `scripts/discord-setup.mjs`, which creates the
categories, channels, roles and the welcome / rules / FAQ posts.

## What you have to do (about 3 minutes)

1. **Create the server.** Discord → **+** → *Create My Own* → *For a club or community* → name it **Sway**.
2. **Create the bot.** <https://discord.com/developers/applications> → *New Application* (name it `Sway Setup`)
   → **Bot** → *Reset Token* → copy it. Then **OAuth2 → URL Generator**: tick `bot`, then tick
   `Administrator`, open the generated URL and add the bot to your Sway server.
3. **Save the token to a file**, one line, no quotes:
   `C:\Users\pinoc\.sway-discord-token`
   Do not paste it into chat and do not commit it. Delete the bot application when the setup is done.

Then get the server id: Discord → *User Settings* → *Advanced* → **Developer Mode** on, right-click the
server → **Copy Server ID**.

## Then run

```
node scripts/discord-setup.mjs <server-id> --dry-run
node scripts/discord-setup.mjs <server-id>
```

Re-running is safe — anything already there by name is skipped.

## What it builds

| Category | Channels |
| --- | --- |
| INFORMATION | `#welcome` (read-only, gets the welcome, rules and FAQ posts), `#announcements` (read-only) |
| SUPPORT | `#help`, `#bugs`, `#feature-ideas` |
| SHOWCASE | `#show-what-you-built`, `#challenges` |

Roles: **Maintainer** (Sway blue) and **Supporter** (Patreon orange), both shown separately in the member list.

## Left for a human afterwards

The script prints these when it finishes:

- Server Settings → **Community** → Enable, for the rules screen and announcement channels.
- Pin the three posts in `#welcome`.
- Create the invite link (and set it to never expire).
- Give yourself the Maintainer role.

## Wiring it into the app

Phase 4 of the plan also wants the server reachable from inside Sway: a **Get help** item in the More menu
and on error cards, a *post to #bugs* option next to GitHub in `/report`, and the What's new card linking
`#announcements`. That needs the invite link, so it comes after step 3 above.

## Note on the Supporter tier

The plan says GitHub Sponsors, but the README already points at <https://patreon.com/k4riot>. Using the
existing Patreon for the $5 Supporter tier means one place to manage and no new signup — the Discord role is
granted the same way either method.
