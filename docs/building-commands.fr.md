# Construire vos propres slash commands par-dessus obsidian-mcp-router

🇬🇧 [Read this page in English](building-commands.md)

Le router expose des outils MCP génériques. Ils sont volontairement indépendants de tout domaine : ils fonctionnent de la même façon que votre vault serve au trading, à la recherche universitaire, aux recettes, à un journal de jardinage ou à l'écriture de fiction.

Si vous voulez fluidifier vos *propres* façons de travailler par-dessus ces outils, le bon endroit pour cela, ce sont des **slash commands dans votre dossier Claude** — pas dans le router lui-même. Le router reste neutre ; vous construisez par-dessus les conventions dont vous avez besoin.

Ce guide montre le principe à travers quelques exemples. **Adaptez les chemins, les formats de date, les noms de vault et l'organisation des dossiers à votre propre vault**. Rien ici n'est prévu pour être utilisé tel quel.

---

## Le lien entre les slash commands et le router

| Couche | Ce qu'elle gère | Où elle vit |
|---|---|---|
| **Outils MCP** | Les primitives de lecture, d'écriture et de recherche — indépendantes de l'organisation de vos dossiers | Le processus du router (ce dépôt) |
| **Slash commands** (vos macros) | L'enchaînement des étapes — avec des choix arrêtés sur vos dossiers, modèles et noms | `~/.claude/commands/*.md` (ou `.claude/commands/` par projet) |

Les slash commands consomment les outils du router ; le router ne sait rien de vos slash commands. Cette séparation permet de réutiliser le router d'un vault et d'un utilisateur à l'autre.

## Quand une slash command vaut-elle la peine ?

Pour une demande ponctuelle, le langage naturel est plus rapide (« ajoute X dans Y »). Une slash command mérite son fichier quand :

- L'enchaînement relie **au moins 3 outils MCP** (par exemple lire un modèle → le remplir → écrire le résultat → mettre à jour une entrée d'index).
- Le même enchaînement s'exécute **des dizaines de fois par semaine** et la friction s'accumule.
- Vous voulez des **valeurs par défaut intégrées** pour ne pas les répéter à chaque fois (vault par défaut, dossier par défaut de la note du jour, profondeur de recherche par défaut).

Une slash command qui n'est qu'une enveloppe 1-pour-1 autour d'un seul outil MCP apporte en général peu par rapport au langage naturel — Claude appelle déjà le bon outil à partir d'une demande d'une ligne. Réservez les slash commands à l'**orchestration**.

## Anatomie d'un fichier de slash command

Une slash command de Claude Code est un fichier markdown placé dans `~/.claude/commands/<name>.md`. Quand l'utilisateur tape `/<name> <args>`, Claude lit le fichier et suit ses instructions, avec `<args>` disponible sous la forme `$ARGUMENTS`.

```markdown
---
description: <résumé d'une ligne affiché dans la saisie semi-automatique>
allowed-tools: <noms des outils MCP que cette commande peut appeler, séparés par des virgules>
---

# <name>

<Instructions en langage courant pour Claude. Désignez les outils MCP du router
par leur nom. Utilisez $ARGUMENTS pour insérer la saisie de l'utilisateur.>
```

Pour la référence officielle de la spécification des slash commands, voyez la documentation de Claude Code sur les slash commands — ce guide se concentre sur les usages propres à obsidian-mcp-router.

---

## Trois exemples à titre d'illustration (à adapter librement)

### Exemple 1 — Capture rapide dans une note « boîte de réception »

> **À adapter** : changez le chemin de la note « boîte de réception » et le format de l'horodatage. Certains gardent `Inbox.md` à la racine du vault, d'autres sous `00 - Inbox/`. Certains utilisent un horodatage ISO complet, d'autres seulement `HH:MM`.

`~/.claude/commands/capture.md` :

```markdown
---
description: Ajouter une capture horodatée à ma note « boîte de réception ».
allowed-tools: append_to_file
---

Ajoute la saisie de l'utilisateur ($ARGUMENTS) à `Inbox.md` dans le vault `personal`,
précédée d'un titre `## YYYY-MM-DD HH:MM` afin que chaque capture forme sa propre
section.

Utilise l'outil `append_to_file` d'obsidian-router. Le fichier est créé
automatiquement s'il n'existe pas — c'est très bien ainsi.

