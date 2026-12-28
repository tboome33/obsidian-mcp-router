# 1 · Multi-vault routing

🇫🇷 [Lire cette page en français](01-routage-multi-vault.md)

This is why the project exists: instead of registering one MCP server per Obsidian vault (one process, one port, one API key every time), you register **a single** server that knows all your vaults and routes each call to the right one.

## One MCP server for all vaults

**The need.** As soon as you have more than one Obsidian vault — one for trading, one for the family, one for a dev project, one remote on a server — the "one MCP per vault" setup becomes unmanageable: you have to duplicate the entry in `~/.claude.json` for each vault, remember which port matches what, and switch context all the time.

**What it does.** The router is a single process, registered once in user scope, which reads `~/.claude/obsidian-mcp-router/config.json` at startup and automatically exposes all the vaults listed there. Every tool accepts a `vault` parameter; the router forwards the HTTPS call to the Local REST API plugin of the right Obsidian instance. Local or remote, all vaults are treated the same way.

**How to use it.** Once installed (see [sheet 13](13-installation-et-administration.en.md)), there is nothing to do: mention a vault by its name (*"search for X in the tradingview vault"*) or let the default vault do the work. To check what the router sees:

> "list my vaults" — or `/obsidian-router:discover-list-vaults`

**Good to know.** Each target vault must have the **Local REST API** plugin installed and enabled. It is the only universal prerequisite; the other plugins (bridge, Smart Connections, Templater) only serve specific features, listed sheet by sheet.

## The `vault` parameter and searching several vaults (`"@bound"` and `"*"`)

**The need.** Sometimes you know exactly which vault to search; sometimes you want to ask "where did I write that down?" without remembering the vault. But searching everywhere is not free: on 22 November 2026, in a workspace bound to a primary vault and a single secondary one, an agent ran `search` with `"*"` and swept thirteen vaults, including vaults unrelated to the question, then reported a closed and irrelevant vault as "not checked". The rule adopted: in a bound workspace, you search the vaults of the binding; searching all vaults remains the exception and asks, by default, for the user's explicit agreement (this is the `ask` search scope; you can allow it without being asked each time, or forbid it, see "Your choice, workspace by workspace" below).

**What it does.** Every tool accepts `vault: "<name>"` to target a specific vault, or omits the parameter to use the default vault. The search tools (`search`, `search_smart`) also accept two special values (no other tool accepts them):

- **`"@bound"`** queries, in a single call, the primary vault **and** the secondary vaults the current workspace is bound to. A paused secondary is left aside, as is a secondary that the session did not load or for which it has no API key. Each vault set aside is named in `skipped`, with its reason (`paused`, `not-loaded`, `missing-api-key` or `unreachable`); a bound vault that was queried without answering appears in `unanswered`. When one of these cases occurs, `coverageWarning` begins with "INCOMPLETE": the results then say nothing about the content of those vaults, and the assistant must tell the user. The response also carries `scope: "bound"`, `boundVaults` and `searched`. In a workspace **without** a binding, `"@bound"` has no meaning and is refused (validation error).
- **`"*"`** queries **all** the vaults the session can reach (the `vaultReach` / `openVaults` scope still applies). In a workspace **without** a binding, nothing has changed: no refusal, no extra field in the response. In a **bound** workspace, `"*"` is refused by default (`ask` search scope, error category `permission`) unless the call carries `confirmAllVaults: true`. The assistant must only set this flag after asking the user "Do you want me to search all declared and reachable vaults?" and getting an explicit yes. The refusal message names the bound vaults, gives the `"@bound"` call to make instead and recalls the question to ask. Once the search is accepted, the response adds `scope: "all"`, `boundVaults`, `unanswered` (the bound vaults that did not answer: a real gap, flagged by `coverageWarning`) and `unansweredOutsideBinding` together with a `coverageNote`: a vault outside the binding that did not answer is **not** a gap in the response, since it was only searched because the user had asked for "all".

**How to use it.**

> "search for "money management" in the project's vaults" (the assistant uses `"@bound"`; if you do not specify, a search targets the default vault) — or "search all my vaults" (you are the one asking: your request counts as agreement, and the assistant passes `confirmAllVaults: true`; unless you have forbidden these searches, see below). If it thinks on its own that a wider search would help, it must first ask you the question.

