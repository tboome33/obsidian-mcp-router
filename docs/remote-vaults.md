# Remote vaults

🇫🇷 [Lire cette page en français](remote-vaults.fr.md)

The router treats local and remote Obsidian vaults the same way: it just calls HTTPS endpoints. The only difference is **who runs Obsidian**.

## Use cases

- **iPad / mobile vault** exposed over LAN or Tailscale. Obsidian on iOS supports community plugins as of v1.4+, so Local REST API works there too.
- **NAS-hosted vault** (e.g. a QNAP/Synology running Obsidian via Docker or directly).
- **Office ↔ Home machine** — keep a single client that can read either machine's vault.
- **Headless VPS** — Obsidian running in an Xvfb container behind a reverse proxy. Niche but workable.
- **A Linux server streaming Obsidian to the browser with Selkies, over WireGuard** — the setup this repository's author runs. A ready kit (a guide in English and French, a `docker-compose.yml`, an `add-vault.sh` that also writes the firewall rules, and a prompt that has Claude Code set the server up for you) lives in [`deploy/remote-vault/`](deploy/remote-vault/README.md).

## Step 1 — expose the Local REST API beyond localhost

By default, the Local REST API plugin only listens on `127.0.0.1`. To expose it to your LAN:

1. Open Obsidian on the host machine.
2. Settings → Community plugins → Local REST API → **enable "Bind to non-localhost"** (or set `bindIp` to `0.0.0.0` in `data.json`).
3. Open the firewall on the chosen port (e.g. 27125).
4. From another machine, verify with `curl -k https://<host>:27125/`.

> ⚠️ **Security**: any device on your LAN that hits `https://<host>:27125/` and presents the API key gets full read-write access to your vault. For a trusted home LAN this is fine. For anything else, see "Step 3 — production".

## Step 2 — add the vault to the router

### From a conversation — `register_remote_vault`

The quickest path, and the one that does not involve finding a JSON file:

```
register_remote_vault({ name: "qnap", baseUrl: "https://192.168.1.11:27125", apiKey: "…" })
```

It writes the entry into your own `config.json` — the same block described
below, with the same fields, validated before it lands: the name must not
collide with a vault you already have, the URL must be http(s), and the key is
never echoed back. The tool is **local-only**: it is absent from gated
deployments (`OBSIDIAN_ROUTER_READONLY`, `OBSIDIAN_ROUTER_ALLOWED_VAULTS` or
`OBSIDIAN_ROUTER_USER_ID` set), where the config is shared by every caller and
one session must not add a vault for all of them.

Since v0.106.0 the vault panel's **⚙ Administration** console does the same
from a form (name, IP, port, HTTP or HTTPS, API key, and for a remote vault its
web UI port), and refuses a remote vault while WireGuard is off. Its
counterpart, `unregister_vault({ name })`, takes a vault out again: a
`remoteVaults` entry is deleted with its key, a local vault found by its folder
is added to `disabledVaults` instead (its files untouched), and the call is
refused while a workspace binding still names the vault.

### By hand

Edit `~/.claude/obsidian-mcp-router/config.json` and add an entry to `remoteVaults`:

```json
{
  ...,
  "remoteVaults": [
    {
      "name": "qnap",
      "description": "Vault on the QNAP NAS",
      "baseUrl": "https://192.168.1.11:27125",
      "apiKey": "<copy from that vault's .obsidian/plugins/obsidian-local-rest-api/data.json>",
      "tlsInsecure": true,
      "timeoutMs": 10000
    }
  ]
}
```

Restart Claude Desktop. Run `list_vaults` to confirm the new vault is online.

### Optional — `insecurePort`, and when it buys you anything (v0.79.0)

Thirteen tools return a `clickToOpenUrl`: `http://127.0.0.1:<insecurePort>/mcp-router-bridge/open/<path>` (`/open/<path>` for a bridge older than 0.10.0 — for a remote vault the router reads the prefix from Local REST API's route list, since the bridge's `/ping` only answers loopback), a link that opens the note in Obsidian. For a local vault the router reads that port out of the vault's own `data.json`. A remote vault has no disk to read, so the field can be declared instead:

