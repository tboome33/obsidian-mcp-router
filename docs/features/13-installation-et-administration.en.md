# 13 · Installation and administration

🇫🇷 [Lire cette page en français](13-installation-et-administration.md)

Everything that installs, creates, attaches, diagnoses, synchronizes and updates — the life cycle of the router and the vaults. Most of these operations are conversational: describe what you want, and the matching skill runs through the procedure.

## `/meta-setup` — install the router on a machine

**The need.** The first quarter of an hour: clone, link the binary, register the MCP, without getting Claude's config files wrong.

**What it does.** Runs through the whole installation: clone of the repo, `npm install` + `npm link`, registration of the binary in `~/.claude.json` (user scope), and checks. It also detects a skill listing budget that is too small (symptom: *“Skill listing will be truncated”* at startup) and offers the fix (`skillListingBudgetFraction: 0.05`).

**How to use it.**

> “install the router on this machine”, “setup obsidian-mcp-router” — or `/obsidian-router:meta-setup`

**Good to know.** The installation has two halves: the **MCP server** (the tools) and the **Claude Code plugin** (the slash commands + skills). The plugin is enabled **per workspace**, not globally — it costs ~10k tokens of context per session, which you only want to pay where you use Obsidian. Step-by-step details: Install section of the [README](../../README.md).

## The reference vault — the model for all the others

**The need.** Every new vault needs the same base: plugins (Local REST API, bridge, Smart Connections, Templater), CSS snippets, root docs. Redoing it by hand for each vault does not scale.

**What it does.** A special vault registered as the **reference** holds the canonical set of plugins and config; `setup-vault.mjs` clones it into each new vault. Bootstrap in one command from the shipped skeleton:

```bash
node scripts/setup-vault.mjs --bootstrap-reference <path>
```

(it scaffolds the skeleton [`templates/reference-vault-skeleton/`](../../templates/reference-vault-skeleton/) and downloads the bridge plugin). Full procedure and troubleshooting: [`docs/reference-vault-setup.md`](../reference-vault-setup.md).

## `/meta-attach-vault` — the creation and attachment wizard

**The need.** “Set up Obsidian for this project” actually covers about ten steps: create or choose the vault, provision the plugins, scaffold the wiki, bind the workspace, adjust the `.gitignore`, choose the conventions. You want a single point of entry.

**What it does.** An interactive wizard that covers the three scenarios — attach a vault to a code workspace (the dominant case), bootstrap a standalone vault, register a remote vault. Since v0.35.0, creation is **defaults-first**: the engine computes a complete default plan, shows it in one line, and you accept it as is (the happy path = a single interaction) or adjust any point (name · location · template source · plugins · theme · wiki mode).

**How to use it.**

> “set up Obsidian for this project”, “attach a vault to this workspace”, “connect my remote vault” — or `/obsidian-router:meta-attach-vault`

**Good to know.** The wizard works from **any LLM harness**, not only Claude Code: the two MCP tools `plan_vault` (read-only, computes the plan) and `provision_vault` (applies it) can be called by any agent — playbook in [`docs/vault-wizard.md`](../vault-wizard.md). Directly on the CLI: `node scripts/setup-vault.mjs "<path>" --dry-run --json` to preview, then without `--dry-run` to apply. Guards: local-only tools (hidden on gated deployments), paths outside the known roots refused — judged on the real path, links resolved —, secrets always regenerated (never copied from a source vault). When `provision_vault` is the one creating the vault, the folder is pinned during the whole creation, it must be the one the check approved, and creation is refused if the target folder already contains a link, a junction or a hard link (or a `.git` when `gitInit` is requested); on Windows, this requires an NTFS disk (a vault on a FAT32 or cloud drive letter is refused by this tool — the CLI, run by hand, is not affected).

## `scripts/setup-vault.mjs` — the CLI Swiss Army knife

The script behind the wizard can be used directly, with subcommands for everyday administration:

| Command | Effect |
|---|---|
| `setup-vault.mjs "<path>"` | Bootstrap/provision a vault (plugins cloned from the reference, `.env`, wiki, hooks). `--dry-run --json` to preview, `--help` for all the flags. |
| `--bootstrap-reference <path>` | Create the reference vault from the shipped skeleton. |
| `--link-workspace <workspace> <vault>` | Associate a code repo with a vault: records the **binding** in `workspaceBindings` of your `config.json` (which is what decides) and writes `OBSIDIAN_ROUTER_DEFAULT_VAULT` in the workspace `.env` (a portable hint for another machine). `--unlink-workspace` to remove it. |
| `--attach <vault> [--also <other>]` | Same thing from the current workspace, secondaries included — until now the `--also` entries were only known to `CLAUDE.md`, not to the router. It also accepts a **remote** vault (`remoteVaults`), with `--local-path <folder>` when its files are on this machine, and ends with a verified **final state** (see below). |
| `--repair-binding <workspace>` | **Repair** a binding the router can no longer read, from a terminal — the path that only existed in an MCP session. `--dry-run` shows the plan and prints a seal; applying it **requires** that seal (`--approved-plan-sha256`). It **keeps** everything the entry holds — secondaries, local tiers, lock, unknown fields, and the former primary, demoted to the top of `also`. `--primary <vault>` is only needed if the entry names no bindable primary; `--locked` / `--no-locked` to decide on the lock. Details and guards: [sheet 11](11-securite-et-isolation.en.md). |
| `--sync-all` | Propagate snippets/plugins from the reference to **all** vaults (idempotent; `--force` re-clones). |
| `"<path>" --sync-plugins [--dry-run]` | Same thing for a single vault; `--dry-run` details the plan plugin by plugin without writing anything. `--lang <code>` and `--container`: see below. |
| `obsidian-mcp-router --install-plugins <vault>` | Download the code of the plugins that a vault enables without having it — sealed plan, see below. |
| `obsidian-mcp-router --plugin-health <vault> [--json]` | Say, plugin by plugin, what is on disk and what Obsidian has loaded. |
| `--install-hooks` / `--hooks-status` / `--no-hooks` | Manage the hooks ([sheet 12](12-hooks-et-automatisations.en.md)). |
| `--status` | Overview of the current state (also: `npm run status`). |
| `--migrate-wiki-meta` | Migrate an old vault to the `wiki-meta/` structure (scaffolds separated from content). |

### Attach a remote vault — up to “ready yes”

**The need.** A vault served by an Obsidian running in a container (linuxserver image, Local REST API on a local network address) whose files are nevertheless on the router's machine. Before, `--attach` refused it (“not in portRegistry”), the sync announced plugins it had not installed, nothing said to reload Obsidian or to install the bridge, the conventions were never offered, and the `CLAUDE.md` block stated that a nonexistent `hot.md` was loaded at startup. Each missing step was discovered by hand.

**What it does.**

- `--attach <name>` first looks for the name among the local vaults, **then** in `remoteVaults` (never instead of them), and binds the workspace to the remote vault. A remote vault that does not have a wiki yet is attached with a warning, not refused.
- `--attach <remote> --local-path <absolute-folder>` **verifies** that the folder really is that vault: it compares the content of one same file on both sides (`wiki-meta/catalog.md` first, otherwise a note at the root, read through the REST API). If they differ, or if the folder does not exist, the command refuses **without writing anything**; if nothing can be compared, the folder is not recorded. Once verified, it is recorded in `remoteVaults[].localPath` ([`docs/remote-vaults.md`](../remote-vaults.md) says what this field opens and does not open).
- The `CLAUDE.md` block no longer claims that `hot.md` is “auto-loaded” when it does not exist, or when the vault is remote without a verified local folder; `--attach` reports it in both cases.
- The command ends with **“État final / Final state”**: the vault and its type, the local folder, the wiki (catalog, `hot.md`), the plugins that have their code among those the reference skeleton enables (and which ones are missing, or are enabled without code), the bridge, the installed conventions and the recommended ones still absent. All of this is **read from the vault's disk** — the folder of a local vault, or the verified `--local-path` of a remote vault. Without a disk, plugins and conventions are shown as `unknown`: the command does not guess.
- If something is missing, it prints the **next steps, in order**: `--install-plugins` (sealed) → reload Obsidian + `--plugin-health` → `/obsidian-router:wiki` → the conventions picker. It only shows `ready yes` when plugins, wiki and conventions are all verified.

**How to use it.** From the workspace, in a terminal:

```bash
obsidian-mcp-router --attach "<name>" --local-path <absolute-folder>
```

`--local-path` only if the vault's files are on this machine (the volume of a container, for example). The `/meta-attach-vault` wizard chains the whole remote journey by itself: attach → plugins → wiki → conventions → new attach, up to `ready yes`.

