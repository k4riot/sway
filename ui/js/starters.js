// Starter tasks for an empty chat that fit the project: a Rust crate gets "run clippy and fix the warnings",
// a web app gets "check it on a phone-sized screen", an empty folder gets "build something" ideas.

const has = (files, re) => files.some((f) => re.test(f));

/** What kind of project a folder is, from its file list. */
export function projectKind(files) {
  const f = files || [];
  if (!f.length) return 'empty';
  if (has(f, /(^|\/)[^/]+\.uproject$/)) return 'unreal';
  if (has(f, /(^|\/)project\.godot$/)) return 'godot';
  if (has(f, /^ProjectSettings\/ProjectVersion\.txt$/) || has(f, /^Assets\/.*\.cs$/)) return 'unity';
  if (has(f, /(^|\/)default\.project\.json$/) || has(f, /\.luau$/)) return 'roblox';
  if (has(f, /(^|\/)Cargo\.toml$/)) return 'rust';
  if (has(f, /(^|\/)package\.json$/)) return has(f, /(^|\/)(next|vite|astro|svelte|nuxt)\.config\.|(^|\/)src\/(App|main)\.(t|j)sx?$|\.vue$|\.svelte$/) ? 'web' : 'node';
  if (has(f, /(^|\/)(pyproject\.toml|requirements\.txt|setup\.py)$/) || has(f, /\.py$/)) return 'python';
  if (has(f, /(^|\/)go\.mod$/)) return 'go';
  if (has(f, /\.(sln|csproj)$/)) return 'dotnet';
  if (has(f, /(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/)) return 'java';
  if (has(f, /(^|\/)index\.html$/)) return 'site';
  return 'other';
}

const COMMON = {
  explain: ['Explain this project', 'Give me a tour of this codebase: structure, entry points and how to build and run it.'],
  bugs: ['Find bugs', 'Look for likely bugs or risky code in this project and list the top issues, most serious first.'],
  tests: ['Write tests', 'Add tests for the most important untested logic in this project, and run them.'],
};

const BY_KIND = {
  empty: [
    ['Build a mini game', 'Make a small, polished browser game I can play right away (one HTML file is fine). Pick something fun, then open it.'],
    ['Make me a website', 'Build a clean, modern personal website here with a home, about and contact page. Make it look great on phones too.'],
    ['Build a handy tool', 'Build a small useful tool here (for example a bill splitter or unit converter) as a web page I can open.'],
    ['Start a new app', 'Ask me a few quick questions about the app I want, then set up the project and build a first working version.'],
  ],
  rust: [COMMON.explain, ['Fix clippy warnings', 'Run cargo clippy and fix every warning properly (not by silencing it), then run the tests.'], COMMON.tests, ['Speed it up', 'Find the slowest parts of this crate (profile or benchmark), and fix the biggest ones. Show before and after numbers.']],
  web: [COMMON.explain, ['Check it on a phone', 'Run the app and check every page at a phone screen size. Fix anything that looks broken or cramped.'], COMMON.bugs, ['Polish the design', 'Look at the app running and make it look more polished: spacing, typography, colours and empty states.']],
  node: [COMMON.explain, ['Update dependencies', 'Update the dependencies to their latest safe versions, fix anything that breaks, and run the tests.'], COMMON.tests, COMMON.bugs],
  python: [COMMON.explain, ['Add type hints', 'Add type hints across the project, run a type checker (mypy or pyright) and fix what it finds.'], COMMON.tests, COMMON.bugs],
  go: [COMMON.explain, ['Run go vet', 'Run go vet and staticcheck if available, and fix what they find. Then run the tests.'], COMMON.tests, COMMON.bugs],
  dotnet: [COMMON.explain, ['Fix build warnings', 'Build the solution and fix every compiler warning properly, then run the tests.'], COMMON.tests, COMMON.bugs],
  java: [COMMON.explain, ['Fix build warnings', 'Build the project and fix the compiler and lint warnings, then run the tests.'], COMMON.tests, COMMON.bugs],
  site: [COMMON.explain, ['Make it responsive', 'Make this site look great on phones, tablets and desktops. Check each size.'], ['Speed it up', 'Make the site load faster: images, scripts, fonts. Measure before and after.'], ['Improve accessibility', 'Check the site for accessibility problems (contrast, labels, keyboard use) and fix them.']],
  unity: [COMMON.explain, ['Find performance problems', 'Look through the scripts for common Unity performance problems (allocations in Update, Find calls, etc.) and fix them.'], COMMON.bugs, ['Add a feature', 'Ask me what gameplay feature I want next, then build it.']],
  unreal: [COMMON.explain, ['Review the C++', 'Review the game\'s C++ for bugs, crashes waiting to happen and performance problems. Fix the worst ones.'], COMMON.bugs, ['Add a feature', 'Ask me what gameplay feature I want next, then build it.']],
  godot: [COMMON.explain, ['Review the scripts', 'Review the GDScript for bugs and performance problems and fix the worst ones.'], COMMON.bugs, ['Add a feature', 'Ask me what gameplay feature I want next, then build it.']],
  roblox: [COMMON.explain, ['Security check', 'Check every RemoteEvent and RemoteFunction for exploits (trusting the client) and fix them on the server.'], COMMON.bugs, ['Add a feature', 'Ask me what gameplay feature I want next, then build it.']],
  other: [COMMON.explain, COMMON.bugs, COMMON.tests, ['Make it faster', 'Find the slowest parts of this project (startup, builds, hot code paths), measure them, and fix the biggest ones.']],
};

export function startersFor(files) {
  return BY_KIND[projectKind(files)] || BY_KIND.other;
}