```json
{ "name": "qnap", "baseUrl": "https://127.0.0.1:27125", "apiKey": "…", "insecurePort": 27135 }
```

Copy the value from that vault's `data.json` (`insecurePort`, and only if `enableInsecureServer` is `true`). `gen-remote-config.mjs` will do it for you, but only when asked: `--with-click-to-open`. It is deliberately not the default, and the next two paragraphs are why.

**What declaring it means.** The emitted link is always `http://127.0.0.1:<insecurePort>/…`, never the vault's `baseUrl` host. The bridge's `/open` route accepts only loopback source IPs (see the vault decision `click-to-open-access-modes`), and that request comes from *your browser*, not from the router. So whether a click works depends on one thing: **is the person reading the chat sitting at the machine running that vault's Obsidian?** The router cannot see your topology, and `baseUrl` does not answer this — it describes how the *router* reaches the REST API, over a tunnel or a mesh, which is a different hop entirely.

**Declaring `insecurePort` is your assertion that the loopback your readers resolve is the host running that vault's Obsidian.** The shape where that holds is a single workstation running Obsidian, with the router or the remote session reaching it through a tunnel anchored on that same workstation. Omit it on a multi-machine or shared deployment and no link is ever emitted.

**If the assertion is wrong**, the click reaches the reader's own loopback and finds nothing — or finds an *unrelated local service*, and hands it the note's path and heading. `/open` never returns file content, so what the note **says** is never disclosed. But a path can name a person or a condition, and that is a real disclosure to whatever owns that port on that machine. Weigh it before turning the flag on for a vault whose filenames are themselves sensitive.

### Verify the assertion in one click

The router cannot check this for you — it observes its own hop to the REST API, never the browser that will do the clicking. But **you** can, from the machine that matters, using a route the bridge already serves:

```
GET /ping?v=<vault name>   → 200 {"pong":true} if the name matches
                           → 404, empty body, if it does not
```

It is loopback-guarded like `/open`, so one request settles two questions at once: **the bridge answers from this machine, and it is this vault's bridge.**

`gen-remote-config.mjs --with-click-to-open` prints one such link per exported vault. Open it **from the browser that will actually dereference your links** — not necessarily the machine you are looking at, if you read through a remote desktop or on a phone.

| What you see | What it means |
|---|---|
| **200 `{"pong":true}`** | ✅ this vault's bridge answers here. Your links will work |
| **404** | ❌ a bridge answers on that port — but a **different vault's**. Port collision: run `setup-vault.mjs --check-ports` |
| nothing, an error, an unfamiliar page | ❌ not a bridge at all |

The 404 case is why the check is worth running: this project measured nine port collisions on a 27-vault fleet (v0.77.0), and a neighbouring bridge will happily accept your links and then open the wrong vault's notes.

> The name in `?v=` is the vault's **folder name** (what Obsidian calls it), which is not always what the router's config calls it — on this fleet 4 of 23 differ. The generator emits the folder name; if you build the URL by hand, use that.

The port number itself is not a secret: it is not an authentication credential, writing it into a config opens or binds nothing, and it is only *useful* to a process already on the Obsidian host's loopback — which can find it by scanning a couple of hundred ports in milliseconds. The same file already carries that vault's bearer key, which is strictly more powerful. The risk above is about the *reader's* machine, not about the port.

One more consequence: `build_open_link` normally *verifies* a path against the local disk and corrects or refuses a wrong one. It cannot do that for a vault with no disk, so its result carries **`pathVerified: false`** and a `verification` sentence. The URL is well-formed; it is not proof the file exists.

### Optional — `localPath`, when the vault's files also sit on this machine

A common shape: Obsidian runs in a container (the linuxserver image, say), its Local REST API is published on a LAN or WireGuard address, and the container's volume is a directory on the very machine the router runs on. The vault is still **remote** to the router — every note goes over HTTP — but some things only need a disk, and the disk is right there. Declare it:

```json
{ "name": "notes", "baseUrl": "http://10.8.0.1:27180", "apiKey": "…", "localPath": "/srv/obsidian/notes" }
```

