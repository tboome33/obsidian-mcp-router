# Changelog

All notable changes to `obsidian-mcp-router` (the npm package + Claude Code plugin) are documented here. Format roughly follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning is [SemVer](https://semver.org/).

This file starts at v0.140.1. Earlier versions were developed in a repository that is no longer
public; their entries are not reproduced here.

## [Unreleased]

> Promote this section by hand at the next `npm run bump`: the script inserts the new version
> stub *after* the `[Unreleased]` body, so content left here is stranded rather than folded in —
> the way v0.36.1's entry was filed under Docling for a month.

### Fixed

- **The memory panel in a narrow window, as in Hermes Desktop.** The right stands under the vault's name on the whole width,
  and its menu no longer touches its button. The way to the conventions takes two lines. Three page numbers are shown
  instead of five, and the gear stays on the first line. Where the page is taller than the window, its bar is thin.
- **No scroll bar beside the conventions of a page when they all fit in it**, and two bubbles of help say what their button does today.
- **What the panel says while it waits for your answer is no longer hidden by the menu of the rights**: it is written in
  that menu, in Claude, ChatGPT and Hermes.
- **The panel opens in ChatGPT after an update of the router**, with no need to start ChatGPT again: it keeps the address
  of the former page, which the router refused.
- **Hermes' list of plugins no longer says that the panel only reads.**

## [0.142.0] — 2027-01-02 — the memory panel, the same in Claude, ChatGPT and Hermes

**In short.** A new panel, "Memory management", shows a project's vaults and changes their settings: the primary vault, the
secondary ones, the family vault, their write rights, conventions, descriptions and favourites, Claude's automations, and a library
that draws them all. In Claude, type `/vault-memory`; the previous panel (`/vaults`) is still there. For ChatGPT and
Hermes Desktop, follow `docs/memory-panel.md`: nothing is shown there before the person sets it up.

**What was tried, and what was not.** Checked by the automated tests, and seen in the real Claude Desktop (Windows) with invented vaults,
without trying every button. In the real ChatGPT and Hermes Desktop, an earlier state of the panel was tried on an
invented project (first tab and first changes); its latest pages were seen there only in a browser with invented data. Nothing was tried on macOS.

**Close every Claude session and start Claude again after the update**: a session that still runs the former router refuses a few
changes from the new panel, and says so.

### Fixed

- **Replacing a protected primary vault keeps a computer-wide read-only vault read-only.** Where a project's primary is
  the family vault left inactive, the vault pane's setup form let a linked vault listed in the config's `alsoLocked` take
  its place, and so become writable. It is refused, and nothing is written; so is the
  replacement where the config holds the project under several spellings of its folder. The form also says, before the
  press, that the vaults already linked stay linked and that a saved limit to the primary goes: it said "no secondary".
- **A message in a project on this computer no longer waits about 21 seconds while a vault's network drive is away**
  (Windows). To protect the family vault, the hooks compare the current folder with every registered vault, and asked
  Windows about each one, a vault on a switched-off server included. A folder really on this computer is now compared with a network folder by its written
  form alone. Links and junctions to the family folder are recognised as before, except a link placed on the share
  that leads back to this computer's own disk. A project that is itself on the network may still wait, and so may any project where
  Windows describes its drives in a language the router does not recognise. The kind of a drive is asked with
  `fsutil`, run like the other programs with an allowlisted environment (43 places start a program, 24 of them so).

### Added

- **The foot of a vault's tile no longer repeats its tab** ("Default", "secondary", "Family"). What "Default" meant is
  now said by the "Primary" tab itself, while the pointer rests on it.
- **The conventions and the hooks are shown the same way, one card each**, in Claude, ChatGPT and Hermes: the name, the
  state, one sentence, and a switch, faint where nothing can be changed (hooks: changed in Claude only), a lock on what is
  always on. Nothing is kept before "Save" (Claude) or the confirmation (ChatGPT, Hermes), and the card says beforehand who will be able to read what a hook writes. "Learn more" unfolds a longer help.
  As many cards a page as the panel has room for, with a bar to the other pages that is always in sight.
- **The hooks in everyday words, each with its page of help.** On the Hooks page of the memory panel each hook is named by
  what it does, and a button opens its section of the guide on GitHub, in Claude and wherever the application opens
  links. In Hermes the guide of the conventions also opens now when the panel is in English.
  Each section of the guide is headed by the name the panel gives the hook, in French and in English.
  When a page does not open, the panel now says so and gives its address to copy; it used to say nothing.
- **Choosing the family vault offers to turn it on in this workspace**, by one write; the other answer only chooses it. The
  panel reads again shortly after such a change, once the router has taken it in.
- **The Workspace pages fit without a scroll bar in a pane of the usual size**: Administration is made of short lines, their
  button beside them, and the heights Claude's pane counts are those measured in the application.
- **A vault's description can be proposed by the application's AI.** On the page where it is written, a button sends the
  AI the vault's name, the names of 60 pages at most and the beginning of its home page, and gets one sentence. A page
  whose name speaks of a password or a key is not named, nothing is sent from the home page's first passage that speaks
  of one on, and a home page longer than 500,000 characters is not sent. The sentence comes
  in the field in Claude and Hermes, in the discussion in ChatGPT. Nothing is saved without a press on "Save". For
  ChatGPT and Hermes it needs an authorization of its own, one vault at a time
  (`panel-project.mjs allow-excerpt`, `revoke-excerpt`). Tested on invented vaults; not seen yet in the real applications.
  `read_recent_files` accepts a `limit` up to 1000 for `note-dates` (100 before).
- **The documentation exists in French and in English.** Each page keeps its name and has its translation beside
  it (`.en.md` or `.fr.md`), with a link from one to the other. A new test fails when a page has no translation,
  when the two versions no longer have the same headings, tables, code blocks and numbers, or when a link between
  pages is dead. It does not compare the meaning of the sentences. Outdated statements found on the way are corrected
  (number of tools, content of the reference vault, commands to type).
- **A new memory pane in Claude Desktop**: `/vault-memory` opens « Gestion de la mémoire »
  beside the vault pane. Its first tab shows the project, its primary vault, the vault's state, its write rights and its
  last files written by this computer's router (`read_recent_files`; with a router that has not that tool, the few
  files `list_vaults` gives, said to be a short list; when the permissions refuse it, the rule to add too). It
  never opens on its own. What it shows is decided in `src/helpers/memory-view.mjs`, which knows no application, for
  ChatGPT and Hermes to show the same.
