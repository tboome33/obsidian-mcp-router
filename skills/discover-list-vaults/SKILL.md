---
name: discover-list-vaults
description: |
  List all configured Obsidian vaults — active vaults with online status, latency, and metadata, AND disabled vaults (skipped by the disabledVaults config). Returns three fields: defaultVault, vaults[] (active), disabled[] (skipped).

  EN triggers: "list my vaults", "show me my Obsidian vaults", "what vaults do I have", "are my vaults online", "which vaults are active", "which vaults are disabled", "show me all vaults including disabled".
  FR triggers : "liste mes vaults", "montre mes vaults Obsidian", "quels vaults j'ai", "mes vaults sont-ils en ligne", "quels vaults sont actifs", "quels vaults sont désactivés", "montre tous mes vaults y compris les désactivés".

  Example / Exemple:
    EN: "list my Obsidian vaults"
    FR: "liste mes vaults Obsidian"
---

# discover-list-vaults

Call the obsidian-router `list_vaults` MCP tool with no arguments. That returns the **summary** view (`detail: "summary"`), which carries everything this skill renders; the diagnostic fields it leaves out are named in its `omitted` field. Pass `{ "detail": "full" }` only when the user asks about something there (read links, recent activity, the conversion toolbox, the router build). `{ "detail": "guide" }` returns no vault: it is a fixed text that explains every field and value — read it when one of them is not explained here.

The tool pings every ACTIVE vault in parallel and returns:
- `defaultVault` — vault used when calls omit a `vault` argument (binding, host override, or the cwd being a vault). **`null` in an unbound workspace** (router v0.126.0+): there is no default, every call must name its vault — say so, never pick one. `openVaults` lists what may be named; `obsoleteConfigKeys` flags a `defaultVault` key left in config.json (ignored)
- `configPath` — where the registry is loaded from
- `vaults[]` — active vaults, each with `name`, `type` (local|remote), `baseUrl`, `online`, `latencyMs`, `missingApiKey`, `error?`, `isDefault`
- `disabled[]` — vaults this session cannot use right now. NOT pinged. Each entry: `name`, `type`, `reason`, `awaitingDeclaration` (in the summary view, an entry with `awaitingDeclaration: true` has no `reason`: that sentence is the same for all of them and is given once, as `omitted.awaitingDeclarationReason`) — and that last field is the one that matters, because the array holds two different absences:
  - `awaitingDeclaration: false` — the operator said no: skipped by the `disabledVaults` config, or a malformed entry. Nothing the user does in a session changes it.
  - `awaitingDeclaration: true` — the vault is real, enabled and healthy; this router install has `vaultReach: "declared"` active and this workspace has simply never declared it. This is the case with a fix the user can act on in-session: `confirm_workspace_binding` binds this workspace to it (and opens it if its Obsidian is not running), which is what makes it answer. Never describe such a vault as unavailable — it is one call away, and `config.json` is not the way. `/bind-workspace` offers exactly these as candidates.

## Adapt the response to what the user asked

- **"which vaults are active"** → render only the `vaults[]` table, ignore `disabled[]`
- **"which vaults are disabled"** → render only the `disabled[]` list, mention the count of active in one line
- **"list all my vaults"** / **"which vaults do I have"** (default) → render BOTH: the active table at the top, then a "Disabled (N)" subsection below with the disabled list

## Active table format

- One status line: `<n> active vault(s) · <m> online · default: <name>`
- A markdown table with columns: name | type | status (✅/⚠️/❌) | latency | path or baseUrl
- Highlight any vault that is offline, has `missingApiKey: true`, or returns an error

For unhealthy active vaults, suggest the matching `meta-status` skill or a concrete fix.

Don't pass any arguments for a plain listing — the summary view is the right one. `detail` is `list_vaults`'s only argument.