The value must be an absolute directory. Two ways to set it:

- **Verified, from a terminal (recommended)**, in the workspace you are binding:

  ```
  obsidian-mcp-router --attach notes --local-path /srv/obsidian/notes
  ```

  Before anything is written, the CLI compares the same file on both sides — `wiki-meta/catalog.md` (or its legacy name), else a note from the vault root — as served over REST and as found in the directory, both decoded as UTF-8 the way the router decodes REST responses. Same text: the directory is recorded in `remoteVaults[].localPath`, in the same locked config write as the binding. A different text, a file one side has and the other lacks, or a directory that does not exist: the command refuses **with nothing written**. Nothing to compare (an empty vault) or a REST side that cannot be read: nothing is recorded, and the command says why. A mismatch on a `localPath` already in the config is reported loudly on re-attach, never silently rewritten.
- **Declared, from a conversation**: `register_remote_vault({ …, localPath })` stores it **as declared**. The server does not read a vault's disk, so it cannot check the directory; its result says `status: "declared"` and names the `--attach --local-path` command that verifies it.

**What it enables.**

- The session hooks load that vault's `wiki-meta/hot.md` from the directory, as for a local vault — and the `CLAUDE.md` block that `--attach` writes stops claiming a hot cache is auto-loaded when it is not.
- `search_smart` and `get_wiki_context_pack` check their index freshness against the directory instead of declining with `no-local-disk`.
- `--install-plugins` and `--plugin-health` can reach the vault's `.obsidian/` folder. Without `localPath`, both refuse and say so.
- `--attach` can read plugins and conventions from the disk for its "Final state" report instead of printing `unknown`.

**What it does not enable.** Notes are still read and written **over REST only**. The server exposes the directory as `diskPath`, never as `path`, precisely so that none of its "read or write this vault through its disk" branches can fire for a remote vault: the HTTP-only rule for note content holds (`tests/no-vault-disk.test.mjs`, which also pins the list of `diskPath` readers in `src/`). Click-to-open does not read the container's `data.json` either — the port there is the one inside the container — so `insecurePort` above stays the only way to get links.

**One thing to know about the session hooks.** The hooks are not the server: with `localPath`, the session journal hooks (`session-auto-journal`, `session-reconcile`) treat the directory like a local vault's and **write** `wiki-meta/journal.md` and the session notes to it directly, not over REST. On a vault served by a container that runs as another user (linuxserver's PUID), files created from the host may not be writable by Obsidian, and a write from both sides at once is not arbitrated. `--attach --local-path` verifies that a note READS the same on both sides; it does not probe writability. If that setup is yours, watch the journal for permission errors, or leave `localPath` out and accept `unknown` for plugins and conventions in the final state.
### Optional — `obsidianName`, the vault's label inside Obsidian

When a view-link provider is configured (`OBSIDIAN_ROUTER_VIEW_AGENT_URL`), every `GET /view` the router sends carries two optional *vault hints* defined by the provider contract ([`view-agent/docs/CONTRACT.md`](../view-agent/docs/CONTRACT.md), section "Vault hints"):

| Parameter | Value |
|---|---|
| `rest` | The origin of `baseUrl`, rebuilt from its scheme, host and port only — so no `user:pass@`, path, query or fragment can come along, and the API key and `extraHeaders` are never read to build it. A `baseUrl` without a port sends its scheme's default port explicitly. Only `http` and `https` are sent. |
| `obsidian_name` | The label `obsidian://open?vault=` expects. Local vault: the folder name. Remote vault: the `obsidianName` field below, or nothing. |

They let a provider such as `view-agent-direct` serve a vault nobody declared to it: a container on its own host, or a desktop Obsidian on a WireGuard peer. A provider that does not know them ignores them.

A remote vault's label cannot be derived from its `baseUrl`, and it usually differs from the router's name for it. Declare it:

```json
{ "name": "router", "baseUrl": "http://10.8.0.10:27163", "apiKey": "…", "obsidianName": "My Notes et bridge" }
```