```jsonc
// search — the vaults bound to the workspace, in one call:
{ "vault": "@bound", "query": "money management" }

// search_smart — same thing, semantic:
{ "vault": "@bound", "query": "what did I learn this week?" }

// All reachable vaults — by default (`ask` scope), only after an explicit "yes"
// from the user when the workspace is bound:
{ "vault": "*", "confirmAllVaults": true, "query": "money management" }
```

**Good to know.** Like the scope and the write tiers, this guard is a **hygiene measure against inadvertence**, not an access control: the flag is set by the model on the strength of a conversation, and nothing checks that the user really said yes. It serves to make the wider search a deliberate act. Fan-out (`"*"` as well as `"@bound"`) is refused when the router is locked to a vault (see [lock mode, sheet 11](11-securite-et-isolation.en.md)).

**Your choice, workspace by workspace.** The behavior of `"*"` in a bound workspace is a setting, the *search scope*, which you choose in the Configuration tab of the vault panel, section "Search outside the bound vaults". Three choices, only one active:

- "Allow searching every reachable vault automatically, even vaults not bound to the workspace" (`auto`): the assistant may use `"*"` without asking you;
- "Allow searching every reachable vault on request, even vaults not bound to the workspace" (`ask`, **the default**): the behavior described above, with your agreement each time;
- "Never allow searching vaults not bound to the workspace" (`never`): `"*"` is refused, even with `confirmAllVaults`, even if you ask for it in the conversation; a search that names a vault outside the binding (for example `vault: "family"`) is refused too; only the panel changes it.

Searching the bound vaults (`"@bound"`) is not affected by this choice (only a session lock refuses it). The choice is kept in your own router configuration, on the workspace binding (`searchScope`), and the tool behind the panel is called `set_search_scope_mode`. Like the write tiers, it is a protection against inadvertence, and its description forbids the assistant from changing this choice on its own initiative. **Widening the search (from "never" to "on request", then to "automatic") is only done by a click in the panel.** The router refuses a widening that does not carry the panel's mark (`fromVaultPanel`), and the panel does not let the assistant use this mark: it sees the assistant's tool calls, never its own. The assistant can always tighten the choice, if you ask it to. Removing the binding would make the search free: as long as the choice is "never", `confirm_workspace_binding({ clear: true })` is therefore refused. You must first choose another option in the panel. For the same reason, under "never", no tool can add a vault to the binding: neither another primary, nor a new secondary. This is true for the binding itself, the persistent lock (`lock_vault`) and the creation of a vault with binding (`provision_vault`). Only a binding click in the panel can add a vault. Creation with binding is refused before creating anything, even from the panel: you must first change the choice, or create the vault without binding it. This applies even to recreating the primary vault already bound. Only one case escapes this upfront refusal: if another session switches the choice to "never" during the creation. The vault is then created, and its binding is only refused if it adds a vault. Removing a vault remains always possible. In Claude Code's automatic mode, the panel needs the permission rule `mcp__plugin_obsidian-router_router__set_search_scope_mode` in `~/.claude/settings.json`; thanks to this double lock, this rule no longer lets the assistant widen the search. Three cases remain out of reach: another MCP client without the panel, whose assistant would forge the mark despite the tool description; a proxy that would rename the tool or wrap its arguments; and an assistant that would edit the configuration file by hand with a terminal.

**Which binding counts.** That of the folder in which **the router process** runs. For a local Claude Code session, it is the project folder: the rule applies as described. For a router served over HTTP (`serve-http`, MCPHub), it is the server's folder, not the client's: if that folder is bound to nothing, `"*"` remains free there and `"@bound"` is refused there, whatever project the person calling it works in.

**Two reserved names.** Because `search` and `search_smart` read `"*"` and `"@bound"` as selectors, a vault registered under one of these names could not be searched by its name; `register_remote_vault`, `provision_vault` and `setup-vault.mjs` therefore refuse both. Only a hand edit of `config.json`, or a `VAULT_*` environment variable, can still register a vault under one of these names; nothing refuses it at load time.

**When the binding changes during a session.** The rule reads the binding the router has **loaded**. If another session binds this workspace or pauses a secondary, this one sees it when its configuration reloads — automatically by default, never with `--no-watch`. It is the same rule as for the scope and the write tiers.

## Resolving the default vault

**The need.** When a call omits `vault`, the router must choose one — and the right choice depends on context: the same *"search my notes on X"* must target the trading vault when you work on the trading project, and the research vault when you are in a research repo.

**What it does.** The router resolves the default through a cascade, in decreasing priority:

0. **The confirmed workspace binding** — what you bound this folder to, in `workspaceBindings` of your own `config.json`, indexed by its canonical path. The only level that cannot arrive with a `git clone`. **A Git working copy (`git worktree`) without an entry of its own inherits that of its main repository** (v0.123.0) — see "Git working copies" further down.
1. **`OBSIDIAN_ROUTER_DEFAULT_VAULT`** (env variable) — explicit override, **from the host only** (MCP server declaration, launcher, shell). The same variable in a project's `.env` is a *proposal*: reported, never applied — and **refusable**: `confirm_workspace_binding({ refuse: "<vault>" })` records the refusal in your `config.json` (`workspaceRefusals`, which silences the question) and, only if it is indeed this `.env` that proposed this vault, a line `OBSIDIAN_ROUTER_REFUSED_VAULT` next to the proposal — a portable hint that survives an uninstall of the router and silences no one: after a reinstall, the question is asked once more, with this context. `retract` takes back a refusal; binding the vault takes it back too.
2. **`VAULT_PATH`** (env variable) — auto-detection. If the path matches a vault of the `portRegistry`, that vault becomes the default. From a project's `.env`, honored only if it names **this very folder** — the case that `setup-vault.mjs` writes into the `.env` of each bootstrapped vault, so opening Claude Code **in** a vault folder "just works".
3. **`config.defaultVault`** — the global default of `config.json`.
4. First reachable local vault, then first active vault — the historical safety nets.

The router automatically loads the `.env` of the current directory at startup: no extra tooling is needed. It **remembers where each value comes from** — from the file or from the host — and that origin is what separates a proposal from a decision.

**How to use it.** Three concrete cases:

- **Your project IS a vault** — nothing to do: the `.env` written at bootstrap contains `VAULT_PATH`, auto-detection does the rest.
- **Your project is not a vault but works with one** — add a line to the project's `.env`:
  ```
  OBSIDIAN_ROUTER_DEFAULT_VAULT=recherche
  ```
- **Your project is a vault but you want another default** — the same line in the vault's `.env`: level 1 wins over auto-detection.

To check what the router chose: *"list my vaults"* — the response contains a `defaultVault` field.

### Git working copies: the main repository's binding is inherited (v0.123.0)

**The need.** Claude Code often creates a Git working copy (*worktree*) under `<repo>\.claude\worktrees\<name>`. Since bindings are stored by exact path, each copy started with no binding, or with a wrong one, even though the repository it came from was bound — and it had to be fixed by hand.

**What it does.** When the working folder is a Git working copy **and** has no entry of its own in `workspaceBindings`, the router reads the entry of its main repository and uses it as is: primary, secondaries (`also`), their write levels (`alsoLocked`, `alsoWritable`), paused secondaries (`alsoPaused`), the lock (`locked`) and the primary's level.

- **Dynamic inheritance, read-only.** Nothing is copied into the config: the main repository remains the only source. Changing its binding changes that of all its copies without their own entry **at the next read of the config**: immediately for `workspaceBindingOnFile` of `list_vaults` and for the briefing of the next session; for an already open session (its `workspaceBinding`, its routing, the panel tiles), when it reloads its config (automatic reload, on by default, disabled by `--no-watch`) or at its next startup. A known limit, which is not new: a reload keeps the session's lock as it was as long as its vault stays loaded and reachable; a lock (`locked`) added in the main repository, or removed while its vault stays reachable, is only applied by an already open session of the copy at its next startup — as for any binding changed by another session today.
- **An own entry always comes first.** A binding change made from the copy (`confirm_workspace_binding`, `set_secondary_vault_mode`, `set_primary_vault_mode`, `lock_vault --persist`, a click in the Vaults panel) creates an entry for the copy, starting from what it inherited; the main repository's entry is never modified. `confirm_workspace_binding({ clear: true })` from the copy removes its own entry, and it inherits again; without an own entry, there is nothing to remove and the tool says so.
- **Where it comes from, said everywhere.** `list_vaults` returns `workspaceBinding.inheritedFrom` (the path of the main repository, or `null`) and `workspaceBindingOnFile.inheritedFrom`; the session start briefing and the Vaults panel write it in plain words.
- **Security.** The copy is recognized by reading Git's files, without running Git: `.git` is a **file** `gitdir: <repo>/.git/worktrees/<name>`, that folder contains `commondir` and a `gitdir` that must **point back** to this `.git`. A downloaded folder whose `.git` claims to belong to another repository fails this check (the back pointer, stored in the `.git` of the real repository, designates the real copy). The comparison is made on the **physical** paths (resolved by the file system: junctions, links, actual case), and nothing outside the copy is opened as long as the designated repository is not already bound in your config — a pointer to an unbound folder or an unreachable network share costs only one local read. And even a valid pointer only gives a **path**: the binding always comes from your `config.json`, never from a project file. Nothing is written by the read.
- **Limits.** Only the exact folder of the copy inherits, not its subfolders (as for any binding). A bare repository has no main folder: its copies inherit nothing. An unreadable own entry (to be repaired) blocks inheritance instead of masking it. Binding keys being case-insensitive on Windows, two repositories whose folders differ only in case (possible in a Windows folder made case-sensitive) share the same key: this is a property of all bindings, not specific to copies.
- **Shared writes.** A copy that inherits writes to the same vaults as its main repository: the shared-vault guard counts it as a second writer (the copies that Git has registered and that still exist, without an own entry). Writes to these vaults then require a precondition (`ifMatch`…), as for any vault declared by two workspaces.

