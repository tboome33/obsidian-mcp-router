# The memory panel in Claude, ChatGPT and Hermes: install, use, remove

> 🇫🇷 Version française ci-dessous · [🇫🇷 aller à la version française](#-version-française)

"Gestion de la mémoire" (memory management) is one panel, drawn the same way in three desktop applications. It shows the vaults of one project and lets you change their settings. This page says how to install it in each application, what each one can do, and how to remove it.

## What it holds

| Place | What you do there |
|---|---|
| **Primary** tab | See the primary vault, its write right and its last files. Choose another primary. |
| **Secondary** tab | See each linked vault, change its right, pause it, open it, change its conventions. "Configure" links or unlinks a vault, limits the project to its primary, and says how far the assistant may search. The limit is a saved setting: an assistant already open may follow it only once restarted, and it needs the primary vault to be turned on. |
| **Family** tab | See the family vault once it is in use in this project, and narrow its files to one folder. |
| **🛠 Workspace** button | Wiki enrichment, access to the family vault, the number of recent files, the hooks, and the way to the administration. |
| **🧠** button | The library: a drawing of all your vaults, explained below. |

## The library

The **table** holds what the project uses now. The open book is the primary vault, the pile beside it its secondary vaults, the pink book the family vault. The table's edge bears the project's name.

The **shelves** hold this computer's other vaults, by when the router last read or wrote them: at the bottom, less than a month ago; in the middle, less than six months; at the top, the archives. An archived vault is only little used: its rights do not change. A book taken out to the table leaves its place dashed.

- The **colour** tells the assistant's right: purple, automatic write; lilac, write on request; blue, read-only. On a shelf, it is the widest right the vault has in another project.
- The **thickness** tells the number of pages.
- The **bubble**, with the pointer or the keyboard, gives the name, the description, the right, the number of pages and the last reading.

**The description** is yours to write: the "Describe" button on the vault's tile, 200 characters at most. It holds for all your projects, and the assistant can read it.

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
| Choose the family vault, or start using it here | Yes | No: the panel says where |
| Turn a hook on or off | Yes | No: hooks run in Claude only |
| Create, register or unregister a vault | Yes, in the previous panel's forms | No: the panel gives the steps |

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

Use `--app hermes` for Hermes. `allow-recent` and `allow-conventions` hold for every application that shows this project. The names shown may reach the application's model.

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

---

# 🇫🇷 Version française

# Le panneau de la mémoire dans Claude, ChatGPT et Hermes : installer, utiliser, retirer

« Gestion de la mémoire » est un seul panneau, dessiné de la même façon dans trois applications de bureau. Il montre les vaults d'un projet et permet de changer leurs réglages. Cette page dit comment l'installer dans chaque application, ce que chacune peut faire, et comment le retirer.

## Ce qu'il contient

| Endroit | Ce que vous y faites |
|---|---|
| Onglet **Principale** | Voir le vault principal, son droit d'écriture et ses derniers fichiers. Choisir un autre vault principal. |
| Onglet **Secondaire** | Voir chaque vault lié, changer son droit, le mettre en pause, l'ouvrir, changer ses conventions. « Configurer » lie ou retire un vault, limite le projet à son vault principal, et dit jusqu'où l'assistant peut chercher. Cette limite est un réglage enregistré : un assistant déjà ouvert peut ne la suivre qu'après son redémarrage, et il faut que le vault principal soit activé. |
| Onglet **Family** | Voir le vault familial une fois qu'il est activé dans ce projet, et limiter ses fichiers à un dossier. |
| Bouton **🛠 Workspace** | L'enrichissement du wiki, l'accès au vault familial, le nombre de fichiers récents, les hooks, et l'accès à l'administration. |
| Bouton **🧠** | La bibliothèque : un dessin de tous vos vaults, expliqué plus bas. |

## La bibliothèque

La **table** porte ce que le projet utilise maintenant. Le livre ouvert est le vault principal, la pile à côté ses vaults secondaires, le livre rose le vault familial. Le bord de la table porte le nom du projet.

Les **étagères** portent les autres vaults de l'ordinateur, selon leur dernière lecture ou écriture par le routeur : en bas, moins d'un mois ; au milieu, moins de six mois ; en haut, les archives. Un vault archivé n'est que peu utilisé : ses droits ne changent pas. Un livre sorti sur la table laisse sa place en pointillés.

- La **couleur** dit le droit de l'assistant : violet, écriture automatique ; lilas, écriture sur accord ; bleu, lecture seule. Sur une étagère, c'est le droit le plus large que le vault a dans un autre projet.
- L'**épaisseur** dit le nombre de pages.
- La **bulle**, à la souris ou au clavier, donne le nom, la description, le droit, le nombre de pages et la dernière lecture.

**La description**, c'est vous qui l'écrivez : bouton « Décrire » sur la tuile du vault, 200 caractères au plus. Elle vaut pour tous vos projets, et l'assistant peut la lire.

Le routeur note les lectures depuis la version qui apporte cette bibliothèque : un vault jamais lu n'est rangé aux archives qu'après six mois d'observation. Il ne voit pas ce que vous ouvrez vous-même dans Obsidian. Il garde le nom du vault, la date et le nombre de lectures par jour, jamais vos questions ni les fichiers lus.

Dans un panneau étroit, il ne reste que la table et une petite tablette pour les vaults secondaires. Dans ChatGPT et Hermes, un vault étranger au projet n'est nommé que si vous avez donné l'accord `allow-linking` ; sinon c'est un livre sans nom. Dans Claude, un clic sur un livre ne fait rien : on passe par les onglets.

## Ce que chaque application peut faire

| Action | Claude | ChatGPT et Hermes |
|---|---|---|
| Changer un droit, mettre un vault en pause, le retirer | Oui | Oui, après `allow-actions` |
| Lier un vault | Oui | Oui, après `allow-linking` en plus |
| Savoir si un vault répond | À chaque lecture | Quand vous cliquez sur « Vérifier l’état » |
| Ouvrir un vault fermé de cet ordinateur | Oui, un seul ou tous | Oui, un à la fois |
| Couper le vault familial ici | Oui | Oui |
| Choisir le vault familial, ou l'activer ici | Oui | Non : le panneau dit où le faire |
| Activer ou couper un hook | Oui | Non : les hooks ne tournent que dans Claude |
| Créer, enregistrer ou retirer un vault du routeur | Oui, dans les formulaires du panneau précédent | Non : le panneau donne les étapes |

Pas encore disponible, dans aucune des trois : gérer les membres de la famille, lancer une action par une touche, et KivesHub. Le panneau le dit là où c'est utile.

## Claude Desktop

**Installer.** Le panneau est fourni avec le plugin. Si vous avez déjà le plugin, [mettez-le à jour](how-to-update.md). Sinon :

```
claude plugin marketplace add tboome33/obsidian-mcp-router
claude plugin install obsidian-router@obsidian-mcp-router-marketplace --scope user
```

Quittez complètement Claude, relancez-le, ouvrez votre projet, puis tapez `/vault-memory`. Le panneau ne s'affiche pas dans le terminal.

**Retirer.** Cette commande enlève tout le plugin : le panneau, le routeur et les skills.

```
claude plugin uninstall obsidian-router@obsidian-mcp-router-marketplace --keep-data
```

Sans `--keep-data`, les données du plugin partent aussi. Dans les deux cas, vos vaults et leurs notes ne sont pas touchés.

## Avant ChatGPT ou Hermes : autoriser un projet

Ces deux applications ne peuvent pas dire dans quel projet elles se trouvent. Vous en autorisez un, sur l'ordinateur où tourne le routeur, depuis le dossier d'un clone de ce dépôt (avec `npm install` lancé une fois) :

```
node scripts/panel-project.mjs allow --workspace <dossier absolu> --label "<nom affiché>"
```

La réponse donne l'identifiant du projet. À elle seule, cette commande permet seulement au panneau de **montrer** le projet. Chaque chose ci-dessous s'autorise à part, et seulement si vous la voulez :

| Commande | Ce qu'elle autorise |
|---|---|
| `allow-recent --project <identifiant> --vault <nom>` | Lire les noms, les emplacements et les dates des fichiers de ce vault : ceux que le routeur de cet ordinateur y a écrits, pour n'importe quel projet, **et toutes ses notes**, y compris celles de ses autres membres. Le panneau ne montre que les premiers |
| `allow-actions --project <identifiant> --app chatgpt` | Changer les réglages du projet depuis cette application, demander à ses vaults s'ils répondent, et ouvrir dans Obsidian ceux de cet ordinateur |
| `allow-linking --project <identifiant> --app chatgpt` | Voir le nom des autres vaults de cet ordinateur, pour en lier un |
| `allow-conventions --project <identifiant> --vault <nom>` | Voir les conventions de ce vault. Le panneau ne les montre et ne les change que si `allow-actions` est donné aussi. Une convention appartient au vault : un changement vaut pour tous les workspaces et tous les membres qui l'utilisent |

Pour Hermes, écrivez `--app hermes`. `allow-recent` et `allow-conventions` valent pour toutes les applications qui montrent ce projet. Les noms affichés peuvent parvenir au modèle de l'application.

## ChatGPT

**Installer.** Ajoutez à ChatGPT un serveur qui lance cette commande :

```
node <dossier du clone>/bin/obsidian-mcp-router.mjs --panel-project <identifiant> --panel-app chatgpt
```

Avec la ligne de commande Codex, qui partage ses serveurs avec la vue Codex de ChatGPT :

```
codex mcp add memory-panel -- node <dossier du clone>/bin/obsidian-mcp-router.mjs --panel-project <identifiant> --panel-app chatgpt
```

Redémarrez ChatGPT. Ouvrez « Gestion de la mémoire (Memory) » depuis la liste « Ouvrir » du volet latéral, dans la vue Codex. Un changement qui demande votre oui pose sa question dans la conversation : envoyez donc d'abord un premier message.

**Retirer.**

```
codex mcp remove memory-panel
node scripts/panel-project.mjs revoke --project <identifiant>
```

La première ligne enlève le serveur de ChatGPT, la seconde retire toutes les autorisations du projet, y compris pour Hermes. Pour arrêter seulement les changements faits depuis ChatGPT, utilisez `revoke-actions --project <identifiant> --app chatgpt` : la commande retire aussi le droit de lier un vault. Ce que le panneau peut lire reste autorisé, car cela se donne pour le projet, pas pour une application.

## Hermes Desktop

**Installer.** Écrivez le plugin du panneau dans le dossier `plugins` de l'agent qui doit le montrer :

```
node scripts/hermes-panel.mjs --project <identifiant> --to <dossier plugins d'Hermes>
```

Dans Hermes, ouvrez ensuite Hermes Market → Plugins, choisissez cet agent et activez le plugin. Relancez la commande après chaque mise à jour du routeur.

**Retirer.** Désactivez le plugin au même endroit, puis supprimez le dossier `obsidian-router-panel` que la commande a écrit. `node scripts/panel-project.mjs revoke --project <identifiant>` retire toutes les autorisations du projet, y compris pour ChatGPT.

## Si quelque chose semble anormal

- **« Non vérifié »** ne veut pas dire fermé. Dans ChatGPT et Hermes, le panneau demande aux vaults s'ils répondent seulement quand vous cliquez sur « Vérifier l’état », et seulement à ceux qui servent dans le projet. Les derniers fichiers viennent de ce que cet ordinateur a noté des écritures du routeur, sans contacter le vault. Lire les conventions, là où vous l'avez autorisé, contacte ce vault : s'il répond, il est ensuite affiché ouvert. Dans les trois applications, les conventions sont lues quand vous ouvrez leur page, pas à chaque actualisation : la page indique l'heure de cette lecture. Ouvrez-la de nouveau pour les relire. Si le vault était fermé quand vous avez ouvert la page, Claude les lit dès qu'il est de nouveau ouvert.
- **Un vault qui ne répond pas** n'est pas toujours fermé : Obsidian peut être ouvert avec son plugin désactivé.
- **Un droit qui ne se change pas** peut être fixé pour tout l'ordinateur. La tuile le dit.
- **« Ta demande n'a pas été appliquée »** : les réglages ont bougé depuis leur affichage. Regardez-les de nouveau, puis réessayez.