- **The same first tab as a page, for an application that shows MCP panels** (ChatGPT): the panel server
  (`--panel-project`) hands it over, with `open_memory_panel`, to an application that announces panels when it
  connects, or that announces nothing about them and is named like ChatGPT's client (the connection that
  fills its "Open" list is one of these; the Codex command line has the same name), and to no other. The
  page loads nothing from elsewhere. Seen in the ChatGPT desktop application on an invented project.
- **The same page in Hermes Desktop, as a plugin** (`scripts/hermes-panel.mjs` writes it): Hermes shows no MCP panel, and
  gives its assistant every tool of a server, so the panel has its own way in (`src/hermes-panel/`), limited to two
  readings. One copy shows one project, to the one agent it was put in. Seen in the real Hermes Desktop (1.0.8, Windows) on an
  invented project. In that version a second agent with its own copy got no answer: Hermes started
  that agent's plugins without one of its own libraries.
- **First changes from the new memory panel**, in Claude, ChatGPT and Hermes Desktop: the write rights of the primary vault,
  a secondary vault that takes its place, and wiki enrichment, for the one project shown. What gives the assistant more is
  asked first: in the tile (Claude), by the application in the conversation (ChatGPT, Codex view, once it has a first message), in a window of Hermes. Without a yes
  nothing changes; ChatGPT and Hermes wait for it 45 seconds. Every change is judged again at the moment of writing, and refused if the
  authorization is gone or the settings are no longer the ones shown. In ChatGPT and Hermes it must be allowed for each application
  (`scripts/panel-project.mjs allow-actions`, `revoke-actions`; `--panel-app chatgpt` on ChatGPT's server), and the
  assistant is offered no tool for it in Hermes, where every tool of a server reaches it. This is no barrier against an assistant that runs commands on the computer.
  Seen in the real ChatGPT and Hermes Desktop applications (Windows) on an invented project; in Claude, by its plugin tests only.
- **One look for the memory panel in the three applications**, that of the approved mockup: tabs, tile, rights as icons,
  the list of files in a window of its own with the foot always in sight, and a brain (🧠 button) that shows the
  primary vault, the linked ones, the automations and the family vault. Its colours and the brain come from one file
  (`src/helpers/memory-look.mjs`), its words and logic from another. Three tabs, the three memories, stay in place with the
  tile's head and foot while the last files scroll. Claude's desktop application cannot scroll a part of a pane: the list
  there has a grey bar of its own (pulled by its thumb, clicked above or below it, or by its arrows), which the wheel does not move.
  Seen in the real Claude Desktop (Windows) with invented vaults, the bar's pull in the tests only, and in the real
  ChatGPT (Codex view) and Hermes Desktop applications (Windows) on an invented project.
- **The Secondary and Family tabs, the workspace's settings and the administration, in the memory panel** of the three applications.
  Secondary: a tile for each linked vault, with its right, its last files, a pause, its opening when it is closed on this computer, and
  its conventions. Three buttons always in sight open its pages: "My vaults"; "Add or remove", two lists side by side (one under
  the other in a narrow panel) where one or several vaults are ticked, then moved at once by an arrow, after one question that names them; "Access and search", which keeps the
  project to its primary and says how far the assistant may search. (`confirm_workspace_binding` takes `ifAddedReadOnly`, so that
  vaults added together may have different rights, and `ifAddedTier` takes `writable`: a former primary kept beside the new one
  has the rights its question said, or nothing is changed. A former primary that is also the family vault is always kept beside
  the new one: let go, it would stay in use by its activation, without the rights the project gave it. Only another
  name of it, it is never kept: it would be linked, closed and out of sight.)
  Family: the files of the family vault once it is in use in the project, narrowed to one folder; choosing it and turning it on are done
  in Claude only, and elsewhere one neutral sentence says so. A gear opens the settings in place of the tabs (this
  workspace, automations, display, administration): the family vault, the number of recent files of each kind of tile (1 to 100, 10 by default), the vaults open to
  all workspaces (chosen in Claude, explained in the other two), Claude's hooks (switching one keeps the other workspaces' hooks, unknown hook names and notes), and the administration. A change of the project's links and rights is made on the entry that was shown, or
  not at all: `set_secondary_vault_mode`, `set_search_scope_mode`, `lock_vault` and `unlock_vaults` take the condition `ifBindingDigest`
  (the first one also `ifTier`, the right the question stated, the computer-wide lists counted)
  for that, checked under the lock they write with. Unlinking a vault in ChatGPT or Hermes also ends what was allowed of it there,
  unless the project still has it as the family vault in use. In ChatGPT and Hermes, a vault's state is asked only on a press, and linking a vault needs an authorization of
  its own (`scripts/panel-project.mjs allow-linking`, `revoke-linking`). The former vault pane stays, reached from the administration.
  Seen in the real Claude Desktop (Windows) with invented vaults, without trying every button; in a browser with invented data for ChatGPT and Hermes, not yet in the real applications.
