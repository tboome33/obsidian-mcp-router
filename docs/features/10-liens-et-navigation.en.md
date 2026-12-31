# 10 · Links and navigation

🇫🇷 [Lire cette page en français](10-liens-et-navigation.md)

When Claude cites a note, that link must **open the note in Obsidian with one click** — not display a dead path to copy and paste. This family of features covers all cases: local vault with a browser, local vault without a browser, remote vault in a container.

## Click-to-open — one click in the chat opens Obsidian

**The need.** A file path written as text in a chat answer is not clickable — or worse, becomes a broken link. The result: friction at every note citation.

**What it does.** The **bridge** plugin (≥ 0.2.0) exposes a route `GET /mcp-router-bridge/open/<path>` (since 0.10.0; `GET /open/<path>` before — Local REST API 5.4.0 reserves `/open/`) on the local HTTP server of Local REST API, and announces the chosen prefix in `GET /ping` (`openPrefix`), which the router reads. A markdown link `[label](http://127.0.0.1:<port>/mcp-router-bridge/open/<encoded-path>)` pasted into the chat becomes clickable: the click goes through the browser, reaches the bridge, which makes Obsidian navigate to the file — and the browser tab closes by itself. A `?h=<Title>` parameter scrolls to a specific section. The route is **loopback-only and navigation-only**: it reads, writes and executes nothing.

**How to use it.** Normally you have nothing to do: **all the tools that touch a file** (`write_file`, `get_file`, `patch_file`, `search`…) already return the ready URL (`clickToOpenUrl`), and Claude pastes it into its answers.

## `build_open_link` — make a link without touching the file

**The need.** Cite a note that no tool has read or written in the session (a cross-reference, a wikilink target) — without composing the URL by hand, a source of encoding errors and wrong ports.

**What it does.** Builds the click-to-open URL (and the ready-to-paste markdown link) for one file — or **a batch** of files in a single call — without reading or writing. Handles the encoding, reads the right port per vault, accepts a section anchor.

**How to use it.**

```jsonc
{ "paths": ["wiki/references/router-agents.md", "wiki/Decisions/okf.md"] }
{ "path": "wiki/projects/roadmap.md", "anchor": "Phase 2" }
```

**Good to know.** Returns a null URL when the vault is remote or the bridge's HTTP server is not enabled — in that case, see `open_in_obsidian` or the smart links below.

## `open_in_obsidian` — open without a browser

**The need.** Some clients (Claude Desktop in particular) route clicked links through a browser, which adds a parasitic step. And sometimes you just want to say *"open this note for me"* — with no link at all.

**What it does.** Calls the bridge's click-to-open route **on the server side**: Obsidian navigates to the note and its window comes to the foreground, with no browser at all. An optional `anchor` scrolls to a heading. It is the browserless counterpart of click-to-open. Navigation only — nothing is modified.

**How to use it.**

> "open this note in Obsidian", "show me the Installation section of X in Obsidian"

**Good to know.** On a **remote** vault (container), it cannot raise a local window: it then returns a link (`opened: false, delivered: "link"`) — see the next two mechanisms.

## View links — the link to a remote vault's interface

**The need.** A vault running in a container on a server has an Obsidian interface **in the browser** (streamed GUI). When Claude writes a note in it, you want a link that opens this interface, already positioned on the note.

**What it does.** By configuring `OBSIDIAN_ROUTER_VIEW_AGENT_URL` (plus an optional shared secret), the router queries a *view-link provider* and attaches to every note write a ready-to-click `viewLink` to the vault's live interface, navigated to the note. The `get_view_link` tool then appears (it is hidden as long as nothing is configured — no dead surface).

**Good to know.** The router depends only on a small HTTP contract (`GET /view?vault=…&note=…` → `{"url": …}`), not on a particular infrastructure. Reference implementation: [`view-agent/`](../../view-agent/), in this repository (Python stdlib, ephemeral cloudflared tunnels).

## Smart links — signed, stable links, with no network call

**The need.** View links have two limits: generating the link calls an agent (a write can be slowed down by a broken agent), and the link expires with the tunnel — a link in the chat history from three weeks ago is dead.

**What it does.** By configuring `OBSIDIAN_ROUTER_SMART_LINK_URL` + `OBSIDIAN_ROUTER_SMART_LINK_SECRET`, every write emits an HMAC-signed link to a resolver (`<resolver>/o/<token>`): **pure computation, zero network calls** at the time of writing, and the link remains valid for 30 days in the history. The link resolves **on the device that clicks**: local Obsidian mirror detected → `obsidian://` deep link; otherwise → streamed interface.

**Good to know.** When both mechanisms are configured, the priority is: smart link → view-agent → nothing. Configuring smart links signals a **remote** deployment — do not enable them on a purely local router, otherwise `open_in_obsidian` will return a link instead of navigating your Obsidian.

## `/meta-audit-bridge-readiness` — check that it all works

**The need.** Click-to-open depends on several conditions per vault (bridge version, Local REST API version, HTTP server enabled); when a link does not open, you need to know **which** link in the chain is missing.

**What it does.** Audits each vault: bridge ≥ 0.2.0, Local REST API ≥ 4.0.0, unencrypted HTTP server enabled, and a **live probe** that confirms that the click-to-open route (`/mcp-router-bridge/open/*`, otherwise `/open/*`) is really registered in memory.

**How to use it.**

> "audit bridge readiness", "is click-to-open ready?" — or `/obsidian-router:meta-audit-bridge-readiness`

**Good to know.** The HTTP link (`insecurePort` port) is preferred to HTTPS because some antivirus programs (Bitdefender, ESET, Kaspersky) silently kill loopback HTTPS connections with a self-signed certificate — symptom: the click does nothing, with no message at all. Since the click-to-open route is navigation-only and loopback-only, HTTP is risk-free there.