Confirme en une courte ligne : « Capturé dans Inbox.md ».
```

Ensuite, `/capture vu un faucon au-dessus de la rivière` ajoute un bloc horodaté à votre note « boîte de réception ».

---

### Exemple 2 — Ouvrir ou créer la note du jour

> **À adapter** : l'organisation des dossiers, le format de date, le chemin du modèle et les noms des variables du modèle sont tous des conventions de votre vault. Les miennes ne sont ici que des exemples de remplacement.

`~/.claude/commands/today.md` :

```markdown
---
description: Ouvrir ou créer la note du jour dans le vault `personal`.
allowed-tools: get_file, execute_template
---

Calcule la date du jour au format `YYYY-MM-DD`.

Essaie `get_file` sur `Daily/<date>.md` dans le vault `personal`.

- Si le fichier existe : montre brièvement son contenu actuel et arrête-toi.
- S'il n'existe pas : appelle `execute_template` avec
    name: "Templates/Daily.md"
    arguments: { date: "<date>" }
    createFile: true
    targetPath: "Daily/<date>.md"
  Puis montre le contenu obtenu.

Termine toujours en donnant le chemin à l'utilisateur pour qu'il puisse l'ouvrir dans Obsidian.
```

Ensuite, `/today` vous amène directement à la bonne note, qu'elle ait existé auparavant ou non.

---

### Exemple 3 — Rappel intelligent à travers les vaults du workspace

> Assez générique pour être réutilisable tel quel — mais vous voudrez peut-être changer la mise en forme ou le nombre de résultats.

`~/.claude/commands/recall.md` :

```markdown
---
description: Recherche sémantique dans les vaults liés à ce workspace. Renvoie les 10 meilleurs extraits.
allowed-tools: search_smart
---

Appelle l'outil `search_smart` d'obsidian-router avec :
  vault: "@bound"
  query: $ARGUMENTS
  limit: 10

Présente les résultats sous forme de liste markdown, une entrée par extrait :
  1. **<fil d'Ariane>** — *<nom du vault>*, score `0.XX`
     > <environ les 120 premiers caractères du texte>

Si aucun résultat ne revient, suggère à l'utilisateur d'essayer plutôt l'outil `search`,
qui cherche une sous-chaîne, ou d'élargir sa requête.
```

Ensuite, `/recall comment configurer la limitation de débit` cherche, par le sens, dans le vault principal et les vaults secondaires auxquels ce workspace est lié. `"@bound"` exige un workspace avec une liaison à un vault ; dans un workspace non lié, utilisez plutôt `vault: "*"` (tous les vaults joignables). Dans un workspace *lié*, `"*"` suit la portée de recherche du workspace : par défaut (`ask`), il est refusé sauf si l'utilisateur a explicitement accepté de chercher dans tous les vaults et que l'appel porte `confirmAllVaults: true` ; l'utilisateur peut l'autoriser sans demande (`auto`) ou l'interdire (`never`). Dans un cas comme dans l'autre, une commande ne devrait pas l'inscrire en dur.

---

## Où tracer la limite

Si votre slash command commence à ressembler à ceci :

```markdown
Appelle l'outil `<un seul outil>` d'obsidian-router avec $ARGUMENTS comme arguments.
```

…vous ne devriez presque certainement **pas** la créer. Le langage naturel est tout aussi rapide et vous vous épargnez un fichier à entretenir. Réservez les slash commands à l'**assemblage d'outils**, avec une intention et des valeurs par défaut. S'il n'y a rien à assembler, passez-vous du fichier.

## Astuces pour les retrouver

- Tapez `/` dans Claude Code : la liste de vos commandes apparaît dans la saisie semi-automatique — c'est votre table des matières.
- Préfixez toutes vos commandes liées aux vaults du même mot (par exemple `vault-`, `kb-`, `note-`) pour qu'elles se regroupent. L'auteur de *ce* dépôt n'emploie aucun préfixe dans les exemples ci-dessus pour les garder courts, mais dans une vraie installation couvrant de nombreux domaines, un préfixe aide.
- Gardez un champ `description` parlant — c'est ce qui s'affiche dans la liste de choix.

## Diffusion

Vos slash commands sont personnelles — elles vivent dans votre dossier Claude et reflètent vos conventions. Deux possibilités :

1. **Les garder en local** dans `~/.claude/commands/`. Simple, sans synchronisation.
2. **Les versionner** dans un dépôt privé à vous (par exemple `<your-handle>-vault-commands`) et créer des liens symboliques des fichiers `.md` voulus vers `~/.claude/commands/`. Utile si vous avez plusieurs machines ou voulez l'historique git de l'évolution de vos façons de travailler.

Dans les deux cas, **ne les poussez pas en amont dans obsidian-mcp-router**. Le router doit rester neutre.