- **The memory panel, drawn from an approved mockup**, the same in Claude, ChatGPT and Hermes. The primary vault's tile holds its access at the
  top right, its description with a pencil, and a searchable choice of another primary, where a star marks the favourites. Conventions and
  automations have one look, and their switches are saved together. A gear replaces the "🛠 Workspace" button and opens the settings in four tabs (this
  workspace, automations, display, administration), each saying where it holds. In Claude, creating, registering and removing a vault and the
  updates no longer need the previous panel. A new primary keeps the write right it had in the workspace.
- **A guide to install and remove the memory panel** in Claude, ChatGPT and Hermes, in English and French (`docs/memory-panel.md`, `docs/memory-panel.fr.md`).
- **Help under the pointer in the memory panel**: the write right, the vault's dot, the gear, "Conventions", the brain, ← and "?"
  each explain themselves in a bubble, in the same words in the three applications. In ChatGPT and Hermes, a button reached with the
  keyboard shows it too. Seen in the real ChatGPT application (Windows) on an invented project,
  ← and "?" in a browser only; in Claude, by the plugin's tests only.
- **A convention that is not a choice: every page opens with a short summary**, for people and for agents. The router states it with the
  vault's rules (`everyPage`), and warns, without refusing, when a page under `wiki/` has just been written without one. Nothing is
  installed and no page is rewritten. The memory panel shows it first in the conventions, with the word "always" in place of yes and no.