**Good to know.** If `OBSIDIAN_ROUTER_DEFAULT_VAULT` points to an unknown name (typo, disabled vault), the router does not crash: it falls back to the following levels and emits a clear warning on stderr listing the active vaults.

## Remote vaults

**The need.** A vault running on a NAS, a dedicated server or behind a tunnel must be as easy to use as a local vault.

**What it does.** The `remoteVaults` section of `config.json` declares a vault by its URL and API key — the router then makes no difference in how it treats it:

```jsonc
"remoteVaults": [
  { "name": "qnap", "baseUrl": "https://192.168.1.11:27125", "apiKey": "...", "tlsInsecure": true }
]
```

`tlsInsecure: true` accepts a self-signed certificate (typical of the Local REST API plugin); `extraHeaders` lets you pass additional headers, for example Cloudflare Access service tokens.

**How to use it.** Full guide: [`docs/remote-vaults.md`](../remote-vaults.md). To expose a vault through a Cloudflare tunnel (with optional authentication): [`docs/cloudflare-tunnel.md`](../cloudflare-tunnel.md). To generate a complete server deployment configuration (container + nginx + `VAULT_*` line): see `gen-obsidian-deploy` in [sheet 13](13-installation-et-administration.en.md).

## Defining a vault by environment variable (`VAULT_<NAME>`)

**The need.** On an MCPHub-type deployment, you want to be able to add or change a vault from the server's dashboard — without SSH or file editing.

**What it does.** A `VAULT_<NAME>` variable containing the vault config as JSON is a **third source of configuration**, merged after `portRegistry` and `remoteVaults` (it overwrites a vault of the same name). Required fields: `name`, `baseUrl`, `apiKey` (the bare token — the router adds `Authorization: Bearer` itself). Optional: `description`, `tlsInsecure`, `timeoutMs`.

```bash
VAULT_NOTES={"name":"notes","baseUrl":"http://192.168.1.10:27124","apiKey":"<token>"}
```

**Good to know.** Parsing is defensive: a malformed entry is ignored with a warning that names the faulty variable **without ever logging the value** (it may contain the API key). A broken variable never brings down the others. It is opt-in: without `VAULT_*`, nothing changes.

## Disabling a vault temporarily

**The need.** Hide a vault (experimental, under maintenance, archived) without losing its configuration.

**What it does.** Two mechanisms:

```jsonc
// Global blacklist, by name (local AND remote vaults):
"disabledVaults": ["template", "experimental-vps"],

// Or a flag per remote vault:
"remoteVaults": [ { "name": "qnap", "...": "...", "enabled": false } ]
```

Disabled vaults no longer appear in `list_vaults` and are no longer pinged, but remain visible in the startup log (`N disabled: ...`) so they are not forgotten.

## Hot reload of the configuration

**The need.** Add a vault (through `setup-vault.mjs` or by hand) without having to restart the router or relaunch your Claude session.

**What it does.** By default, the router watches `config.json` and reloads automatically when the file changes. The new vault is visible at the next `list_vaults`.

**How to use it.** Nothing to do — it is the default behavior. To disable it: launch the binary with `--no-watch`.

## CLI flags

The binary accepts a few flags useful for diagnosis and non-standard setups:

```bash
obsidian-mcp-router --version
obsidian-mcp-router --help
obsidian-mcp-router --config /path/custom/config.json
obsidian-mcp-router --no-watch     # disables config hot-reload
```
