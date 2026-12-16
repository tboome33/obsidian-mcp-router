# heading-hierarchy — un plan lisible dans chaque page

> Avec cette convention, chaque page a un seul grand titre, puis des sections et des sous-sections dans l'ordre, et les pages de décision portent en plus des champs obligatoires.

## Ce que fait la convention, et quand elle s'applique

Dans une note, les titres ont des niveaux : le **H1** est le grand titre de la page (une ligne qui commence par `#`), les **H2** sont les sections (`##`), les **H3** les sous-sections (`###`). Obsidian s'en sert pour afficher le plan de la note et y naviguer.

La convention pose quatre règles pour toutes les pages : un seul H1, en haut ; des H2 pour découper le corps ; jamais de niveau sauté (pas de H3 sans H2 au-dessus) ; et au moins deux H2 dès que la note dépasse environ 200 mots.

Elle fixe aussi des sections minimales **par type de page** : une page de décision a « Contexte », « Décision », « Conséquences » et « Alternatives envisagées » ; une page de procédure a « Prérequis », « Étapes », « Pièges ».

Enfin, pour les pages de décision, elle rend certains champs de l'en-tête obligatoires, dont un **statut** (proposée, acceptée, remplacée ou rejetée) et un **périmètre** (à quoi la décision s'applique).

## Un exemple concret

**Avant.** Une note d'une page entière, sans aucun titre, qui dit quelque part au milieu : « on utilise SQLite ».

**Après.**

```markdown
# Base de données : SQLite

## Contexte
## Décision
## Conséquences
## Alternatives envisagées
```

Avec, dans l'en-tête, `status: proposed` et `scope: application de bureau`. On voit le plan d'un coup d'œil, et la section « Alternatives envisagées » explique pourquoi PostgreSQL a été écarté.

## Avantages

- Le plan de la note s'affiche dans Obsidian ; une longue page se parcourt vite.
- Les pages d'un même type se ressemblent : on sait où chercher.
- Une décision garde la trace de ce qui a été écarté, et pas seulement de ce qui a été retenu.

## Inconvénients

- Une petite note peut se retrouver découpée en sections presque vides.
- Les sections obligatoires par type demandent de connaître la liste.
- La section est longue à lire pour Claude.

## Limites

- Dans un vault à plusieurs langues, la convention [`languages`](languages.md) utilise déjà les H2 pour séparer les langues. Les deux règles se croisent, et rien ne dit laquelle passe avant l'autre.
- Les noms de sections attendus sont reconnus en français et en anglais, pas dans d'autres langues.
- La présence d'une section ne dit rien de son contenu : une section « Alternatives envisagées » peut tenir en trois mots.

## Ce que le router vérifie vraiment

- **À l'écriture, pour les pages de décision seulement.** Le router relit la page que Claude vient d'écrire et signale, dans sa réponse : un statut absent ou hors de la liste, un périmètre absent, une section « Contexte », « Décision » ou « Conséquences » manquante, une section « Alternatives envisagées » manquante. Ce sont des avertissements : la page est écrite quand même, à Claude de la corriger ensuite.
- **À la demande.** La commande `/obsidian-router:wiki-lint` contrôle toutes les pages de décision du wiki, mais **sur une partie seulement de ces règles** : le statut, le périmètre, la section « Alternatives envisagées » (absente ou vide) et les liens entre décisions. Elle ne contrôle **pas** la présence des sections « Contexte », « Décision » et « Conséquences » : ces trois-là ne sont vérifiées qu'au moment de l'écriture.

Le contrôle à l'écriture a trois trous qu'il faut connaître :

- un simple **ajout en fin de page** n'est pas relu : il ne peut retirer ni un champ ni une section ;
- quand un seul appel écrit beaucoup de pages, seules les **dix premières** sont relues, et la réponse dit combien ne l'ont pas été ;
- si le vault met plus de cinq secondes à répondre, le contrôle est abandonné, et la réponse le dit.

**Pour tout le reste, le router ne vérifie rien** : le H1 unique, les niveaux sautés, la règle des 200 mots et les sections des autres types de page reposent sur Claude, qui suit la consigne.

## Installer ou retirer

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `heading-hierarchy` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install heading-hierarchy` ou `/obsidian-router:conventions remove heading-hierarchy`.

Les avertissements sur les pages de décision ne dépendent pas de l'installation : ils restent actifs après un retrait.

Voir aussi : [la liste des conventions](README.md).
