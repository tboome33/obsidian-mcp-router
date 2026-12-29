# Remote Obsidian, remote Claude: the setup behind `view-agent-direct`

🇫🇷 [Lire cette page en français](remote-obsidian-setup.fr.md)

Clicking a note link in a Claude chat and landing in Obsidian **on that note** is ordinary when Claude,
Obsidian and your browser share one machine. This guide is for the less usual setup that
`view-agent-direct` was written for:

- **Obsidian runs on a server**, one container per vault, and you use it **in a browser** (web-streamed
  desktop, e.g. the Selkies-based `linuxserver/obsidian` image);
- **Claude runs on another machine** (a VM, a workstation) that you reach over **SSH** or a remote
  session, and it writes to the vaults through [obsidian-mcp-router](https://github.com/tboome33/obsidian-mcp-router);
- a **private network** (WireGuard or any VPN) links your PC, Claude's machine and the server.

All addresses and names below are examples (`192.0.2.0/24` is reserved for documentation).

## 1. The picture

```
 reader's PC 192.0.2.20                     Claude's machine 192.0.2.30
 ┌───────────────────────────┐   SSH /      ┌──────────────────────────────┐
 │ chat UI (terminal/app)    │ ───────────▶ │ Claude Code + obsidian-mcp-   │
 │ browser                   │   remote     │ router (MCP)                  │
 └───────────┬───────────────┘   session    └──────────────┬───────────────┘
             │ private network (WireGuard)                  │ REST (write notes)
             │                                              │ GET /view  (mint a link)
             ▼                                              ▼
 vault server 192.0.2.1 ─────────────────────────────────────────────────────
   view-agent-direct :27200            container obsidian-alice
     /view  ← router                     Selkies GUI  :3001 (HTTPS)  → published 192.0.2.1:3001
     /go    ← reader's browser           Local REST API + bridge :27123 → published 192.0.2.1:27180
```

What happens on a click:

1. Claude writes a note; the router calls `GET /view?vault=alice&note=…` on the agent and puts the returned
   **signed** `/go` link in its answer (`viewLink`).
2. You click it **on your PC**: your browser, not Claude's machine, follows `http://192.0.2.1:27200/go?…`.
3. The agent checks the signature, asks the bridge's `/ping` for its click-to-open prefix, runs
   `docker exec obsidian-alice curl http://127.0.0.1:27123/mcp-router-bridge/open/<note>` (`/open/<note>`
   for a bridge older than 0.10.0 — the route only answers **its own loopback**), then answers `302` to the vault's GUI.
4. Your browser shows the streamed Obsidian, already on the note.

## 2. Why the usual answers do not work here

| Usual answer | Why it fails in this setup |
|---|---|
| An `obsidian://open?…` link | It opens the Obsidian **installed on the machine where you click**. Here Obsidian is not on your PC: it is on the server. |
| Calling the bridge's `/open` route from outside | The route is **loopback-only by design**. Even from the server itself, a Docker-published port shows the Docker bridge address, not loopback: `403 loopback only`. Do not relax that guard. |
| A tunnel (Cloudflare quick tunnel, the other provider of this repo) | Works, but adds a public hostname and a moving part for nothing when a private network already reaches the GUI. |

`view-agent-direct` is the small piece that turns "the router knows the vault" into "the reader's browser
lands on the note", without relaxing anything.

## 3. One Obsidian per vault, in a container

A minimal Compose service per vault (adapt to the image's README; pin a version rather than `latest`):

```yaml
services:
  obsidian-alice:
    container_name: obsidian-alice # fixed name: the agent and `docker exec` use it
    image: lscr.io/linuxserver/obsidian:<pinned-version>
    shm_size: "1gb"
    environment:
      - PUID=1000
      - PGID=1000
      - TZ=Etc/UTC
      - CUSTOM_USER=alice          # the GUI's own login: keep it
      - PASSWORD=<from a secret file, never in git>
    volumes:
      - ./config-alice:/config     # Obsidian settings, plugins
      - /srv/vaults/alice:/vaults/alice
    ports:
      - "192.0.2.1:3001:3001"      # GUI (HTTPS), on the PRIVATE address only
      - "192.0.2.1:27180:27123"    # Local REST API (HTTP), private address only
    restart: unless-stopped
```

Inside that Obsidian, open the vault and install:

- **Local REST API** — enable its non-encrypted HTTP server (default port `27123`) and keep its API key;
  the router uses it to read and write notes.
- **obsidian-mcp-router-bridge** — provides the `/open` route that navigates Obsidian (loopback-only).

Checks and traps, learnt the hard way:

- **Publish on the private address only** (`192.0.2.1:…`), never `0.0.0.0` on a public host. If you also
  filter with iptables' `DOCKER-USER` chain, remember it runs **after** Docker's DNAT: match the
  **container** port (`3001`, `27123`), not the published one.
- **Blurry text** with a low CRF: the browser sends a scaled-down resolution. Enable resizing and HiDPI in
  Selkies (`SELKIES_ENABLE_RESIZE=true`, no CSS scaling) and set the real DPI.
- **Black or frozen screen** on older Selkies generations: never JPEG together with "Turbo".
- **Full-colour 4:4:4** means software decoding in the browser: heavier on the reader's PC.
- **A `latest` tag never updates by itself**: check the running version before tuning, pull on purpose,
  and clear the site's data in the browser after a Selkies generation change (settings are remembered).
- **Sidecars sharing the container's network** (`network_mode: service:obsidian-alice`) lose their network
  when the main container is recreated, silently: recreate them too.
- Run `bash deploy/preflight-direct.sh 27180` on the server (the REST port as **published** on the host): it
  finds the container, its REST port inside the container and the values to put in the agent's config.

## 4. Install `view-agent-direct` on the vault server

Follow [README → Direct provider](../README.md#direct-provider-no-tunnel). In short:

- `bind` = the server's **private** address (`192.0.2.1`), `self_url` = how **your PC** reaches the agent
  (`http://192.0.2.1:27200`): the reader's browser follows `/go`, so binding to loopback breaks every click.
- Two secrets: `view-agent.token` (only the router may mint links) and `link.secret` (signs `/go` links).
- Either declare each vault in `vaults` (`open_mode: docker-exec`, `container`, `open_port`, `public_url`),
  or let **detection** classify the vaults the router hints at (`detect`, see the README): the one running
  container publishing the vault's REST port on this host → `docker-exec` + GUI redirect. A declared
  vault always wins over detection.
- The agent runs `docker exec`: its user is in the `docker` group, which is **root-equivalent**. Keep the
  agent on the private network and its port firewalled to your PCs and Claude's machine.

## 5. Point the router at the agent (Claude's machine)

In the environment of the MCP server (for Claude Code: the `env` block of `~/.claude/settings.json`):

```
OBSIDIAN_ROUTER_VIEW_AGENT_URL=http://192.0.2.1:27200
OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN=<content of view-agent.token>
```

Restart the Claude session: the router reads these at start. From then on, every note write in a remote vault
returns a `viewLink`, and `get_view_link` gives one on demand.

## 6. Working through SSH or a remote session

- The link is shown in **your** chat UI, and **your** browser follows it: your PC must reach the agent over the
  private network. Claude's machine only needs to reach `/view`.
- A link is signed, stable and credential-free: it can stay in the chat history. Anyone who can reach the agent
  and holds the link can navigate that vault's Obsidian (the GUI still asks for its own login).
- A token pasted in a chat is exposed: rotate it.
- What a detected link guarantees: at click time, the agent re-checks that the same container name with the
  same mounts (what Docker mounts where) answers on that port — before navigating and again right before the
  redirect — and refuses (`409`) otherwise. A detected vault (container or desktop) is only ever handed out
  through such a checked link, even without a note. A click waits at most ~18 s in the worst case (two Docker
  checks of 5 s each around the navigation), normally well under a second. It does not prove the vault's content, and a container replaced between that last check and
  the moment your browser loads the GUI cannot be caught: keep the GUI's own login.

## 7. The desktop case, side by side

A vault opened in the **desktop** Obsidian of your PC (not in a container) is the usual setup: the link
must open **your** Obsidian. `view-agent-direct` handles it with `open_mode: "obsidian-uri"` (or detection with
`detect.desktop_hosts` plus the router's `obsidian_name` hint): `/go` checks the signature and the path,
then answers `302 obsidian://open?vault=<name>&file=<note>`. Only useful from the PC running that Obsidian;
the heading anchor is not carried.

## 8. Troubleshooting

| Symptom | Likely cause |
|---|---|
| `400 unknown vault` from `/view` | Not declared, and detection could not classify it (no hint, host neither local nor desktop). The error says why. |
| `400 … indeterminate` from `/view` | The router names the server by a host NAME while a container publishes the port on an explicit address: the agent cannot tell which one the name means. Put an IP in the vault's `baseUrl` on the router side. |
| `409` on click | What Docker shows behind the link changed since it was made: another container on that port, other folders mounted (or the same ones swapped) under the same container name, or the vault is now declared in the config. The link refuses to open anything else; ask for a fresh link. The check covers what is mounted where, not the vault's content. |
| `502` page "could not be navigated (bridge HTTP 403)" | The bridge refused the call: it came from outside the container's loopback. Check `open_mode`, `container`, `open_port` (the REST port **inside** the container). |
| `502` page "bridge HTTP 404" | The bridge works but the note is not found in the vault Obsidian has open (moved, renamed, or another vault open). The page links to the GUI for a declared vault only. |
| `502` page "bridge HTTP 401" | The click-to-open route is not registered: bridge plugin missing or disabled, bridge < 0.2.0, Local REST API < 4.0.0, or Local REST API 5.4.0 with bridge < 0.10.0 (5.4.0 reserves `/open/`) — or Obsidian needs a reload. |
| `502` page with a connection error | Local REST API's HTTP server is off, or `open_port` is wrong. The note is not opened; the page links to the GUI for a declared vault only. |
| The click hangs | Your PC cannot reach the agent: private network down, `bind`/`self_url` on loopback, firewall. |
| `obsidian://` does nothing | Clicked from a machine without that desktop Obsidian, or the vault name in Obsidian differs from `obsidian_vault`. |
