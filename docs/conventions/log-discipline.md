# Journal court (`log-discipline`) — un journal court, le détail ailleurs

🇬🇧 [Read this page in English](log-discipline.en.md)

> Avec cette convention, le journal du vault reste un index d'une entrée courte par étape, et le récit détaillé de chaque session va dans un fichier à part, relié par un lien.

## Ce que fait la convention, et quand elle s'applique

Chaque vault a un **journal** : le fichier `wiki-meta/journal.md`, où l'on ajoute une entrée à chaque étape importante. Sans règle, ce fichier grossit vite : chaque entrée devient plusieurs paragraphes, et plus personne ne le lit.

La convention sépare deux choses :

- **Dans le journal** : un titre daté, une phrase de résumé, et un lien vers le détail. Les entrées s'ajoutent toujours à la fin.
- **Dans le dossier `wiki-meta/Sessions/`** : un fichier par session, avec tout le détail (ce qui a été fait, les fichiers touchés, les pièges rencontrés).

Le lien utilisé est un **wikilink**, la forme de lien propre à Obsidian, écrite entre doubles crochets.

La convention s'applique chaque fois que Claude écrit dans le journal ou résume une session.

## Un exemple concret

**Avant.** Une entrée du journal :

```markdown
## 2026-12-16 — import corrigé
Trois paragraphes en français, trois en anglais, la liste des douze fichiers modifiés…
```

**Après.** Dans le journal :

```markdown
## 2026-12-16 — import corrigé · [[2026-12-16-import-corrige]]
**FR** — L'import échouait sur les fichiers vides ; c'est réparé.
**EN** — The import failed on empty files; fixed.
```

Et le récit complet du débogage dans `wiki-meta/Sessions/2026-12-16-import-corrige.md`.

## Avantages

- Le journal se relit en une minute : une ligne par étape.
- Le détail n'est pas perdu, il est à un clic.
- Le journal reste assez léger pour être chargé par Claude sans coût.

## Inconvénients

- Deux fichiers à écrire au lieu d'un.
- Si le lien est oublié ou mal écrit, le détail devient difficile à retrouver.

## Limites

- Le modèle d'entrée est écrit pour le couple français-anglais. Il ne suit pas la liste de langues déclarée par la convention [`languages`](languages.md).
- Trois écritures coexistent dans le journal avec trois formes différentes : l'entrée manuelle décrite ici, la ligne écrite par l'automatisme de journal, et celle de la commande d'enregistrement. La convention ne les unifie pas.
- La convention suppose que l'automatisme de journal tourne. Or il est désactivé par défaut (voir ci-dessous).

## Ce que le router vérifie vraiment

**Rien ne vérifie qu'une entrée du journal est courte, ni qu'elle porte son lien.** Ce point repose sur Claude, qui suit la consigne.

Deux mécanismes touchent au journal, sans contrôler la règle :

- Un **hook**, c'est-à-dire un petit programme que Claude Code lance tout seul à des moments précis, nommé `session-auto-journal`. Il écrit lui-même une ligne mince dans le journal et un fichier brut dans `Sessions/` à la fin de la session. Il est **au choix et désactivé par défaut** : vous l'activez projet par projet, dans le panneau des vaults.
- La commande `/obsidian-router:wiki-lint`, lancée à la demande, signale les dates en désordre ou en double dans le journal. Elle ne mesure pas la longueur des entrées.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **⚙ Conventions** du vault, **Journal court**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `log-discipline` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install log-discipline` ou `/obsidian-router:conventions remove log-discipline`.

Voir aussi : [la liste des conventions](README.md).
