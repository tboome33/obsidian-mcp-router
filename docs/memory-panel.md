# The memory panel in Claude, ChatGPT and Hermes: install, use, remove

🇫🇷 [Lire cette page en français](memory-panel.fr.md)

"Gestion de la mémoire" (memory management) is one panel, drawn the same way in three desktop applications. It shows the vaults of one project and lets you change their settings. This page says how to install it in each application, what each one can do, and how to remove it.

## What it holds

| Place | What you do there |
|---|---|
| **Primary** tab | See the primary vault, its description and its last files. At the top right, change the assistant's access. The arrow beside the name opens the choice of another primary, with a search; the star puts a vault among your favourites, which come first. The former primary stays as a secondary vault or leaves the workspace. If it is also the family vault, it always stays as a secondary one, with the rights announced; if it is only another name of the family vault, it leaves. |
| **Secondary** tab | See each linked vault, change its right, pause it, open it, change its conventions. Three buttons at the top, always in sight, open its three pages: "My vaults"; "Add or remove", with two lists side by side, where you tick one or several vaults and press → to add them or ← to remove them (no note is deleted; in a narrow panel the lists are one under the other, and the arrows are ↓ and ↑); "Access and search", which limits the project to its primary and says how far the assistant may search. The limit is a saved setting: an assistant already open may follow it only once restarted, and it needs the primary vault to be turned on. |
| **Family** tab | See the family vault once it is in use in this project, and narrow its files to one folder. |
| **Settings** (the gear, at the top right) | What goes beyond one vault, in four tabs described below. A line under the tabs says where the setting holds. "← Back to the vaults", or the gear again, leads back to the vaults. |
| The **brain**, beside the gear | The library: a drawing of all your vaults, explained below. It takes all the room; another click folds it and leads back to the page you were on. It is there in the settings too. |

### The four tabs of the settings

| Tab | Where it holds | What you set there |
|---|---|---|
| **This workspace** | This workspace only | When the assistant records something of its own accord, and access to the family vault. |
| **Automations** | This workspace only | What Claude does by itself at given moments (the *hooks*), one card per hook. |
| **Display** | Every application | The number of recent files in each tile, from 1 to 100 (10 by default). It is kept for the open workspace: the others keep their own. |
| **Administration** | This computer | Creating, registering or removing a vault, the updates, and access from all the workspaces. |

**"Access from all the workspaces"** lists the vaults the assistant reaches even where they are not linked; this is chosen in Claude. Three exceptions: a workspace limited to its primary vault, a vault paused in a workspace, and any stricter right. The list only counts when the router is set to `"vaultReach": "declared"`; without it, every registered vault can already be reached, with the same exceptions, and the page says so. The family vault stays for the workspaces where it is turned on: choosing it takes it off this list, under any of its names, and choosing another family vault later does not put it back.

**"Register a remote vault"** only takes a private address, one of your network or your VPN (`https://10.0.0.5:27124` for instance): a public one is refused. **"Remove a vault from the router"** keeps the notes; a vault still linked to a workspace is refused, and the panel says to which.

### The conventions and the automations

These two pages look the same. Each function has its card: its name, a sentence that says what it does, and a switch, to the right when it is on. The switch is faint when the function cannot be changed here: the hooks are changed in Claude only, and a hook that is on for the whole computer is not changed per workspace. What is always on has a lock.

Turning a switch changes nothing yet: a bar comes at the bottom, with "Cancel" and the saving button, which applies all your choices together. In Claude, that button is your agreement; in ChatGPT and Hermes, the application still asks its own question. The other grouped settings work the same way, except the number of recent files: it only changes the display, and the button is enough everywhere.

"Learn more" unfolds a longer help, with an example and the "Read the full guide on GitHub" button if the application can open a page; when the page does not open, the panel shows its address to copy. A page holds as many cards as the panel has room for. At the bottom, a bar that is always in sight leads to the other pages.

## The library

The **table** holds what the project uses now. The open book, under the words "Primary vault", is the primary; the pile beside it, under the words "Secondary vaults", its secondary vaults; the pink book is the family vault. The table's edge bears the project's name.

