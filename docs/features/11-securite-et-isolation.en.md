# 11 · Security and isolation

🇫🇷 [Lire cette page en français](11-securite-et-isolation.md)

A router that sees **all** your vaults must also know how to restrain itself: to a single vault for the duration of a session, to a subset for a given user, to read-only for a guest. And to refuse accidents by design — a hallucinated deletion, a request to the internal network, a sensitive vault served over an exposed link.

## Lock mode — locking the session to a single vault

**The need.** Three situations where multi-vault becomes a risk: working on a **sensitive** vault (legal, medical) without a write accidentally going elsewhere; a **shared** installation where everyone must stay in their own vault; a long ingestion session where the assistant must not "help" by filing things in a neighboring vault.

**What it does.** Once locked to a vault:

| Operation | Behavior |
|---|---|
| Call targeting the locked vault | ✅ goes through normally |
| Call **without** an explicit `vault` | ✅ resolved to the locked vault (short-circuits the default cascade) |
| Call targeting **another** vault | ❌ refused with an explicit message |
| Fan-out `vault: "*"` or `vault: "@bound"` | ❌ refused (same message: *Cannot fan-out …: this session is locked to one vault…*, with the requested value copied in) |
| `list_vaults` | ✅ always works; exposes `lockedTo` to display the state |

**How to use it.** Three ways in:

1. **Natural language / slash command**: *"lock to tradingview"*, *"I only want to work on tradingview"* — or `/obsidian-router:lock tradingview` (volatile), `--persist` to survive a restart.
2. **MCP tool**: `lock_vault({ vault: "tradingview" })`, with `persist: true` to record the lock on the workspace binding — the place a restart reads again — and write the portable hint into the `.env`.
3. **Env variable at startup**: `OBSIDIAN_ROUTER_LOCKED=tradingview` **from the host** (MCP server declaration, shell) — the router starts already locked. The same line in a project's `.env` no longer locks: locking is the strongest way to choose where writes land, so a file that travels with a clone may propose it, not impose it.

Unlocking: *"unlock the vaults"* — `/obsidian-router:unlock` (or `unlock_vaults`, `persist: true` to lift the lock on the binding **and** clean the `.env`). Changing target: lock again directly — the new lock atomically replaces the old one.

**Good to know.** `persist: true` is **refused when the current directory is your home**: it is almost always a launch of Claude Code from `~` by mistake, and creating a `~/.env` would be surprising. The in-memory lock still applies for the session.

## Multi-tenant — a shared router, rights per instance

**The need.** Hosting the router behind a hub (MCPHub, proxy) for several users: each one must see only **their** vaults, some must not be able to write, and you want to know **who** wrote what.

**What it does.** Three independent and composable environment variables — with none of them, the single-user behavior is unchanged:

| Variable | Effect |
|---|---|
| `OBSIDIAN_ROUTER_ALLOWED_VAULTS=a,b,c` | **Whitelist**: the instance sees only these vaults. Applied before the default vault is resolved, so the default falls within the allowed subset. |
| `OBSIDIAN_ROUTER_READONLY=true` | **Read-only**: the 17 write tools (including `download_page_assets` and `pptx_extract_assets`, which write files to disk) are removed from the tool list **and** refused on call — even a client that knows the tool name and calls it directly is blocked. |
| `OBSIDIAN_ROUTER_USER_ID=<slug>` | **Audit**: each successful write adds a timestamped line `[claude-write by <slug>] … <tool> path="…"` to the `wiki-meta/journal.md` of the affected vault. Best-effort: an audit failure never blocks the write. |

**How to use it.** An example of a scoped instance in a hub's config:

```json
"obsidian-router-julia": {
  "command": "obsidian-mcp-router",
  "env": {
    "OBSIDIAN_ROUTER_ALLOWED_VAULTS": "julia",
    "OBSIDIAN_ROUTER_READONLY": "true",
    "OBSIDIAN_ROUTER_USER_ID": "julia-guest"
  }
}
```

## Transport guard — never a sensitive vault over an exposed link

