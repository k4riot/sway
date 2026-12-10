// Builds the Sway Discord server: categories, channels, roles, and the welcome / rules / FAQ posts.
//
//   node scripts/discord-setup.mjs <guild-id>            # create everything
//   node scripts/discord-setup.mjs <guild-id> --dry-run   # print what it would do
//
// The bot token is read from %USERPROFILE%\.sway-discord-token (or $DISCORD_BOT_TOKEN).
// The bot needs the Administrator permission and must already be in the server.
// Re-running is safe: anything already there by name is left alone.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const API = 'https://discord.com/api/v10';
const GUILD = process.argv[2];
const DRY = process.argv.includes('--dry-run');

if (!GUILD || !/^\d{17,20}$/.test(GUILD)) {
  console.error('Usage: node scripts/discord-setup.mjs <guild-id> [--dry-run]');
  console.error('Guild id: Discord → User Settings → Advanced → Developer Mode, then right-click the server → Copy Server ID.');
  process.exit(1);
}

function token() {
  if (process.env.DISCORD_BOT_TOKEN) return process.env.DISCORD_BOT_TOKEN.trim();
  const f = join(homedir(), '.sway-discord-token');
  if (!existsSync(f)) {
    console.error(`No token. Put the bot token in ${f} (one line) or set DISCORD_BOT_TOKEN.`);
    process.exit(1);
  }
  return readFileSync(f, 'utf8').trim();
}
const TOKEN = token();