The **shelves** hold this computer's other vaults, by when the router last read or wrote them: at the bottom, less than a month ago; in the middle, less than six months; at the top, the archives. An archived vault is only little used: its rights do not change. A book laid on the table is no longer on its shelf.

Each shelf holds **three piles**, always in the same order: write without confirmation, write with confirmation, read-only. A vault no project uses is grey, in the third one. A pile shows four books at most. When there are more, it shows three, then "+ 5 more" for instance: rest the pointer on it, and the pile is enlarged with all its books; when they are too many for the picture, it says how many are missing. A click keeps it open; a click elsewhere closes it.

The **cerebellum**, at the back, bears what the assistant does by itself or knows how to do: the hooks, the skills and the plugins. For now, the panel only sets the hooks, in the settings, "Automations" tab.

- The **colour** tells the assistant's right: purple, write without confirmation; lilac, write with confirmation; blue, read-only. Grey: right not known, or no project. On a shelf, it is the widest right the vault has in another project.
- The **star** marks your favourites. As soon as you have one, the "Favourites" button shows only them; a narrow panel has no such button.
- The **thickness** tells the number of pages.
- The **bubble**, with the pointer or the keyboard, gives the name, the description, the right, the number of pages and the last reading. With very many vaults, Claude shortens it, then leaves only the names, so that the picture is not too large.

**The description** is yours to write: the pencil, on the vault's tile, 200 characters at most. It holds for all your projects, and the assistant can read it.

The **magic wand**, beside the field, asks the AI for that sentence. It receives the vault's name, the names of 60 of its pages at most and the beginning of its home page, unless that page is longer than 500,000 characters. Nothing is sent from that page's first passage that speaks of a password or a key on, and a page whose name speaks of one is not named; still, avoid writing any in a vault. Nothing is saved until you press "Save". In Claude and Hermes, the sentence comes in the field; in ChatGPT, it comes in the discussion and you copy it. Each proposal counts in the use of your AI (subscription or pay as you go). The button does not appear for a vault that is paused, or known to be closed or empty; where that is not known yet, the panel says it after your press; in ChatGPT and Hermes, it needs the `allow-excerpt` authorization. In Hermes, it does not appear for an agent on another machine. In Claude, a proposal counts as a reading of the vault: it may move it to another shelf.

The router notes the readings from the version that brings this library on: a vault never read goes to the archives only after six months of watching. It does not see what you open yourself in Obsidian. It keeps the vault's name, the date and the number of readings a day, never your questions nor the files read.

In a narrow panel, only the table is left, with a small shelf for the secondary vaults. In ChatGPT and Hermes, a vault outside the project is named only if you gave the `allow-linking` agreement; otherwise it is a book with no name. In Claude, a click on a book does nothing: use the tabs.

## What each application can do

| Action | Claude | ChatGPT and Hermes |
|---|---|---|
| Change a right, pause a vault, unlink one | Yes | Yes, after `allow-actions` |
| Link a vault | Yes | Yes, after `allow-linking` as well |
| Know whether a vault answers | At each reading | When you press "Check their state" |
| Open a closed vault of this computer | Yes, one or all | Yes, one at a time |
| Stop using the family vault here | Yes | Yes |
| Choose the family vault (the panel offers to turn it on here at the same time), or start using it here | Yes | No: the panel says where |
| Turn a hook on or off | Yes | No: hooks run in Claude only |
| Create, register or unregister a vault | Yes, in the settings, "Administration" tab | No: the panel gives the steps |

Not available yet, in any of the three: managing the family's members, a key that starts an action, and KivesHub. The panel says so where it matters.

## Claude Desktop

**Install.** The panel comes with the plugin. If you already have the plugin, [update it](how-to-update.md). Otherwise:

```
claude plugin marketplace add tboome33/obsidian-mcp-router
claude plugin install obsidian-router@obsidian-mcp-router-marketplace --scope user
```

Quit Claude completely, start it again, open your project, then type `/vault-memory`. The panel does not show in the terminal.

**Remove.** This takes away the whole plugin: the panel, the router and the skills.