**The need.** On a server deployment, a configuration mistake must not be able to serve a medical or legal vault over an unencrypted public URL.

**What it does.** `OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK=true` makes the router **refuse to start** if the host of the `baseUrl` of a served vault is neither loopback (`127.0.0.1`/`::1`/`localhost`) nor within the WireGuard mesh `10.8.0.0/24`. It is a **fail-closed** check at boot, on the configuration: a vault can never be silently served over an exposed link. The check runs after the `ALLOWED_VAULTS` whitelist.

**Good to know.** Opt-in: not set = no change locally. The old name `OBSIDIAN_ROUTER_REQUIRE_WIREGUARD` still works as a deprecated alias.

## A vault reached without being declared — the refusal proposes, you decide

**The need.** With `vaultReach: "declared"`, a vault can only be reached from a workspace that declares it, as primary or secondary. The refusal already existed; what it could not do was say **what to do next** in a form the assistant could not distort. A sentence such as "bind this workspace to the vault" naturally translates into `confirm_workspace_binding({ vault: X })` — a call that **replaces** the primary and loses all the secondaries.

**What it does.** The refusal now carries an object, `bindingProposal`:

| Field | What it says |
|---|---|
| `proposedRole` | `primary` if this workspace has no binding, `secondary` if it already has one |
| `currentPrimary` | the primary in force, when there is one |
| `grants` | what the yes grants, spelled out |
| `willOpen` | whether accepting will open the vault in Obsidian |
| `accept` / `refuse` | the exact call, ready to copy |

The object is rendered **in the text first**, then in `_meta`: every MCP client reads the text, whereas `_meta` is a passthrough that the specification allows a client to ignore.

**Saying yes.** `confirm_workspace_binding({ accept: "<proposalId>" })`. The identifier is derived from the state of the binding — workspace, vault, role, hash — so it only resolves against the binding for which it was minted. If another session added a secondary, changed a tier or erased the binding in the meantime, the yes is refused without writing anything. **Reordering the secondaries is not a change**: the hash sorts them, and the check that applies the yes sorts them too, so that the two halves cannot give two different meanings to the same words.

After a refusal, run the call again and **read what comes back**. It will be a new proposal, or a success if the other session has already bound this vault, or a refusal without a proposal if it refused it or if the binding needs repair. The session refreshes from the file before answering — unless that file is unreadable at that moment, in which case it sticks to the last state it has **seen**, never to an older state. Which of the three answers you get depends on what the other session did.

**A call that writes nothing leaves your session alone.** Neither the default vault, nor the lock, nor the binding — and this last point matters more than it seems, since it is the binding that decides which vaults this session can reach. What makes the advice above accurate is therefore not an adoption, it is that the **proposal is minted from the file**: an identifier that died because a parallel session moved the binding is replaced, without anything being installed. Only refusals are picked up immediately: nothing routes through them, and a no given elsewhere must be honored at once.

And a lock can only be lifted by whoever set it: a `lock_vault` of this session survives a binding change, whereas a `lock_vault --persist`, recorded **on** the binding, follows it — that is the very point of having persisted it.

Acceptance **adds**. The vault becomes primary if the workspace had nothing, otherwise it enters `also` in soft read-only, and each existing secondary keeps its tier. This is precisely what `{ vault: X }` does not do.

**What never proposes anything**, and each for its own reason:

- a vault from `openVaults`, reachable from everywhere by construction: the call goes through, there is nothing to propose;
- a vault you have **refused**: it is not proposed again, and `retract` is the way back. Writing a binding that names this vault also lifts the refusal — it is a side effect of the write, not a shortcut to advise: passing `vault` **replaces** the primary and loses the secondaries not passed again;
- a binding whose primary does not exist on this machine: it needs to be **repaired**, not extended;
- a binding that the file holds in an **inconsistent** form — a vault twice in `also`, the primary listed as its own secondary, a secondary in both tiers, a tier that names a vault without a role, a malformed field, or **no usable primary** next to secondaries or a lock: same reason. The refusal names each fault and **spells out the whole binding to pass again**, lock included, with the tiers the router would keep. The lenient reading continues to route the session (a vault in both tiers is read as locked, the safe direction); it no longer decides what can be proposed. And the yes to a proposal minted before a hand made the file inconsistent is refused likewise, without writing anything: the identifier, derived from the repaired reading, does not see a duplicate — the check does see it. Only an **absent or empty** entry counts as "no binding" and proposes a primary. A secondary that **this** session cannot reach (removed from the file, or supplied by another session's environment) is **named and kept**, never removed by a repair nor a reason to refuse a proposal: a repair keeps what was there, and only a primary that no one can bind blocks. And because it keeps everything, the spelled-out repair may read, once normalized, as the binding the inconsistent entry meant: the router **rewrites the file anyway** — an entry it had to repair in order to read it is never "unchanged" — otherwise the duplicate stayed on disk behind an announced success, and the next access returned the same diagnosis. The success that keeps a secondary that this session cannot resolve says so (`notLoadedHere` in the response: declared, tier kept, "Unknown vault" from here) instead of promising it is "addressable by its name"; a vault that the configuration **disables** (`disabledVaults`) is refused as disabled — neither "not listed" nor "to be registered", and nothing that a restart would lift — on access, at confirmation and in the diagnosis; and the diagnosis distinguishes a kept secondary that the file disables, one that the file has removed but whose descriptor this session still holds until the next startup (access then depends on the lock and the routing), and one that no one has. This "never unchanged" rule only looks at **the entry written**: an inconsistent binding of another workspace in the same config does not force the file (which holds all the API keys) to be rewritten on each unrelated call; and a write **keeps the fields this version does not know**. `set_secondary_vault_mode` follows the same rule as the lock, the unlock and the confirmation: it refuses, with the repair spelled out, to rewrite an entry that the router had to repair in order to read it — changing a secondary's tier no longer silently normalizes the rest. The success that keeps a secondary unresolved from here says **which** kind of absence: disabled (and still held by this session, or not), listed by the file but not in this session's catalog, neither listed nor supplied; the persisted lock says the same for the former primary that it moves to secondary. **All writers of the record follow the rule**, not only the MCP tools: the migration import at startup no longer overwrites an entry that the router had to repair in order to read it (non-final verdict: the hint is read again once the entry is repaired), and the `--link-workspace` and `--attach` commands refuse an inconsistent entry by spelling out the repair, refuse to promote a strict secondary to primary, judge names by the file reread under lock, and say what a move to another primary drops. `disabledVaults` disables **by name or by path** for each writer and each diagnosis, as for the loader. **What this list does, exactly** (decision of 2026-09-20 — the word "disabled" suggests more): it excludes the vault from **subsequent loads** and forbids any **new declaration** of this vault in a binding. It **does not revoke** the access of an already started session that holds this vault and whose routing already allows it to reach it: that one keeps responding until it restarts. Disabling a vault is therefore not an immediate cut of access, it is a rule about what gets loaded and what can be declared — to cut a running session, you must restart it. The question "does the file still disable it?" has **a single answer**, shared by access, inventory and lock, with **three outcomes** and not two: still disabled, re-enabled since startup (you must restart to load it), or **unverifiable** because the file could not be read — said as such, rather than the startup verdict rendered in the present tense. `--link-workspace` judges the primary by the file reread under lock, like `--attach`; `--attach` **keeps** a secondary that the entry already declares even if the file has since disabled it, exactly like the confirmation, and says when it **lifts the workspace lock** by swapping the primary and a secondary (no name disappears, but the isolation does); and both refusals say that the portable hint in the `.env` has already been written — "nothing was recorded" only holds for the configuration. `set_secondary_vault_mode` adopts the lock of the binding it adopts, but **only if this session loaded that primary** — setting a lock on a vault it does not resolve would refuse all calls until unlocking, which `lock_vault` itself refuses —, and it **reports** the primary and the lock before and after: a call about a secondary's tier can change the session's routing, which must not be silent. The spelled-out repair call carries **`ifBindingDigest`**, the hash of the entry **as the file holds it**: `confirm_workspace_binding` applies it only if the file still holds exactly that entry, and refuses without writing anything if another session changed — or deleted — it in the meantime. The hash covers the **value** of the entry, not the bytes of the file: it is computed on a canonical re-serialization (sorted keys), so that a simple reformatting of `config.json` does not expire it, while any change of content of the entry expires it; the same idea as the proposal identifier, for repair. This repair **keeps the tiers** of secondaries that remain secondaries, even when the entry had no primary, and **cannot promote** to primary a secondary that the entry holds as strict read-only: the text says what it keeps, and that call is refused;
- a vault that the file **already declares** while this session has not reloaded: nothing to accept, the other session bound it — run again, or restart;
- a vault that the configuration file does not list — never registered, or removed since this session started, local **or remote**: it cannot be recorded in a binding, so proposing it would amount to offering you a yes that will hit a wall. The only exception, intended: a remote that the **environment** supplies (`VAULT_*`), which the file never lists and which each startup supplies again;
- a shared deployment — `OBSIDIAN_ROUTER_READONLY` set to a true value, or `OBSIDIAN_ROUTER_ALLOWED_VAULTS`, or `OBSIDIAN_ROUTER_USER_ID` set — where no acceptance verb exists: proposing would be sending into a wall;
- `list_vaults`, which is an **inventory and not an offer**: a proposal is born from an access, otherwise twenty undeclared vaults would become twenty questions at once.

**And the refusal is read from the file, not from the session's memory.** Two routers here share a single configuration: a no recorded in one stops the other **before** it proposes, and a no taken back ceases to silence it. Protecting the write alone would be too late — the question would already have been asked again.

**Without `vaultReach`, none of this changes anything**: the switch is absent by default, so there is no reachability refusal, hence no proposal.

**A limit stated rather than hidden.** The Desktop chat starts in the application's folder and belongs to no project — but that folder and a legitimate project not yet bound are, for the router, the same thing: a directory with no entry in the registry. Rather than a heuristic that would be wrong in both directions, a proposal that would create a **first** binding **names the directory** it would bind and invites you to refuse if it is not a project.

## Repairing a binding — the guarantee moves from the sentence to the code

**The need.** Until now, "a repair loses nothing" was a property of the **sentence**, not of the program. When the router could not read a workspace's entry, it spelled out a `confirm_workspace_binding` call naming everything to keep: each secondary, each local tier, `locked: true`. Whoever copied that call lost nothing. Whoever wrote their own lost what they had forgotten. The decision of 2026-09-20 (`politique-desactive-et-reparation-des-liaisons`) asks that the guarantee become a rule of the code.

**What it does.** The transformer that decides what will be written now lives in a single place and knows **two modes**:

| Mode | What it does |
|---|---|
| **replacement** | the behavior of `confirm_workspace_binding`, unchanged: the call names the binding, and a secondary not renamed disappears |
| **repair** | keeps the entry's secondaries, their **local** tiers, the lock and the unknown fields — by rule, not by memory |

The decision explicitly **set aside** the option that would have required naming every removal in all writers: the general API does not break.

**The flaw that the move closes.** `locked` was deduced from the **repaired** reading of the entry, which is `null` for an entry without a usable primary — that is, precisely the entry a repair targets. Repairing such an entry therefore lost its lock, and only the spelled-out sentence put it back. The lock is now taken again from the entry **as written**, exactly like the tiers since an earlier round.

**What is kept is the LOCAL data, never the EFFECTIVE tier.** A secondary's effective tier is computed at read time, from the binding's lists **and** the configuration's global lists, strict winning everywhere. Freezing this result into the entry would create a local restriction that **would survive the removal of the global rule** that caused it. The preview **displays** the effective tier — otherwise "alsoLocked: none" is wrongly read as "writable" above a vault that a global rule holds strict — but it writes it nowhere, and it is not part of the seal.

**And keeping `locked: true` while changing primary MOVES the lock** to another vault: it is not a carried-over boolean, it is an isolation that changes target. The plan and the message say so.

### The former primary is DEMOTED, never lost

`also` never contains the primary. Reading "what the entry holds" from `also` alone therefore missed the name the entry holds most firmly: repairing `{ vault: "notes", also: ["work"] }` toward another primary kept `work` and made `notes` **disappear** — without anything naming it, since `notes` had never been a secondary to drop.

The former primary now joins `also`, **at the head**, without a tier of its own — exactly what `lock_vault --persist` has always done when it records a secondary as the new primary. Only `repair` mode acts this way; `confirm_workspace_binding` replaces as before.

**And what is announced is the LOCAL fact.** A primary is read-write, unless the user has restricted it for this workspace (`set_primary_vault_mode`, the same three tiers, which only the user can loosen); a secondary's access is decided with the binding's lists **and** the global lists. Without a local tier or a global rule, it is read-only until each write is confirmed — but a global `alsoWritable` makes it writable, and a global `alsoLocked` makes it strict, where no confirmation authorizes anything anymore. Deducing the soft tier from the absence of a local tier is precisely the confusion that `keep()` exists to prevent.

A former primary that the file can no longer bind is kept too — a name the entry holds is kept — and **flagged**: disabled and absent receive opposite remedies (registering again lifts nothing for a disabled one), and the text says what keeping it really preserves: a **future** binding by that name, not an inert archive.

### A promotion refusal names the remedy that works

Every refusal of "this strict secondary cannot become primary" ended with *change its tier first with `set_secondary_vault_mode`*. That tool writes a tier on the **binding**, and a local tier never beats the configuration's **global** `alsoLocked`: strict wins wherever it is. When the lock came from the global one, following the advice therefore led back to the same refusal, for the same reason, with the same advice.

The remedy now depends on the **origin** of the strict tier — local, global, or both — and a single function returns it for all refusals: change the local tier when it is local, remove the vault from the global `alsoLocked` when it is global, both when it is in both places.

### Question 4(b), settled: no

A secondary held in **strict** read-only is never promoted to primary. The measurement that settled it: allowing it would not lift the protection once, it would **erase** it.

```
START     vault=notes  also=["sci"]   alsoLocked=["sci"]
STEP 1    vault=sci    also=["notes"] alsoLocked=[]        ← sci promoted
STEP 2    vault=notes  also=["sci"]   alsoLocked=[]        ← we come back
```

Same names, same places, strict tier gone, and no act ever named it. The reason is mechanical: a tier qualifies a *secondary role*, so it leaves with the role and does not come back with it.

Promoting a **soft or writable** secondary remains allowed: `lock_vault --persist` on a secondary does exactly that, and it is an intended feature — "I isolate my session on my reference vault while I work on it". The two-act path to lift a strict one remains open: erase the binding, then recreate it. That one is visible.

## Repairing from the terminal — `setup-vault.mjs --repair-binding`

**The need.** A binding that the router cannot read was diagnosed everywhere and repairable in a single place: an MCP session whose **server** has this workspace as its working directory. An operator at the terminal received a call they could not make. The decision of 2026-09-20 opens this path (points 4a and 5).

```
setup-vault.mjs --repair-binding <workspace> [--primary <vault>] [--locked|--no-locked] --dry-run
setup-vault.mjs --repair-binding <workspace> ...  --approved-plan-sha256 <hash>
```

`--primary` is only necessary if the entry names no primary that the file can bind — the only thing a repair cannot decide alone, and that a person settles. Omitting `--locked`/`--no-locked` keeps the lock as it is.

**The `--dry-run` shows the plan**: the anomalies found, what would be written (primary, secondaries, local tiers, effective tier, lock, unknown fields kept), what the operation **will not do**, and the consequences that read backwards if they are not stated — the moving of the lock, and the fact that **removing a secondary can make writing allowed**: `alsoWriteTierFor` returns `null` before even consulting the global lists as soon as a name is no longer in `also`, and a `null` tier allows writing. A vault held in strict read-only, removed from `also` but still reachable otherwise, becomes **writable**.

**Applying requires the seal** that the `--dry-run` printed — stricter than the other sealed flows of this script, because a binding repair is applied by someone who has read what it keeps. Two preconditions, two different questions: the hash of the entry asks "has the entry moved?", the seal asks "is the approved plan still the one that will be applied?". Both, not one for the other.

**The seal is tied to the WORKSPACE and to the configuration FILE**, not to a vault. A binding repair acts on no vault; borrowing the vault identity would have let a plan previewed for one workspace confirm an application on another as soon as both choose the same primary. It covers **what the operation writes**: the primary, the secondaries and their local tiers, the lock, what is dropped, the **alias** entries that the write removes (with the hash of their content), the refusals it takes back, and the confirmation metadata — `confirmedVia` and the **date**, by value. A consequence to know: a seal does not survive past midnight, because the write would no longer stamp the same date.

**What it never does**: promote to primary a secondary held in strict read-only (refused from the `--dry-run`, before a seal exists — question 4(b), settled on 2026-09-21: no); register, open or contact a vault; touch the workspace's `.env`; and **create** a binding where there is none — that is the job of `--attach`, which also writes the `.env` hint, the plugin settings and the CLAUDE.md block that a workspace bound from here would never have.

**And it asserts nothing about an already started session.** The router **watches** its configuration and attempts a reload when the changes settle: a running session can therefore pick up the change without restarting. But a reload that fails keeps the previous state, and watching may be turned off (`--no-watch`) or abandoned after an error. Restart the session if you must be sure.

## Anti-accident guards, across all features

A series of smaller protections, described in their respective sheets but gathered here because they form a coherent policy:

- **Confirmed deletion** — `delete_file` requires an explicit `confirm: true`; the slash command forces a preview before confirmation ([sheet 3](03-ecriture-et-edition.en.md)).
- **Anti-SSRF guard** — the URL conversion tools refuse private and loopback hosts: they cannot be used to probe your internal network ([sheet 6](06-ingestion-web.en.md)).
- **Read sandbox** — `MD_ALLOWED_PATHS` restricts the directories that the file conversion tools can read ([sheet 5](05-conversion-de-documents.en.md)).
- **Bounded provisioning** — `provision_vault` refuses to create a vault outside the known roots, and the wizard tools are **local-only** (hidden on gated deployments) ([sheet 13](13-installation-et-administration.en.md)). The roots are judged on the **real path**: a junction placed under a root and pointing elsewhere no longer passes (before, a whole vault — API key included — was created where it pointed). During creation, the vault folder is **pinned** (same mechanism as the image tools) and checked again on its pinned path; and creation is refused if the target folder already contains a link or a junction, because the engine writes by path everywhere in the vault. The pinned folder must be **exactly** the one the check approved (a vault requested by its name alone is recomposed from the config, which may have changed in the meantime). Also refused are: a file carrying a second name (hard link — on Windows, counted on the open file, and a file that cannot be opened is refused), an unreadable subfolder other than the pinning probe itself, and a `.git` already present when `gitInit` is requested (a `.git` file can send git to a repository elsewhere). The preliminary check (the dry-run) reports the real target and the real roots it judged; creation must land exactly on that target, within those roots, without rereading them — a root or a junction moved between the two is refused. The seal of a `plan_vault` preview also covers this target and these real roots: a destination moved between the preview and the creation is a drift. Membership in a root is judged by exact comparison of the real paths, case included (an NTFS folder can distinguish `Root` and `root`). Still open, and stated: the known roots are designated by their path — whoever replaces a root folder itself with a link **before** the check resolves it moves the root; a link placed **inside** the vault during creation by a program that can write there; on Linux, a rename during creation; macOS has no pinning.
- **Secrets never logged** — a malformed `VAULT_*` variable is reported without ever logging its value (which may contain the API key); the secrets of generated configs are placeholders, never invented.
- **Gated writes** — the `FullAuto` mode of auto-enrichment embeds a sensitivity filter (never credentials/medical/financial auto-saved) and a per-session cap ([sheet 7](07-wiki-gestion-de-connaissances.en.md)).