### A vault's plugins: `--install-plugins` and `--plugin-health`

**The need.** A vault can list a plugin as enabled without having its code (skeleton cloned without binaries, sync that only copied the settings): Obsidian then shows nothing at all. And having third-party code downloaded by an agent that improvises is not acceptable.

**What it does.**

- **`obsidian-mcp-router --plugin-health <vault> [--json] [--offline]`** — read-only. Per plugin: code on disk, enabled, version and, when the REST API answers, loaded or not by Obsidian (`GET /commands/`, plus a probe of the bridge's click-to-open route). It names “enabled without code” and “bridge absent” with their remedy. Exit code `1` when Local REST API or the bridge does not have its code; `--offline` skips the live check.
- **`obsidian-mcp-router --install-plugins <vault> --dry-run`** — resolves each missing plugin (those the vault enables, plus Local REST API and the bridge) through Obsidian's official registry (`obsidianmd/obsidian-releases`) and the latest GitHub release of the repository, following renamed or moved repositories (for example `obsidian-style-settings`, now under `community-archive/`) and showing where they ended up. It prints assets, sizes and destination, then a **seal**. Applying requires `--approved-plan-sha256 <seal>` and refuses if anything has changed in the meantime: there is no application without a seal. `--only id,id` restricts the list.
- **Guards**: only the plugins on the allowed list are downloaded; only over HTTPS, from GitHub hosts verified at **each** redirect; capped sizes; the manifest `id` must match. An existing `main.js` is kept unless `--force`; `data.json` is never touched. The bridge comes from its own GitHub release and therefore no longer depends on BRAT.
- A remote vault must have a `localPath`: without it, both commands refuse and say so.

**Good to know.** After an installation, reload Obsidian (Ctrl+P → “Reload app without saving”; in a container, the same command in the web interface, or `docker compose restart`), disable restricted mode, then run `--plugin-health` again.

### The plugin sync says what it really did

**The need.** `--sync-plugins`, `--sync-all` and `--sync-from-github` announced “Synced 4 new plugin(s)” when three had only received a `data.json`, and said nothing about the marketplace plugins that the skeleton enables without shipping them.

**What it does.**

- The report has three columns: **code installed** (`main.js` + `manifest.json` present in the vault after the copy), **settings only (code still to be installed)**, and **enabled without code**. The ids stay written in `community-plugins.json`, so that a plugin is activated as soon as its code arrives — but they no longer count as synchronized. The missing marketplace plugins come with the manual steps and `obsidian-mcp-router --install-plugins <vault>`.
- A **checklist after the sync**, adapted to the vault: reload Obsidian (command palette on the desktop, or the container's web interface / `docker compose restart`), disable restricted mode, enable the plugins, run BRAT's “Check for updates”, verify with `--plugin-health`. `--container` chooses the container variant.
- `--dry-run` details each vault and each plugin: files copied, code or settings only, what is skipped and why, what is enabled, what remains without code, `.smart-env` and root documents. New: `<vault> --sync-plugins --dry-run`. For `--sync-from-github`, the plan seal now covers this per-plugin plan and `--lang`; it is verified after the archive has been extracted into a temporary folder and before touching any vault at all.
- `--lang <code>` chooses the embedding model of a `.smart-env` **created** by the sync: `en` keeps `TaylorAI/bge-micro-v2`; the other languages get the multilingual `onnx-community/embeddinggemma-300m-ONNX` (`zh`: `Xenova/jina-embeddings-v2-base-zh`). Without `--lang`, the language the vault already declares (languages convention, Smart Connections settings) is used, otherwise a hint is shown. An existing `.smart-env` is never overwritten.
- The `README.md` of the shipped skeleton is no longer copied into vaults (Smart Connections indexed it as a note of the user's). The `README.md` of a reference vault of your own keeps traveling as before.

## Vault conformity — three moments, and what they do not cover

**The need.** A vault managed by the router carries two *derived* artifacts: the OKF projections under `wiki/` (root index, one `index.md` per content directory, `log.md`) and the local BM25 index `wiki-meta/search-index.json`. For a long time neither of them had a reliable trigger. The index was an opt-in that nothing called — on a vault without Smart Connections, `search_smart` then found itself **without any tier** and failed instead of degrading. As for the projections, they are only refreshed by the debounced middleware on writes **from the router**: a directory created by hand in Obsidian leaves them drifted until the next contact.

**What it does.** Three moments, each with its own scope.

| Moment | Who | Effect |
|---|---|---|
| **Birth** | `setup-vault.mjs <path>` (therefore `provision_vault`, `--link-workspace`, the bootstrap branch of `/meta-attach-vault`) | The vault leaves the scaffolder with its projections **and** its `wiki-meta/search-index.json`. On disk, without Obsidian open. Idempotent by content hash: re-scaffolding rewrites nothing. |
| **Opening** | the **bridge** plugin, inside Obsidian | Checks for the **presence** of the navigation files when the vault finishes loading, and shows a Notice if any are missing. **Detection only** — the bridge never generates. Per-vault switch, **OFF by default**. |
| **Contact** | the router, at the first tool call of a session on a vault | Refreshes the derived projections and rebuilds the stale or absent index. Once per session and per vault. |
| **Maintenance** | the debounced flush after a write (~15 s) | Refreshes **both** artifacts, not only the projections: without that, the index repaired at contact would be stale from the session's first write on and would stay so until the next session. |

**The opt-in is the `wiki-meta/` scaffold.** A vault is “managed by the router” when it carries `wiki-meta/catalog.md` (or `wiki-meta/index.md` on a vault not yet migrated) — the artifact the provisioner writes. Without it: **no write, no Notice, no message**. Both halves use this same signal, which makes the sentence in the bridge's Notice (“the router repairs”) true instead of merely hoping so.

**Contact triggers.** Only the tools that **really target a vault** (those whose schema declares `vault`) trigger, **on success as on failure** — a `search_smart` that fails for lack of an index is precisely the call that proves a repair is needed. Exempted: `build_search_index` and `refresh_okf_projections` in **both** modes (a `check: true` promises “without writing”, and an `apply` already repairs by itself), `plan_vault` / `provision_vault` (they talk about a vault that does not exist yet), `lock_vault` / `unlock_vaults`, and any converter without a target. `list_vaults` is the special case: it maintains the default vault **only if the ping of the same response has just said it is online**.

**The gaps, named.** The real coverage is **the union of the four**, not a guarantee:

- birth only concerns the vaults **created after** this version;
- opening **reports** nothing as long as the bridge switch is not turned on, and never repairs;
- a vault without a `wiki-meta/` scaffold is never touched — this is deliberate, and it is also a gap: a vault added by hand to the config without provisioning will never have a BM25 index;
- a vault that no session touches stays exactly in the state it is in.

**What is never overwritten — for the state observed at the snapshot.** An **unmarked** file sitting on a reserved projection path is somebody's content: reported as a conflict, left intact. On the **automatic** path, `wiki-meta/search-index.json` is left intact in two cases: a file that does not present itself as one of our indexes, **and** an index from **another router generation** (two versions rewriting each other's index at every session is a ping-pong that never converges — version migration is an explicit gesture). The **explicit** call of `build_search_index` keeps the old behavior: calling the tool is consenting.

**Conditional writes + non-destruction (the reserved paths).** The window between the snapshot and the write **exists and cannot be closed** against an external writer (a native `PUT /vault` — the router's own default write —, the open Obsidian editor, an Obsidian Sync/LiveSync apply): this is inherent to optimistic concurrency, and the bridge plugin documents it in black and white (“Atomicity — HONEST SCOPE” in its `vault-cas.ts`). What the automatic path **guarantees** is not the closing of the race, it is **non-destruction**: foreign content on a reserved path is **never lost without a recoverable copy**. Three modes, exposed in the result through `protectionMode`:
- `atomic-cooperative` — the bridge's `/vault-cas` serves the write; a divergence is **refused** (409) and the foreign file is left intact. Atomic **only between cooperative CAS writes**.
- `reduced-getcompare` (default without the bridge) — a **late re-read** decides: if it is still our projection, we regenerate; if it is a foreign file, we **copy its bytes into a unique timestamped sidecar** (`<path>.bak-<timestamp>[-n]`, excluded from the index and the projections) **before** regenerating, and the result names the backup. The window is **reduced** (to one re-read→write step), **not closed**: a file that lands *strictly* between that re-read and the write is still overwritten — and there, if it could not be re-read, it is lost. This is the residual sub-interval, proven by a dedicated test.
- `skipped-strict` (`OBSIDIAN_ROUTER_STRICT_RESERVED_CAS=1`, without the bridge) — the racy overwrite is **skipped** and reported as a capability conflict: zero overwrites of foreign files, at the cost of skipped repairs on a backend without CAS.

**DELETEs are never automatic.** A generated `index.md` that has become stale (emptied directory) is **not deleted** at contact/flush — a deletion is irreversible. It is carried over in `pendingDeletes` and left to an explicit action.

**What is never deleted on an error.** A directory whose **listing fails** (timeout, 500) is invisible, not empty — and a plan computed on top of it would delete perfectly valid `index.md` files. An incomplete enumeration interrupts the refresh: neither write nor deletion.

**Cost.** Contact is not blocking, **except for `search_smart`**: it is the only call that waits for it, once per vault and per session, because a `search_smart` on a drifted vault has no search tier and would fail outright. For all the other tools, the repair starts after the call and benefits the **next** one. A failed repair does not condemn the session: the next trigger retries, within the limit of 3 attempts per vault and per session.

**A single lock.** The four rebuild paths — debounced flush, contact, `refresh_okf_projections`, `build_search_index` — go through the **same per-vault lock**. There are never two concurrent rebuilds of the same vault within one router process.

**Settings.**

| Variable | Effect |
|---|---|
| `OBSIDIAN_ROUTER_NO_AUTO_CONFORMANCE=true` | Turns off the “contact” moment. It is disabled anyway under `OBSIDIAN_ROUTER_READONLY` (repairing is writing). |
| `OBSIDIAN_ROUTER_NO_OKF_PROJECTIONS=true` | Turns off the “projections” half of the flush **and** of the contact; the BM25 index is still maintained. |
| `OBSIDIAN_ROUTER_PROJECTIONS_DEBOUNCE_MS=<ms>` | Debounce window of the flush after a write (default 15,000 ms). |
| `OBSIDIAN_ROUTER_STRICT_RESERVED_CAS=true` | On a backend **without** bridge CAS: skips the racy overwrite of a reserved path (capability conflict) instead of the backup-then-rewrite fallback. Zero overwrites of foreign files, at the cost of skipped repairs. Default: `reduced-getcompare` fallback. |

### The limits — known, accepted, not fixed

Written here rather than discovered later:

- **Snapshot → write TOCTOU window.** A refresh enumerates the tree, reads the pages, computes a plan, then writes. A page created or deleted *during* this interval is not in the plan. The result is not corrupted — the projections are pure functions of the tree, so the next pass corrects it — but in between, an index may describe a tree from three seconds ago. The `approvedPlanSha256` seal covers the case where this really matters (applying a plan you have reviewed), not the automatic path.
- **The window on a RESERVED path is reduced, not closed — but data loss is.** The conditional writes + the backup (described above) bring the risk down to a **re-read→write sub-interval**, and guarantee that a foreign file *seen* at the re-read is backed up before being overwritten. What remains open: a file that lands *strictly* within this sub-interval (after the re-read, before the write) is overwritten, and since the re-read did not see it, it is **not** backed up. This residual window is **not** proportional to a fixed duration: it depends on the vault's latency, on a proxy, on the load — so we never claim it is “of the order of a millisecond”. Vector: a sync client (Obsidian Sync, Dropbox, iCloud, LiveSync) that drops a file at exactly that instant. Closing it *completely* would require **every** writer to go through the CAS (the Obsidian editor, the sync, the native PUT do not) — structurally out of reach of the router alone.
- **The non-destructive CREATE DEPENDS on the server honoring the header.** When a reserved path was *absent* at the snapshot, the protection is delegated to the server through the header `Apply-If-Content-Preexists: false` (“create only if absent, otherwise 409”). On a Local REST API that **honors** the header, a foreign file that appeared in the window makes the CREATE fail → conflict, foreign file intact. But on an **old or non-compliant backend that ignores it**, the CREATE becomes an ordinary PUT: a foreign file that appeared in the window is **overwritten with neither sidecar nor conflict**. That guarantee is therefore not ours — it is the server's; it cannot be closed on the router side without reopening another window. Alongside the re-read→PUT sub-interval, it is the second documented possible loss.
- **Multi-process concurrency.** The per-vault lock is a **process** singleton. Two routers on the same vault (two Claude sessions, one MCPHub and one local) converge — each recomputes everything from the tree — but they do not negotiate: two writes can follow one another where one would have been enough. No corruption, duplicated work.
- **Two sweeps per pass.** The projections and the BM25 index enumerate and re-read the tree **each on their own**. This is an accepted optimization debt (a shared snapshot would pay it off), not a correctness defect: the real cost is doubled on a large vault.
- **“One process = one session”.** The “once per session” deduplication is in reality “once per router process”. That is exact for the nominal case (Claude Code starts one router per session) and wrong for a shared long-lived router: that one does one pass per vault over its whole lifetime, not one per client session.
- **`--attach` and `--sync-plugins` do not write into the vault.** `--attach` only touches the workspace and the router config (the binding, and a verified `localPath`); `--sync-plugins` / `--sync-from-github` propagate plugins and `--install-plugins` downloads their code into `.obsidian/plugins/` — none writes under `wiki/`. None maintains the indexes — this is deliberate. **If a future sync flow starts mutating `wiki/`, it will have to maintain both indexes**, otherwise it will recreate exactly the drift that these four moments exist to absorb.

## `/meta-status` — the diagnosis

**The need.** “It does not work” has about ten possible causes: Obsidian closed, REST plugin disabled, API key missing, port changed, vault disabled. You need a diagnosis that **names** the cause and the remedy.

**What it does.** Pings each configured vault and reports online/offline/auth problem, with a suggested fix **per type of problem**. For each vault whose disk is readable from here (local, or remote with `localPath`), it also runs `--plugin-health` — “the REST API answers” does not say “the vault has its plugins” — and never applies `--install-plugins` without you having seen and approved the plan. Finally, it reports the state of the conversion toolbox, yt-dlp included ([sheet 5](05-conversion-de-documents.en.md)).

**How to use it.**

> “diagnose the router”, “are my vaults reachable?” — or `/obsidian-router:meta-status` (also: `npm run status`)

## `/meta-sync-template` — propagate the reference

**The need.** You update a plugin or a CSS snippet in the reference vault: the other vaults should benefit without manual re-provisioning.

**What it does.** An interactive picker lists each vault (online status, presence of the REST plugin) and propagates plugins/snippets/docs from the reference to all or to a subset, with `--force` to re-clone what exists.

**How to use it.**

> “synchronize the template to all vaults”, “push the reference plugins to X” — or `/obsidian-router:meta-sync-template`

## `/conventions` — the installable working rules

**The need.** The rules that make a vault pleasant to live in (bilingualism, roadmap discipline, log hygiene…) must be **materialized in the vault's CLAUDE.md** to apply to every session — and be cleanly installable/uninstallable, not copy-pasted by hand.

**What it does.** Installs, removes, lists and propagates ready-to-use conventions across vaults. The shipped catalog:

| Convention | What it imposes |
|---|---|
| `source-type` | Each page declares the origin of its content (primary source, inferred…). |
| `languages` | The vault's languages, declared per vault (`fr`; `fr, en`…): only one → everything in that language, whatever the conversation; several → one section per language. Replaces `bilingual` (retired on 2026-09-26, still recognized for migration). |
| `heading-hierarchy` | Clean heading hierarchy (no skipped levels). |
| `claim-citations` | Claims cite their sources. |
| `roadmap-discipline` | Roadmaps in the vault, checkboxes ticked on ship, never any struck-through text on delivered items. |
| `log-discipline` | `journal.md` = thin index; the detail goes in `Sessions/`. |
| `wiki-query-first` | Consult the wiki before answering. |
| `path-disambiguation` | Never mix up the workspace path and the vault path. |
| `default-vault-health-check` | Check that the default vault is reachable at the start of a session. |
| `auto-enrichment` | The auto-enrichment instruction ([sheet 7](07-wiki-gestion-de-connaissances.en.md)). |
| `family-routing` | A single family vault: each note in the folder of the person it concerns, nothing sensitive without a yes. |

**How to use it.**

> “install the source-type convention on research”, “which conventions are active on this vault?”, “propagate source-type to all vaults” — or `/obsidian-router:conventions`

**Good to know.** Installation goes through the MCP tool `install_conventions({ vault, ids, dryRun? })`: **a single write** for several conventions, named by their id. The texts are read server-side from the package — the model no longer copies them into its calls. The conventions file is resolved through REST (two candidates present: refusal; none: `CLAUDE.md` is created). A convention already present is skipped (`alreadyPresent`), an unknown id is reported (`unknown`). The write is a compare-and-swap on the bytes read, so it works on a shared vault (`writesRequireIfMatch`), where the old append through `append_to_file` was refused; a 409 says to try again. The file is re-read after the write: `verified: true` means that each convention requested **and installable** appears in it exactly once; `satisfied: false` signals that a named id was unknown or retired (`retired`, e.g. `bilingual`) and therefore was not installed. The `languages` convention carries the vault's value: `languages: ["fr", "en"]` is mandatory to install it (refusal before any I/O otherwise), and `vaultLanguages` says what the file declares. The write mode is stated: `casMode: "atomic"` when the bridge exposes its compare-and-swap route; `"fallback"` otherwise — the router re-reads the file, compares its hash, then writes: a concurrent write between these two calls is not ruled out, and a vault that requires atomicity must have the bridge. `dryRun: true` with `ids: []` returns the library (retired conventions marked `retired: true`) and what is detected. `/meta-attach-vault` and `/obsidian-router:wiki` now offer the picker, pre-ticked, at the end of an attachment or a wiki creation.

**Removing a convention** goes through the same tool: `install_conventions({ vault, ids: [], remove: ["<id>"] })`. The section is located by the convention's heading, exactly as for detection. The actual order: the result is first computed and verified in memory (the file minus exactly the section, the other conventions identical to the byte, and no line of the removed text that reads as another heading); then the router writes a full copy of the file next to it (`<file>.bak-conventions-<YYYY-MM-DD-HHmmss>-<8 random hexadecimal characters>`, never on top of an existing file, re-read and compared); then it writes the conventions file; then it re-reads it. If the backup cannot be confirmed, the conventions file is not modified — but an unverified copy may remain in the vault, and the error says so (`backupState`). **A removal is only written through the bridge's compare-and-swap route** (`casMode: "atomic"`): without it, the call is refused (`cas_unavailable`), the file stays intact and the verified backup stays in place; the two-step fallback (`"fallback"`) is only used for installations. A section whose end is in doubt (code block closed by an indented fence) is refused, quoting the lines concerned, including in `dryRun`. The response says what was removed (`removed`), what was not there (`notPresent`) and where the backup is (`backup.path`). A section present twice is refused: it is up to the owner to say which one is theirs. A single call can install some conventions and remove others, in one write. `dryRun: true` shows the exact text that would disappear (`removalPreview`). Each convention has its explanation page in [`docs/conventions/`](../conventions/README.en.md).

## Updates — `check-router-update` and the two commands

**The need.** Know that a new version exists, and install it without breaking your setup.

**What it does.** The daily check hook ([sheet 12](12-hooks-et-automatisations.en.md)) warns you at the start of a session. The update itself comes down to two commands, to be run in a terminal, in this order:

```
claude plugin marketplace update obsidian-mcp-router-marketplace
claude plugin update obsidian-router@obsidian-mcp-router-marketplace
```

Then restart Claude Code. The details and the manual method are in [`docs/how-to-update.md`](../how-to-update.md).

## `gen-obsidian-deploy` — generate a server deployment

**The need.** Running a vault in a container on a server (LiveSync + REST API + browser GUI) requires a docker-compose, an nginx block and a router config line that are **consistent with one another** — a copy-paste error happens quickly.

**What it does.** Generates all three at once:

```bash
node scripts/gen-obsidian-deploy.mjs --name family --rest-port 27145 --mode wg --wg-host 10.8.0.1
```

Three network modes: `wg` (WireGuard only — for sensitive/medical data), `lan`, `public` (HTTPS + bearer; **refused** for a `--sensitive` vault). The `VAULT_*` line that is emitted is round-trip tested against the router's parser — it cannot drift. The secrets are placeholders, never made up. Full runbook (including LiveSync onboarding): [`deploy/obsidian-server/`](../../deploy/obsidian-server/).

## Building your own macros

**The need.** The plugin's commands are deliberately **agnostic** — they work for any vault. Your own rituals (daily note, capture inbox, weekly rollup) deserve their own commands.

**What it does.** The pattern for building personal slash commands in `~/.claude/commands/` that chain the router's tools with your conventions, without forking the project. Guide and three starter examples: [`docs/building-commands.md`](../building-commands.md).

## The quick reference PDFs

The whole surface of the product — overview, setup, config, each slash command with its trigger phrases — condensed into 5 printable pages: [French](../quick-reference-fr.pdf) · [English](../quick-reference-en.pdf).