```
claude plugin uninstall obsidian-router@obsidian-mcp-router-marketplace --keep-data
```

Without `--keep-data`, the plugin's own data goes too. Your vaults and their notes are not touched either way.

## Before ChatGPT or Hermes: allow one project

These two applications cannot say which project they are in. You allow one, on the computer where the router runs, from the folder of a clone of this repository (`npm install` done once):

```
node scripts/panel-project.mjs allow --workspace <absolute folder> --label "<name shown>"
```

The answer gives the project's id. By itself this only lets the panel **show** the project. Each thing below is allowed apart, and only if you want it:

| Command | What it allows |
|---|---|
| `allow-recent --project <id> --vault <name>` | Reading the names, paths and dates of the files of that vault: those this computer's router wrote there, for any project, **and all its notes**, its other members' included. The panel shows the first kind only |
| `allow-actions --project <id> --app chatgpt` | Changing the project's settings from that application, asking its vaults whether they answer, and opening in Obsidian those of this computer |
| `allow-linking --project <id> --app chatgpt` | Seeing the names of this computer's other vaults, to link one |
| `allow-conventions --project <id> --vault <name>` | Seeing that vault's conventions. The panel shows and changes them only with `allow-actions` as well. A convention belongs to the vault: a change holds for every workspace and every member that uses it |
| `allow-excerpt --project <id> --vault <name>` | Having that vault's description proposed by the application's AI, with `allow-actions` as well. When you press the button, and only then, the vault's name, the names of 60 of its pages at most and the beginning of its home page are sent to that AI. Known credentials are masked |

Use `--app hermes` for Hermes. `allow-recent`, `allow-conventions` and `allow-excerpt` hold for every application that shows this project. The names shown may reach the application's model.

## ChatGPT

**Install.** Add a server to ChatGPT that starts this command:

```
node <folder of the clone>/bin/obsidian-mcp-router.mjs --panel-project <id> --panel-app chatgpt
```

With the Codex command line, which shares its servers with ChatGPT's Codex view:

```
codex mcp add memory-panel -- node <folder of the clone>/bin/obsidian-mcp-router.mjs --panel-project <id> --panel-app chatgpt
```

Restart ChatGPT. Open "Gestion de la mémoire (Memory)" from the side panel's "Open" list, in the Codex view. A change that needs your yes is asked in the conversation, so send a first message before.

**Remove.**

```
codex mcp remove memory-panel
node scripts/panel-project.mjs revoke --project <id>
```

The first line takes the server out of ChatGPT, the second withdraws every authorization of the project, for Hermes too. To stop only the changes made from ChatGPT, use `revoke-actions --project <id> --app chatgpt`: it withdraws the linking too. What the panel may read stays allowed, because it is given for the project, not for one application.

## Hermes Desktop

**Install.** Write the panel's plugin into the `plugins` folder of the agent that should show it:

```
node scripts/hermes-panel.mjs --project <id> --to <Hermes' plugins folder>
```

Then, in Hermes, open Hermes Market → Plugins, choose that agent and turn the plugin on. Run the command again after each update of the router.

**Remove.** Turn the plugin off in the same place, then delete the `obsidian-router-panel` folder that the command wrote. `node scripts/panel-project.mjs revoke --project <id>` withdraws every authorization of the project, for ChatGPT too.

## If something looks wrong

- **"Not checked"** does not mean closed. In ChatGPT and Hermes, the panel asks the vaults whether they answer only when you press "Check their state", and only those in use in the project. The last files come from this computer's own record of what the router wrote, without contacting the vault. Reading the conventions, where you allowed it, contacts that vault: if it answers, it is then shown open. In the three applications the conventions are read when you open their page, not at each refresh: the page says when that was. Open it again to read them anew. If the vault was closed when you opened the page, Claude reads them once it is back.
- **A vault that does not answer** is not always closed: Obsidian may be open with its plugin turned off.
- **A right that cannot be changed** may be set for the whole computer. The tile says so.
- **"Your request was not applied"**: the settings moved since they were shown. Look at them again, then retry.