It must be the vault's folder name exactly as Obsidian shows it: a non-blank string of at most 255 characters (UTF-16 code units), with no control character, no `/` or `\`, no leading or trailing whitespace and no unpaired surrogate (the view-agent refuses a padded label, and would receive U+FFFD in place of a lone surrogate). `null` counts as absent. Any other invalid value is dropped with a warning on stderr and the vault still loads. It is a label, not a secret: it travels in the request URL. The same field is accepted in a `VAULT_*` variable.

## Read links for a remote vault — plugging in the view agent

A remote vault has no click-to-open link unless it declares `insecurePort` (see above): that link is `http://127.0.0.1:<port>/open/…` and only works for a reader sitting at the machine that runs the vault's Obsidian. The read link for everyone else comes from a **view agent** — the reference one, `view-agent-direct`, runs next to the Obsidian containers and answers `GET /view?vault=<name>&note=<path>` with a signed link that opens the vault's live GUI on the note.

The router instance needs to know where the agent is. Without `OBSIDIAN_ROUTER_VIEW_AGENT_URL`, `get_view_link` is hidden from the tool list and no write carries a `viewLink`. Since 2026-10-11 that state is no longer silent:

- `build_open_link` on a remote vault returns `linkHint`, which says why the local link is null and, with no agent, where to configure one. With an agent, single mode fetches the view link itself (`viewLink`, `viewLinkKind: "agent"`), `wiki-meta/` pages included; batch mode does not (the agent navigates the vault's single GUI, so N links would all show the last note) and says to call `get_view_link` per note.
- Read and write results for a remote vault (`get_file`, `get_frontmatter`, `write_file`, `append_to_file`, `patch_file`, `set_frontmatter`, `merge_frontmatter`, `move_file`) carry `clickToOpenUrl: null` and a short `linkHint` when no link came back.
- `list_vaults` with `detail: "full"` reports `viewAgent` (configured or not, its origin, the token's **source** — never its value —, the agent's `/health`, probed without the token) and, per vault, `readLink` (`available`, `clickToOpen`, `viewLink`, `agentListsVault`, `hint`). The `meta-status` diagnostic flags remote vaults present with no agent configured.

### Configuration — three variables, all of the MCP host

| Variable | Value |
|---|---|
| `OBSIDIAN_ROUTER_VIEW_AGENT_URL` | The agent's address as this machine reaches it, e.g. `http://10.8.0.1:27200` over WireGuard. |
| `OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE` | **Preferred.** Absolute path of a file holding the agent's token (`~/` is expanded). Re-read at every request, so a rotated token is picked up without a restart. Wins over the inline variable when both are set. |
| `OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN` | The same token inline. Avoid it in the Claude Code settings: every process Claude Code starts — every shell command included — inherits that environment. |

They belong to the environment the MCP server **starts with**: its server declaration's `env`, or — for the Claude Code plugin, whose `.mcp.json` passes no variable and lets the server inherit Claude Code's environment — the `env` block of the Claude Code user settings (`~/.claude/settings.json`). **Never a workspace `.env`**: it refuses all three, like every endpoint and credential (a cloned repository must not be able to point the router at another agent or feed it another token).

### Example — Claude Code on a PC reaching the server over WireGuard

1. From the PC, check the agent answers (no token needed): `curl http://10.8.0.1:27200/health` → `{"ok": true, "vaults": [...]}`. `/view` without the token answers `401` — expected.
2. Copy the token from the agent's host (`/opt/view-agent-direct/view-agent.token` on the reference deployment) into a file only you can read on the PC, for instance `~/.claude/obsidian-mcp-router/view-agent.token`, beside the router's `config.json`.
3. Add to `~/.claude/settings.json` (on Windows, `%USERPROFILE%\.claude\settings.json`; use forward slashes or doubled backslashes in JSON):

   ```json
   {
     "env": {
       "OBSIDIAN_ROUTER_VIEW_AGENT_URL": "http://10.8.0.1:27200",
       "OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE": "~/.claude/obsidian-mcp-router/view-agent.token"
     }
   }
   ```

4. Start a new session (or reload the plugin): the tool list is computed when the server starts, so `get_view_link` only appears in a session whose router started with the variable. `list_vaults({ "detail": "full" })` then shows `viewAgent.health: "ok"` and `readLink.available: true` on the remote vaults.

## `find_twin_pages` on a remote vault (v0.82.0)

`find_twin_pages` compares every page against every other by cosine, using the vectors Smart Connections keeps in `<vault>/.smart-env/multi/`. That is a **dot-directory the Local REST API does not serve** — and not by oversight: measured on a real vault, Obsidian's own `vault.getFiles()` returns zero entries under `.smart-env`, so nothing in the core API can see it.

The bridge can, because it is a plugin and has `vault.adapter`. It serves those records at:

```
GET /smart-env/sources     (Bearer-authenticated, like reading a note)
```

so the tool now works on a networked vault. **This needs obsidian-mcp-router-bridge 0.9.0+ on the machine running that vault**; against an older one the tool answers `available: false, reason: "bridge-route-absent"` and tells you to upgrade.

What the route sends is the store's whole-note record lines and nothing else — the bridge does not parse a record or look at a vector, so the router remains the single definition of what the store means. Both paths then run the *same* comparison. Measured on this project's own vault, disk and remote return identical pairs, an identical derived threshold (0.9325587591708842) and identical exclusion counts.

The cost is real and worth knowing before you point it at a vault across a slow link:

| | this vault |
|---|---|
| store on disk | 166 MB |
| sent (whole-note records only) | 22.3 MB |
| **on the wire, gzipped** | **4.3 MB** |
| wall clock, loopback | 3.5 s (vs 0.6 s on disk) |

Compression is negotiated automatically and the router's HTTP client inflates it transparently — there is nothing to configure. If the store is larger than the bridge will send in one response, the tool answers `store-truncated` rather than comparing a prefix of your vault and calling the result "no twins".

## Step 3 — production

If the vault is reachable from outside your LAN (over the public Internet, or even over an untrusted Wi-Fi), do not rely on the plugin's self-signed cert + Bearer token alone. Put it behind a reverse proxy with:

- **Real TLS** (Caddy or Nginx with Let's Encrypt).
- **mTLS** or an additional layer (oauth2-proxy, Cloudflare Access, Tailscale Funnel).

Then in the router config, set `tlsInsecure: false` and `baseUrl` to the public URL. The Bearer token from the plugin acts as a second factor behind the proxy.

## Step 4 — WireGuard or Tailscale (recommended for personal use)

Both are the same idea — an authenticated mesh, so the plugin's self-signed cert is fine and there is no reverse-proxy boilerplate to run. They are **both** first-class transports here; **neither is required to use the other**. Pick WireGuard when you already run your own mesh (this project's own `10.8.0.0/24` is one), or Tailscale when you would rather not manage keys yourself.

**WireGuard.** Every machine on the mesh reaches every other by its WireGuard IP — no port-forwarding, no public DNS. In the router config, use that IP as `baseUrl`'s host (`https://10.8.0.5:27125`) and keep `tlsInsecure: true` (the mesh itself is the authentication boundary; the plugin's self-signed cert only needs to stop a passive eavesdropper, which WireGuard already does one layer down). `hostPassesTransportGuard` (`src/helpers/remote-config.mjs`) already recognizes `10.8.0.0/24` and loopback as passing `OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK` without extra configuration — a host outside that mesh (and not loopback) is flagged, not silently accepted.

