# 14 · Guide to the hooks

🇫🇷 [Lire cette page en français](14-guide-des-hooks.md)

> This sheet is the help for the **This workspace’s hooks** section of the vault panel (“Memory management”, **Settings** (the gear), **Automations** tab; or the **Configuration** tab of the previous panel). It says, for each of the router's eleven hooks, **what it is for**, **when to enable it** and **what it actually does**: whether it only reads, whether it writes, whether it can block a response, whether it goes on the network. For the history and the detailed inner workings, see [sheet 12](12-hooks-et-automatisations.en.md).

## What is a hook?

A hook is a small program that Claude Code runs **on its own** at precise moments of a session: at startup, when you send a message, after a tool, at the end of a response. Where an instruction written in a `CLAUDE.md` can be forgotten by the model, a hook runs **every time**, mechanically.

The router ships eleven of them, in two families:

- **Three always-on hooks.** They only **read**: no writing, no network, never any blocking, and they stay silent if you have no vault. They run in all your projects as soon as the plugin is installed.
- **Eight optional hooks, disabled by default.** They write (into git, into a vault), sometimes block a response, or go on the network. You enable them **project by project**, from the panel. A hook enabled in one project does not run in the others.

## The eleven at a glance

| Hook | Family | When it fires | What it does, in one line | Reads / writes / blocks / network |
|---|---|---|---|---|
| [Pick up where we left off](#hot-cache-load)<br>`hot-cache-load` | always on | startup, after a compaction | loads the summary of the vault's recent topics | reads |
| [Say which vaults are linked](#workspace-briefing)<br>`workspace-briefing` | always on | startup, after a compaction | says which vaults this project is bound to, and whether semantic search works | reads |
| [Recall the decisions already made](#decisions-recall)<br>`decisions-recall` | always on | at each message | recalls the already settled decisions that touch on the request | reads |
| [Search your notes before answering](#wiki-query-first-nudge)<br>`wiki-query-first-nudge` | optional | at each message of at least 20 characters | pushes Claude to search the wiki before answering | reads · ≈ 2,000 tokens per message |
| [Keep a journal of the sessions](#session-auto-journal)<br>`session-auto-journal` | optional | the whole session | writes a journal of each session into the vault | **writes** (vault) |
| [Keep the earlier versions of the notes](#wiki-autocommit)<br>`wiki-autocommit` | optional | after each write into the vault | commits the wiki into git | **writes** (git) |
| [Check the links to your notes](#vault-link-linter)<br>`vault-link-linter` | optional | end of each response | refuses a response whose links to the vault are not clickable | **blocks** |
| [Keep the summary of the latest topics up to date](#hot-cache-update-prompt)<br>`hot-cache-update-prompt` | optional | end of each response | refuses to finish until the summary of recent topics is up to date | **blocks** |
| [Report late documentation, after a commit](#doc-propagation-checker)<br>`doc-propagation-checker` | optional | after a `git commit` | reports the documentation (CHANGELOG, wiki) that lags behind the code | reads |
| [Report late documentation, at the start](#vault-doc-startup-check)<br>`vault-doc-startup-check` | optional | startup | same check, once at the start of a session | reads |
| [Tell you when a new version exists](#check-router-update)<br>`check-router-update` | optional | startup, once every 24 h | reports that a new version of the router exists | **network** (GitHub) |

```mermaid
flowchart LR
  subgraph S[Session startup]
    A1["Pick up where we left off"]:::on
    A2["Say which vaults are linked"]:::on
    B1["Report late documentation, at the start"]:::opt
    B2["Tell you when a new version exists"]:::opt
  end
  subgraph M[Each message]
    A3["Recall the decisions already made"]:::on
    B3["Search your notes before answering"]:::opt
  end
  subgraph O[After a tool]
    B4["Keep the earlier versions of the notes"]:::opt
    B5["Report late documentation, after a commit"]:::opt
  end
  subgraph F[End of each response]
    B6["Check the links to your notes"]:::opt
    B7["Keep the summary of the latest topics up to date"]:::opt
  end
  J["Keep a journal of the sessions"]:::opt -. the whole session .- S
  classDef on fill:#d8f3dc,stroke:#2d6a4f;
  classDef opt fill:#f1f3f5,stroke:#868e96,stroke-dasharray: 4 3;
```

*In green, the three always-on hooks; in dashed gray, the eight optional ones.*

## Enable or disable a hook

1. Open “Memory management” (`/vault-memory`), then the **Settings** (the gear, at the top right) and the **Automations** tab. In the previous panel (`/vaults`), it is the **Configuration** tab, section **This workspace’s hooks**.
2. Each hook has its card, as many a page as the panel has room for; the bar at the bottom leads to the other pages. The three always-on hooks are marked “Always on”, with a lock; each of the eight others has a **switch**, and the panel asks you to confirm before anything changes (a hook already on for the whole computer is marked “On for the whole computer” and its switch is faint: it is not set per workspace). “Learn more” unfolds a hook's help; its “Read the full guide on GitHub” button opens this page at the right section, which bears the same name as in the panel. A panel in French opens the French page.
3. The choice applies **to this project only** (the session's folder). It takes effect at the next event; for a startup hook, at the next session.

The choice is stored in `workspace-hooks.json`, next to the router's configuration, never in the project: a cloned repository therefore cannot enable on your machine a hook that commits or blocks.

**“On for the whole computer”.** An older version of the router (or `setup-vault.mjs --install-hooks`) wrote these hooks into `~/.claude/settings.json`, which makes them run in **all** projects. The panel then marks them “On for the whole computer”, with a faint switch (the previous panel: “installed machine-wide”). To go back to the project-by-project setting:

```bash
node scripts/setup-vault.mjs --uninstall-hooks
```

Each hook also has an **environment variable** that turns it off everywhere (given below). It remains useful for turning off one of the three always-on hooks, which have no switch.

---

## The three always-on hooks

<a id="hot-cache-load"></a>

### Pick up where we left off

*Technical name: `hot-cache-load`.*

**What it is for.** Each new session starts from zero. This hook lets Claude recover, without you having to repeat it, where the current topics stood.

**What it does.** At session startup and after a compaction of the context, it loads the vault's `wiki-meta/hot.md` file — the summary of the latest notes touched — into Claude's context. In a code project bound to a vault, it is the `hot.md` **of the vault** that is loaded, labeled as such.

**In practice.** Reads a file. Silent without a vault.
To turn it off: `OBSIDIAN_ROUTER_NO_HOT_CACHE_LOAD=true`.

<a id="workspace-briefing"></a>

### Say which vaults are linked

*Technical name: `workspace-briefing`.*

**What it is for.** Knowing from the very first line **which vault this project is going to write into**, and whether that vault's semantic search really works.

**What it does.** Opens the session with a few lines: the primary vault and the bound secondary vaults, what the project's `.env` proposed and was refused, the wiki enrichment mode. It also reports the two states where semantic search is broken without anything else saying so: Smart Connections installed but not enabled, or enabled with an empty index.

**In practice.** Reads the configuration and the disk of the bound vaults (even with Obsidian closed). Writes nothing.
To turn it off: `OBSIDIAN_ROUTER_NO_BINDING_BRIEFING=true` (the whole briefing) or `OBSIDIAN_ROUTER_NO_SEMANTIC_READINESS=true` (only the semantic search check). These variables are set on the machine, not in the project's `.env`.

<a id="decisions-recall"></a>

### Recall the decisions already made

*Technical name: `decisions-recall`.*

**What it is for.** Preventing a new session from proposing again an approach **already ruled out**. The decisions written in the wiki are only useful if someone brings them back up at the right moment.

**What it does.** At each substantial message, it finds the settled decisions of the wiki whose subject overlaps your request, and presents them to Claude: title, verdict in one line, scope, page path. A decision due for re-examination is marked ⏳; a decision whose period of application has ended, 📅. The text of the pages is presented as a quotation, never as an instruction.

**In practice.** Reads the wiki, without any call to the model or to the network, within a fixed time budget. Silent when nothing matches.
To turn it off: `OBSIDIAN_ROUTER_NO_DECISIONS_RECALL=true`.

---

## The eight optional hooks

<a id="wiki-query-first-nudge"></a>

### Search your notes before answering

*Technical name: `wiki-query-first-nudge`.*

**What it is for.** The worst waste of a knowledge base: asking a question whose answer is already in it, and getting a reinvented answer instead.

**What it does.** At each message of at least 20 characters (not "ok" or "thanks", nor a command that starts with `/`), it reminds Claude to consult the wiki first (index, relevant pages, semantic search). In a code project bound to a vault, it also gives the real paths of the project and the vault, to avoid paths that mix the two.

**When to enable it.** In a project whose vault really contains the useful knowledge (documentation, decisions, research notes).
**Good to know.** It adds about 2,000 tokens to each of these messages.
**In practice.** Reads. Writes nothing, blocks nothing.
To turn it off everywhere: `OBSIDIAN_ROUTER_NO_WIKI_QUERY_FIRST=true`.

<a id="session-auto-journal"></a>

### Keep a journal of the sessions

*Technical name: `session-auto-journal`.*

**What it is for.** Keeping the memory of sessions: three weeks later, finding again what was decided, and why.

**What it does.** Throughout the session, it keeps a detailed journal under `wiki-meta/Sessions/` in the vault, and adds a two-line recap to `wiki-meta/journal.md` at the end. A session that ended without a journal is caught up at the next one.

**When to enable it.** In the projects whose history you want to keep in the vault.
**Good to know.** The journal copies your messages and a summary of the commands. The secrets it recognizes (passwords passed as options, tokens, authentication headers…) are masked before being written. In a session that handles secrets on purpose, disable it.
**Family vault.** In the vault declared as the family vault, it is off by default, even where that vault is active: several people read it. You turn it back on in the panel, Administration, “Family vault”; the change applies from the very next action, on this computer only (each computer has its own setting, and a router older than this setting keeps writing).
**In practice.** **Writes** into the vault.
To turn it off everywhere: `OBSIDIAN_ROUTER_NO_SESSION_JOURNAL=true`.

<a id="wiki-autocommit"></a>

### Keep the earlier versions of the notes

*Technical name: `wiki-autocommit`.*

**What it is for.** Having a history and a way to roll back on the wiki, without doing git by hand.

**What it does.** After each write into the vault by the router, it commits `wiki/`, `wiki-meta/`, `.raw/` and `.vault-meta/` into the vault's git repository.

**When to enable it.** In a session opened **in the vault folder itself**, when that vault is a git repository.
**Good to know.** It does nothing in a code project merely bound to a vault: it only commits if the session folder is a wiki vault under git, and only if there is something to commit.
**In practice.** **Writes** into the vault's git history.
To turn it off everywhere: `OBSIDIAN_ROUTER_NO_WIKI_AUTOCOMMIT=true`.

<a id="vault-link-linter"></a>

### Check the links to your notes

*Technical name: `vault-link-linter`.*

**What it is for.** So that the vault files cited in a response are **links that really open** in Obsidian. A path typed as plain text becomes a broken link when displayed ([sheet 10](10-liens-et-navigation.en.md)).

**What it does.** At the end of each response, it reads the text and spots the mentions of vault files that are not in the right format. If it finds any, it **refuses the response** and gives Claude the correct form; Claude rewrites it before you see it.

**When to enable it.** In the projects where Claude often points you to notes in the vault.
**In practice.** **Blocks** the end of a faulty response (exit code 2), long enough to correct it.
To turn it off everywhere: `OBSIDIAN_ROUTER_NO_LINT_VAULT_LINKS=true`.

<a id="hot-cache-update-prompt"></a>

### Keep the summary of the latest topics up to date

*Technical name: `hot-cache-update-prompt`.*

**What it is for.** So that the summary of recent topics (`wiki-meta/hot.md`, loaded by `hot-cache-load`) stays up to date. “Remember to refresh the summary” is exactly the kind of instruction a model forgets.

**What it does.** If the session has written a note in `wiki/` without then refreshing the `hot.md` of that vault, it **refuses to finish the response** until it is done.

**When to enable it.** In the projects where Claude regularly writes into the wiki, as a complement to `hot-cache-load`.
**In practice.** **Blocks** the end of a response (exit code 2) until the refresh.
To turn it off everywhere: `OBSIDIAN_ROUTER_NO_HOT_CACHE_GUARD=true`.

<a id="doc-propagation-checker"></a>

### Report late documentation, after a commit

*Technical name: `doc-propagation-checker`.*

**What it is for.** So that the documentation does not describe a product that no longer exists: you ship a feature, you forget the CHANGELOG or the wiki page, and three versions later everything has drifted.

**What it does.** After each `git commit` run in the session, it compares the documentation (CHANGELOG, ROADMAP, pages of the project's wiki) with the state of the code, and reports what lags behind while the context is still fresh.

**When to enable it.** In a code repository that keeps its documentation in a vault.
**In practice.** Reads and reports. Never blocks.
To turn it off everywhere: `OBSIDIAN_ROUTER_NO_DOC_PROPAGATION_CHECK=true` (also turns off the next one).

<a id="vault-doc-startup-check"></a>

### Report late documentation, at the start

*Technical name: `vault-doc-startup-check`.*

**What it is for.** Discovering **at the start** of a session that the vault's documentation is lagging behind, and not at the moment you need it.

**What it does.** The same check as `doc-propagation-checker`, run once at startup. It does not repeat a finding already made as long as nothing has changed.

**When to enable it.** With `doc-propagation-checker`, in the same projects.
**In practice.** Reads and reports. Never blocks.
To turn it off everywhere: `OBSIDIAN_ROUTER_NO_DOC_STARTUP_CHECK=true` (or the variable of the previous one, which turns off both).

<a id="check-router-update"></a>

### Tell you when a new version exists

*Technical name: `check-router-update`.*

**What it is for.** Not staying on an old version of the router without knowing it.

**What it does.** At most once every 24 hours, it compares the installed version with the one published on GitHub and warns you at startup if an update exists. It also reports a hook that appeared with an update. With `OBSIDIAN_ROUTER_AUTO_UPDATE=true`, it applies the update itself.

**When to enable it.** In a project you open often: one is enough, the notice applies to the whole machine.
**In practice.** **Network**: a simple read on `raw.githubusercontent.com`, without telemetry. Keeps the date of the last check in a cache file.
To turn it off everywhere: `OBSIDIAN_ROUTER_NO_UPDATE_CHECK=true`. It also turns itself off in a multi-user deployment, where the administrator manages updates.

---

## Going further

- [Sheet 12 · Hooks and automations](12-hooks-et-automatisations.en.md): the why of each hook, its guards and its history.
- [`hooks/`](../../hooks/): the code of the hooks; [`hooks/hooks.json`](../../hooks/hooks.json): what the plugin declares; [`hooks/opt-in-gate.mjs`](../../hooks/opt-in-gate.mjs): the guard that only runs an optional hook in a project where it is enabled.