- **The help opens in the language of the panel**: in English, the « ? » of a convention and the hooks' help lead to the English page.
- **The help of a convention bears the name the panel gives it**, in French and in English (« Enrichir le wiki », then its id), and a test holds
  the two together. The page of « Enrichir le wiki » says how it differs from a vault's write right.
- **The library, in place of the memory panel's brain drawing** (🧠 button), the same in the three applications: a table with the
  project's vaults (the primary an open book, the secondary ones in a pile, the family's pink) and three shelves with this computer's other
  vaults, by when they last served, lying in three piles by write right; a pile shows four lines, and is enlarged with its other books under
  the pointer or by a click on "+ n more". Colour is the right, thickness the number of pages; a bubble names and describes each.
  A book under the pointer grows. The brain is seen from its side, its cerebellum bears the hooks, skills and plugins. A narrow panel shows the table alone. In ChatGPT and Hermes a vault outside the project is named only where linking is allowed.
- **A description for each vault**, one line of 200 characters at most, written from its tile (`vaultDescriptions` in the config for a
  local vault, `shownDescription` on a remote one's entry, whose own `description` is left as it was registered). `list_vaults` (detail: "full") gives them to the assistant.
- **When each vault was last read**: the router keeps, in `vault-use.json` beside the config, the last date a vault was consulted
  through it and how many times a day (90 days), never what was read. A search over several vaults does not count. The same file keeps a
  vault's number of notes, asked of the vault in one request a few seconds after a reading, once a week at most. A read-only deployment writes none of it.
- **The memory panel after a first trial by hand**: the "?" of a convention is ringed, and opens its page on GitHub; the arrow of the rights is
  larger; enrichment uses the words of the write rights; "Change the primary vault" has the same ← as "Conventions"; while a
  question is asked, only the question shows. What a pause does, and who a session's limit concerns, are said in full sentences.
- **Each setting of the memory panel in its place**: wiki enrichment is in the settings, as three choices;
  "Conventions" opens the vault's conventions. The new
  primary vault is picked in a list, with what becomes of the former one under it. The last files can be sorted by name.
- **The conventions of the primary vault, in the memory panel** of the three applications: a table with "yes" or "no" for each,
  its description and a "?" that opens its guide; an arrow at the foot goes back. They are the vault's, so they hold for every
  workspace that uses it. In ChatGPT and Hermes this needs an authorization of its own, one vault at a time
  (`scripts/panel-project.mjs allow-conventions`, `revoke-conventions`), and `allow-actions` as well.
  The question, where one is asked, explains what the convention does, with an example.
  Reading them contacts the vault, so they are read when their page is opened, never by a refresh; the page says when that was.
  Turning one off is always asked first. The authorization is read again right before each write, and a write whose
  answer does not come is said to be uncertain. Seen in the real Claude Desktop (Windows) with invented vaults, its clicks in the
  tests only; seen and used in the real ChatGPT (Codex view) and Hermes Desktop applications (Windows) on an invented project.
  Their descriptions speak of "the assistant", no longer of Claude.
- **The rights in the memory panel take one icon**: the one in force, with a pencil that unfolds the three choices, one a line with
  what it allows, and a button that confirms. Nothing changes before it. In ChatGPT and Hermes, wider rights are still asked
  by the application afterwards.
- **A change applies to the vault that was shown, not to another one given its name since.** `list_vaults` gives each vault a
  mark (`routerBuild.marks`), which tells neither its folder nor its address. `confirm_workspace_binding` takes `ifVaultMarks`, and
  `primaryMode` for the right of the new primary; `unregister_vault` takes `ifVaultMark`. Where the mark is another one, nothing is
  written. `unregister_vault` also refuses a name borne by several vaults, and takes the star off the vault it removes.
- `set_primary_vault_mode` takes `ifBindingDigest`, and `set_auto_enrich_mode` takes `ifMode`: the call is refused, and
  nothing changes, when the binding or the mode is no longer the expected one.
- In a panel narrower than 410 pixels, the tabs of the memory page stay on one line.
- The documentation explains in plain words how the router makes its answers lighter ("compression"): what it
  removes, what it never touches, how to get the full answer, and what was measured. New sheet
  `docs/features/15-reponses-allegees.md`, with a short section in both halves of the README.
- **Every change to the server or the panel now considers four hosts**: Claude, ChatGPT Desktop,
  Codex and Hermes Desktop. `contracts/host-capabilities.json` states, for each tool and each
  panel result, what is proven on each host; what has no proof is written `unverified`.
  `npm run validate` fails when a tool, or a panel action that reaches the engine, is missing
  from it, or when its code changed since the line was reviewed. `npm run hosts:gaps` lists the
  gaps. A purely visual control needs no line.
- Six reference scenarios of the panel (`contracts/panel-scenarios.mjs`), played in French and
  English by the panel tests, for a future panel on another host to be compared with.
- `confirm_workspace_binding` takes one targeted change: `change: { add }`, `{ remove }` (one name or a
  list), `{ primary, keepOld }` or `{ keep: true }`, with `expectPrimary` to refuse it if the primary changed
  meanwhile. The rest of the binding stays as it is.
- `--panel-project <id>` starts a server that shows the panel of ONE project, for an application that does not start
  the router in the project's folder. Its tool `read_panel_state` contacts no vault; the server takes nothing from the
  folder it starts in and writes nothing. The person allows a project, and its vaults, with
  `scripts/panel-project.mjs`; the authorization is checked at every call. `scripts/serve-http.mjs` takes the same
  option. Without it, nothing changes.
- `read_panel_state` describes each vault from the settings: role, local or remote, write rights in the project,
  paused, turned off in the router. No vault is contacted, so its state is `disabled`, `incomplete` or
  `not-checked`, never "closed". The family
  vault can be allowed where it is activated, bound or not; after a deactivation it must be allowed again.
- **Resume a project in another application.** `read_project_resume`, the second tool of that server, reads the
  project's resume note: goal, last decision, next step. It is an ordinary note at
  `wiki-meta/project-resume/<project id>.md`, written on purpose (new skill `project-resume`), so two projects that
  share a vault have two notes. `scripts/panel-project.mjs` gains `resume` (settles the vault that holds the note),
  `allow-resume` and `revoke-resume`: allowing the panel does not allow the text. One request to one vault, only when
  asked; the authorization is checked again before the answer.
- **The recent files of one vault, up to 100.** New read-only tool `read_recent_files`, on the router and on the
  `--panel-project` server. Two lists, never merged: `router-writes` (what this computer's router wrote there) and
  `note-dates` (the dates of all the vault's notes, asked of the vault in one request; they never say who wrote).
  On the panel server it needs `panel-project.mjs allow-recent`, one vault at a time.
- **The memory of the dedicated server.** New read-only tool `read_server_memory`, which asks the view agent on that
  server. `view-agent-direct.py` gains `GET /memory`, off until `report_host_memory` is turned on and always behind the
  token. On the panel server it needs `panel-project.mjs allow-server-memory`, for one address.
- `scripts/family-access.mjs forget-link` removes a leftover link to the family vault from a workspace where it
  is not activated. The vault panel shows such a link as "old protected link", with a button.

### Changed

- The router keeps the last 100 files it wrote per vault instead of 5, each with a mark of the vault really used.
  `list_vaults` still gives five, in the same form; it leaves out those of another vault that had the same name before.
  Files written before this version have no mark and are no longer shown: the panel's tiles are empty after the update,
  and fill again as the router writes.

### Fixed

- A vault locked while a write without a vault name is under way no longer gets that file in its history, and
  `merge_frontmatter` no longer writes its remaining keys to it.

### Fixed — an unreadable hooks file is no longer taken for an empty one

- `scripts/workspace-hooks.mjs` (the panel's hook switches) stops with an error when `workspace-hooks.json` cannot be
  read or is not in the form this version writes. It showed every hook off, and the next change erased the others.

### Fixed — a family vault that is not activated here

- Where a workspace was still bound to the family vault without having activated it, a change made there could
  drop that link, or contact the vault. The link now stays as it is until the user removes it in the panel, and
  the vault is not contacted.
- No tool answer, refusal or start-up line names that vault there any more: its name is answered like an unknown
  one. `list_vaults` reports `workspaceBindingOnFile.hidden: true` instead.
- The same holds for the tools that take a vault or a folder under another argument. A new vault is not copied from
  that vault, nor created in or around its folder, and nothing is saved there from its path. A name it already uses is still
  refused for another vault, like any name already taken.
- A binding written by hand without a primary can be repaired from the panel while it holds that link.
- Confirming a binding no longer opens a secondary that is paused in this workspace.
- The vault panel still adds, removes and changes every other vault of such a workspace.

## [0.141.1] — 2026-12-25 — the panel follows the vaults it opens

Coming from v0.140.1 or earlier: reinstall once, with the four commands in
`docs/how-to-update.md`. From v0.141.0, update as usual.

### Fixed — the panel follows the vaults it opens

After a press on "Open the closed local vaults" the button stayed for up to two minutes, although the
vaults had opened: the panel read the router once, before Obsidian had started, then waited for its next
periodic read. It now shows which vaults are opening, reads the router again for about a minute until they
answer, and names a vault that did not open, with the reason. The same goes for a closed vault opened
from its own icon.

When something already answers on a vault's port but the router cannot confirm it is that vault, the panel
says to check the API key and the port, not to open Obsidian, which would change nothing.

## [0.141.0] — 2026-12-24 — the PolyForm Shield licence; the rules of `list_vaults` reach the model again

### Before updating — from v0.140.1 or earlier, reinstall once

This version starts a new history under the same address, so Claude Code refuses the usual update
("this GitHub address may belong to somebody else now"). Run these four commands once, in this order;
vaults, configuration, panel settings and plugin data are kept. Details, and installs from a clone:
`docs/how-to-update.md`.

```
claude plugin uninstall obsidian-router@obsidian-mcp-router-marketplace --keep-data
claude plugin marketplace remove obsidian-mcp-router-marketplace
claude plugin marketplace add tboome33/obsidian-mcp-router
claude plugin install obsidian-router@obsidian-mcp-router-marketplace --scope user
```

### Changed — the licence is now PolyForm Shield 1.0.0

The router leaves Apache 2.0 for PolyForm Shield 1.0.0, with an additional permission in
`LICENSE-COMMERCIAL.md`. Using it stays free, in a company too. Reselling it or hosting it for
clients, unmodified, is allowed as long as KivesHub stays visible and working wherever the software
shows it. This does not cover a public service where people sign up online for a hosted vault or
shared memory. Providing a product that competes with the router, or with a product the author
provides using it, is not allowed. The additional permission does not cover a customised solution
sold with AI agents made or adapted for a client's trade or needs. Releases up to v0.140.1 stay under Apache 2.0. A contribution now also gives
the maintainer the right to use it under other terms (`CONTRIBUTING.md`). `NOTICE` now also credits
defuddle, koffi, mathml-to-latex, graphify and Understand-Anything.

### Changed — examples, comments and documentation no longer describe one person's setup

Names, domains, machines and vaults in the examples, the comments and the tests are now neutral.
`ROADMAP.md`, the internal design documents and two historical pages are gone. The server
deployment example now lives in `deploy/obsidian-server/`. In `gen-obsidian-deploy`, the default
address of the `lan` mode is `192.168.1.10`: pass `--lan-host` with your own. The rules of the
conventions are unchanged, but the history notes of some of them are shorter, so an audit can report
a copy already installed in a vault as different from the library.

### Changed — the update notice gives the two commands that work

The notice of `check-router-update` and `docs/how-to-update.md` now give `claude plugin marketplace
update`, then `claude plugin update`. When Claude Code refuses the first one because the repository no
longer holds the installed version, the vault panel's update button says so and points to the guide.
It never reinstalls by itself.

### Added — a check that keeps one single history

The `pre-push` hook refuses a push that does not start from the same first commit as the remote, or that
carries the history from before this version. A workflow looks for the same thing on every branch and tag,
on a schedule and on pushes. See "One history only" in `CONTRIBUTING.md`. The hook now also refuses a push
when Node is not found. `npm run hooks:install` enables the Git hooks; `npm run bump` does it again. The push
hook no longer disappears when an older version is checked out.

### Fixed — `npm test` fails when a group of tests crashes before it starts

Node exits with success when the body of a `describe` throws, although none of its tests ran. `npm test`
now fails in that case and names the group. One group did crash that way on Windows when `sh` was not
on the PATH; it no longer does.

### Added — a local check for private names

`npm run check:private-names` and the Git hooks refuse names and domains listed in a file kept outside
the repository. Without that file, they say the check was skipped.

### Fixed — commercial icons and font in the bundled theme, and two wrong links

The Blue Topaz theme shipped with the reference vault carried three icons and a font under a commercial
licence. The icons are replaced by plain shapes, and the font is no longer embedded. Its seven background
photographs, of unstated origin, are replaced by colour gradients: the theme options still work. Two
small bitmap icons are redrawn. The link written into OKF exports pointed to another account.

### Fixed — `--regenerate` gives a registered vault new ports, and the preview says what will happen

`setup-vault.mjs <vault> --regenerate` changed the API key of a vault that was already registered but
gave it the same ports back, so the port collision it is offered for stayed. It now draws a new pair,
and none of the vault's old ports can be drawn again. Without the flag, a vault keeps its ports.
The key and the address in the vault's own `.env` follow, its other lines kept; a `.env` that names
another vault is left alone. The script no longer prints the API key when it leaves a `.env` untouched.

The preview (`--dry-run`, `plan_vault`) announced a fresh port and key in every case. It now says which
will happen: the vault's own ports and key are adopted, a copy of the source vault is renumbered, the
registered ports are kept with a new key, or everything is fresh. It never shows a key.


### Fixed — the rules of `list_vaults` reach the model again

The description of `list_vaults` had grown to 18,198 characters. Claude Code cuts a description at
16,384 characters when it loads the tool on demand, and at 4,096 when its tool search is off, so the
last rules, "always call this first" included, never arrived. The description now holds the rules a
session must follow, under 4,096 characters.

### Added — `list_vaults({ detail: "guide" })`

The explanation of every field, which used to be in the description, is now an answer of its own: a
fixed text, returned without contacting a vault. It also explains the fields the old text only named
(`portDiagnostics`, `routerBuild`, `sessionHooks`, `reachability`). The `"summary"` and `"full"`
answers are unchanged. A client that keeps an old copy of the tool list must reconnect to see the new
value.

## [0.140.1] — 2026-12-24 — no stray "." in the panel's Configuration list

### Fixed — the vault panel's Configuration list no longer shows a stray "."

On the desktop, a blank button lay over each name of the list at the left of the Configuration, and
its cut label could show as a "." after the name. The icon and the name are now the button
themselves; a click anywhere on the row still opens the section.