**Tailscale.**

1. Install Tailscale on every machine that runs an Obsidian vault and on your client(s).
2. In the plugin, bind to `0.0.0.0` (or to the Tailscale IP specifically).
3. Reach the vault at `https://<machine>.tailnet.local:27125` — Tailscale handles auth + encryption transparently.
4. In the router config, use that hostname and keep `tlsInsecure: true` (the plugin's self-signed cert is fine inside Tailscale because the network itself is authenticated).

Either way this avoids the reverse-proxy boilerplate and works across mobile, desktop, and NAS. A domain name in front of a real, publicly-trusted TLS certificate (Step 3, above) is the third option, equally valid — it is what you want when the reader is a device you cannot enroll in your own mesh (a family member's own account, a machine you do not administer).

## Concurrent writers — `ifMatch` on a shared vault

Opening a vault to more than one machine makes the common case a vault reachable from **more than one workspace**, not just more than one person sitting at a keyboard — a knowledge base two projects both write to is exactly the shape this document's own use cases (NAS, office ↔ home, multi-device) encourage. `write_file`'s `ifMatch` (a `contentSha256` from `get_file`, checked as an atomic compare-and-swap) is how two writers on the same note avoid silently overwriting each other — without it, the second write simply wins and the first is gone with no error and no trace beyond `wiki-meta/journal.md`.

**The concrete scenario.** Two family members both have this vault registered — one session on a desktop, the other on another machine, both reaching the same `remoteVaults` entry over WireGuard. Neither knows the other is mid-edit. If both sessions call `write_file` on the same page within the same few seconds, whichever request the vault's REST API processes second overwrites the first outright, unless that second call passed `ifMatch` from a `get_file` taken before its own edit — in which case it gets a 409 conflict instead of a silent loss, and can re-read and retry.

**What holds today — and it is no longer advice.** On a vault this router's own binding registry sees attached to **more than one workspace**, a write with no precondition is **refused**, not merely discouraged. The requirement is computed, never declared: there is no switch to set and nothing to keep up to date, because the registry already knows which workspaces name which vault. A vault only one workspace declares is unaffected — it writes exactly as it did before, `ifMatch` optional — with one honest exception: if the router cannot read its own config at that moment, it answers "unknown" and refuses like a shared vault rather than guessing "nobody".

Five details worth knowing before you meet the refusal:

- **What satisfies it.** `ifMatch` (the `contentSha256` a `get_file` returned — `get_frontmatter` returns none) on `write_file`, `append_to_file`, `patch_file`, `set_frontmatter`, `merge_frontmatter`, `move_file` and `delete_file`; `ifNew: true` on `write_file` when you are creating a note that must not exist yet — a compare-and-swap against absence, checked by the router with a read just before the PUT, and the reason creating pages on a shared vault stays possible. A `write_bundle` needs one **per step** (`ifMatch`, or `ifNew: true` on a write step — both checked before its first write, so a stale bundle refuses whole), or the `approvedPlanSha256` a `preview: true` call returned, which pins every target. `delete_file` likewise accepts its preview seal in place of `ifMatch`. `execute_template` with `createFile: true` is create-only at the bridge (an existing `targetPath` is refused with a 409 before rendering), so it passes as it is. `download_page_assets` passes with `createOnly: true`: every asset is then written create-only, an existing name falls through to the content-hash name, and an asset already there is reported rather than overwritten. A `write_bundle` **recovery run** passes with `expect: { "<path>": "<currentSha256>" | null }` for every path it will restore, copied from the `recover: true` listing.
- **Several edits in a row need one read.** `write_file` returns the note's new `contentSha256`, to pass as the next `ifMatch`; so do the four surgical writes when they carried one. `patch_file`, `append_to_file`, `set_frontmatter` and `merge_frontmatter` return it only when the note is provably the text you named plus your own change; otherwise they return `contentSha256Unavailable` with the reason, so a hash never covers another writer's edit. The rest of the result says what was written; a fresh `get_file` is what comes next.
- **A file that does not exist yet.** `append_to_file` and `patch_file` cannot be guarded by `ifMatch` on an absent file (there is nothing to have read); create it first with `write_file` + `ifNew: true`, then append or patch.
- **`openVaults` counts as shared by hypothesis.** Such a vault is reachable from every workspace without being declared by any, so the count cannot see it and its readership is not knowable. It always requires a precondition — whether the name sits in the config file or in the registry this session loaded.
- **Where to look before you write.** `list_vaults` reports `writesRequireIfMatch` and `sharingReason` per vault (`multi-workspace`, `open-vault`, or `registry-unreadable`), so a session can know in advance rather than by being refused.

Tools that regenerate a derived artifact from the vault's own content (`build_wiki_graph`, `build_search_index`, `refresh_okf_projections`) are exempt: there is no "content I read" to pin, and two sessions racing produce the same file from the same source. `record_source` is exempt because it already does its own compare-and-swap on the shared ledger. `provision_vault` and `register_remote_vault` address no note in an existing vault.

**The honest limit, stated with the mechanism rather than left implicit.** These checks protect writes that go through the router **from each other**. An edit already saved in Obsidian's own editor on the host machine IS caught — its hash differs from what you read; a save that lands after the check is not, and an Obsidian Sync / LiveSync replica never passes through the REST API this router calls at all. And only `write_file` + `ifMatch` (directly, or as a `write_bundle` write step) against a bridge that serves `/vault-cas/` is a true atomic compare-and-swap; every other check — the GET-compare fallback on an older bridge, the checks behind `ifNew`, `approvedPlanSha256`, `expect`, and the per-file guards of the other tools — runs just before the write, which narrows the window to one round trip rather than closing it. Two narrower limits, for the same reason: `move_file`'s precondition guards the **source**, so with `overwrite: true` the destination can still be replaced (the default, `overwrite: false`, refuses an existing destination outright); and the router's own maintenance writes — the audit line, the first-contact repair, the projections refresh — carry no precondition, being regenerations rather than edits.

## Reachability — a registered vault is not automatically an addressable one

Registering a remote vault makes it *available*; whether a given session may
address it is a separate question, and one you can now answer per workspace.
With `"vaultReach": "declared"` in `config.json`, a vault answers a session only
if that workspace's binding names it (as `vault` or in `also`), or if it is in
**`openVaults`** — the exception list for a vault that should stay reachable
from everywhere, the Desktop chat included, which has no workspace at all. The
switch is off by default: an installation that does not set it behaves exactly
as before.

This matters more for remote vaults than for local ones. A remote vault is
often the shared one — the NAS, the family knowledge base, the vault two
machines both reach — and "every session can address every registered vault" is
precisely the default that lets a project write into it by accident. Note the
interaction with the section above: a vault in `openVaults` is treated as
**shared by hypothesis**, so its writes always need a precondition.

**`openVaults` is reach, never a default (v0.126.0).** An unbound session — the
Desktop chat, a home directory, any folder nobody bound — reaches the
`openVaults` **only when a call names one**. It has no default vault:
`list_vaults` reports `defaultVault: null` (`defaultVaultSource.origin:
"unset"`), and a call that omits `vault` is refused with the list of vaults it
may name and a pointer to `confirm_workspace_binding`. Before v0.126.0 the
router fell back to `config.json`'s `defaultVault`, then to the first vault that
answered — so a remote vault could become an unbound session's default without
anyone choosing it. A router that belongs to no workspace and should have a
default (MCPHub, a container) names it in its host environment with
`OBSIDIAN_ROUTER_DEFAULT_VAULT`; `scripts/gen-remote-config.mjs --default-vault`
now checks the name and reminds you to do exactly that instead of writing a
`defaultVault` key nobody reads.

A workspace's *secondary* vaults (`also`) are read-only by default, on three
tiers — `locked` (refused outright), `soft` (a write must carry
`confirmSecondaryWrite: true`, which Claude may set only after you said yes) and
`writable`. Record one with `set_secondary_vault_mode({ vault, mode })`, or run
the `/bind-workspace` wizard, which asks per secondary. The tier is recorded per
workspace, so the same remote vault can be strict in one project and read-write
in another.

## Latency considerations

`list_vaults` reports `latencyMs` per vault. Use this to spot misbehaving links. Typical numbers:

| Path | Expected latency |
|---|---|
| localhost | 1–5 ms |
| LAN (Wi-Fi 5) | 10–30 ms |
| Tailscale LAN | 15–50 ms |
| Tailscale WAN (relay) | 80–200 ms |
| Direct Internet (VPS) | 30–100 ms |

If a remote vault consistently exceeds 500 ms, increase its `timeoutMs` to 10–15 s, or check whether Obsidian is doing something expensive on every request (e.g., re-indexing).