let calls = 0;
async function api(method, path, body) {
  if (DRY && method !== 'GET') {
    console.log(`  [dry-run] ${method} ${path} ${body ? JSON.stringify(body).slice(0, 120) : ''}`);
    return {};
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(API + path, {
      method,
      headers: { authorization: `Bot ${TOKEN}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    calls++;
    if (res.status === 429) {
      const wait = (await res.json().catch(() => ({}))).retry_after ?? 1;
      await new Promise((r) => setTimeout(r, wait * 1000 + 250));
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      console.error(`\n${res.status} from Discord on ${method} ${path}.`);
      console.error('Check the token is the BOT token, the bot is in the server, and it has Administrator.');
      process.exit(1);
    }
    if (!res.ok) throw new Error(`${res.status} ${method} ${path}: ${(await res.text()).slice(0, 300)}`);
    return res.status === 204 ? {} : res.json();
  }
  throw new Error(`rate limited five times on ${path}`);
}

// ── What the server looks like ────────────────────────────────────────────────
const ROLES = [
  { name: 'Maintainer', color: 0x4cc3ff, hoist: true },
  { name: 'Supporter', color: 0xf96854, hoist: true },
];

const LAYOUT = [
  {
    category: 'INFORMATION',
    channels: [
      { name: 'welcome', topic: 'Start here: what Sway is and how this server works.', readOnly: true },
      { name: 'announcements', topic: 'New releases and what changed. Low traffic.', readOnly: true },
    ],
  },
  {
    category: 'SUPPORT',
    channels: [
      { name: 'help', topic: 'Stuck? Ask here. Include your Sway version and what you were doing.' },
      { name: 'bugs', topic: 'Something broken? /report in Sway scrubs your secrets and writes the details for you.' },
      { name: 'feature-ideas', topic: 'What should Sway do next? One idea per message so others can react.' },
    ],
  },
  {
    category: 'SHOWCASE',
    channels: [
      { name: 'show-what-you-built', topic: 'Reels, replays, screenshots. Anything Sway helped you make.' },
      { name: 'challenges', topic: 'One build challenge a week. Post your entry as a reel.' },
    ],
  },
];

const WELCOME = `# Welcome to Sway

**Sway is the free AI coding agent that never stops.** Hit a rate limit and it switches to the next free model and keeps going. Chat runs long and it condenses the old part and keeps going. It runs **pi, Claude Code, Codex, OpenCode and Gemini CLI** in one desktop app, and uses your subscriptions, free models and local models together, so you rarely pay a cent.

**Download:** <https://github.com/k4riot/sway/releases/latest> — run the installer (no admin needed), pick your models, done.

## Where to go
- **#help** — stuck on something
- **#bugs** — something's broken
- **#feature-ideas** — what Sway should do next
- **#show-what-you-built** — show off; reels welcome
- **#challenges** — one build challenge a week
- **#announcements** — new releases only

Sway is free and MIT licensed, and it stays that way. If you want to help it along: <https://patreon.com/k4riot>`;

const RULES = `## Rules

1. **Be decent.** No harassment, bigotry or personal attacks. Disagree about code all you like.
2. **Keep it on topic.** Sway, coding agents, and what you're building with them.
3. **No piracy, no cracked accounts, no stolen API keys.** Sway is built around free and legitimate access; don't bring the other kind here.
4. **Don't paste secrets.** API keys, tokens, passwords. \`/report\` in Sway scrubs these for you — use it.
5. **No spam or unsolicited DMs.** Including advertising your own project in #help.
6. **Nobody here will DM you first asking for money, keys, or a "support" screen share.** That's always a scam. Report it.
7. **Search before asking.** Your question may already be answered in #help or the changelog.

Moderators have the final say. Breaking these gets you a warning, then a timeout, then a ban.`;

const FAQ = `## Frequently asked

**Is it really free?**
Yes, and open source under MIT. You bring your own models: your existing subscriptions, free models, or local ones. Sway never charges for the app.

**Does it need an account or API key?**
No account for Sway itself. You need access to at least one model — a free one is fine, and the installer helps you set it up on first launch.

**Windows says "Windows protected your PC". Is it safe?**
That warning appears because the installer isn't code-signed yet (a signing certificate costs money and takes a review). Click **More info → Run anyway**. The entire source is public, and the installers are built by GitHub Actions from that source — see CODE_SIGNING_POLICY.md in the repo. Code signing is in progress.

**Is there a Mac or Linux build?**
The code builds on both and the tests run on both, but the released installer is Windows only for now. macOS also needs a paid Apple account before it can be opened without a warning.

**Which models should I pick?**
Whatever you already pay for, plus free ones as backup. Sway's routing will fall back automatically when a model hits its limit, so having two or three set up matters more than which ones.

**What's "Night shift"?**
Queue up tasks, switch it on, and Sway works through them while you're away — keeping the PC awake and carrying on past model limits.

**How do I report a bug properly?**
Type \`/report\` in Sway. It collects the version, the logs and what happened, scrubs anything secret, and gives you text to paste into #bugs or a GitHub issue.

**Can I help?**
Yes: answer things in #help, post what you build, file good bug reports, or open a pull request. Templates and challenges live in a public repo, so adding one is just a PR.`;

// ── Doing it ──────────────────────────────────────────────────────────────────
const SEND_ONLY_EVERYONE = (everyone) => [{ id: everyone, type: 0, deny: String(1 << 11) }]; // deny SEND_MESSAGES

async function main() {
  const guild = await api('GET', `/guilds/${GUILD}`);
  console.log(`Server: ${guild.name}${DRY ? '  (dry run, nothing will change)' : ''}\n`);
  const everyone = GUILD; // the @everyone role id equals the guild id

  const roles = await api('GET', `/guilds/${GUILD}/roles`);
  for (const r of ROLES) {
    if (roles.some((x) => x.name === r.name)) {
      console.log(`role ${r.name}: already there`);
      continue;
    }
    console.log(`role ${r.name}: creating`);
    await api('POST', `/guilds/${GUILD}/roles`, { name: r.name, color: r.color, hoist: r.hoist, mentionable: false });
  }

  const existing = await api('GET', `/guilds/${GUILD}/channels`);
  const byName = (n, type) => existing.find((c) => c.name === n.toLowerCase() && (type === undefined || c.type === type));
  const created = {};

  for (const group of LAYOUT) {
    let cat = byName(group.category, 4);
    if (cat) console.log(`category ${group.category}: already there`);
    else {
      console.log(`category ${group.category}: creating`);
      cat = await api('POST', `/guilds/${GUILD}/channels`, { name: group.category, type: 4 });
    }
    for (const ch of group.channels) {
      if (byName(ch.name, 0)) {
        console.log(`  #${ch.name}: already there`);
        created[ch.name] = byName(ch.name, 0);
        continue;
      }
      console.log(`  #${ch.name}: creating`);
      created[ch.name] = await api('POST', `/guilds/${GUILD}/channels`, {
        name: ch.name,
        type: 0,
        topic: ch.topic,
        parent_id: cat.id,
        permission_overwrites: ch.readOnly ? SEND_ONLY_EVERYONE(everyone) : undefined,
      });
    }
  }

  const welcome = created.welcome;
  if (welcome?.id) {
    console.log('\nposting welcome, rules and FAQ in #welcome');
    for (const content of [WELCOME, RULES, FAQ]) {
      await api('POST', `/channels/${welcome.id}/messages`, { content });
    }
  }

  console.log(`\nDone${DRY ? ' (dry run)' : ''}. ${calls} API calls.`);
  if (!DRY) {
    console.log('Next, by hand in Discord (these need a human):');
    console.log('  1. Server Settings → Community → Enable, so you get a rules screen and announcement channels.');
    console.log('  2. #welcome → pin all three posts.');
    console.log('  3. #announcements → Follow it from your own servers if you want, and create the invite link.');
    console.log('  4. Give yourself the Maintainer role.');
  }
}

main().catch((e) => {
  console.error('\nFailed:', e.message);
  process.exit(1);
});
