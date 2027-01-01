# Hiérarchie des titres (`heading-hierarchy`) — un plan lisible dans chaque page

🇬🇧 [Read this page in English](heading-hierarchy.en.md)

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

- **À l'écriture, pour les pages de décision seulement.** Le router contrôle la page que Claude vient d'écrire et signale, dans sa réponse : un statut absent ou hors de la liste, un périmètre absent, une section « Contexte », « Décision » ou « Conséquences » manquante, une section « Alternatives envisagées » manquante. Ce sont des avertissements : la page est écrite quand même, à Claude de la corriger ensuite.
- **À la demande.** La commande `/obsidian-router:wiki-lint` contrôle les pages de décision du wiki, mais **sur une partie seulement de ces règles** : le statut, le périmètre et les liens entre décisions. Elle ne contrôle **pas** la présence des sections « Contexte », « Décision » et « Conséquences » : ces trois-là ne sont vérifiées qu'au moment de l'écriture.

**La section « Alternatives envisagées » n'est contrôlée que dans deux conditions réunies.** La page doit être un verdict (type `decision` ou `adr`) : une page de type `decision-input`, qui prépare une décision, n'est pas concernée. Et le contrôle doit avoir reçu le texte de la page : quand le lint ne lit que les champs d'en-tête des pages, il ne dit rien de cette section. Un lint sans remarque ne prouve donc pas que la section existe.

Le contrôle à l'écriture a aussi ses limites :

- **Selon l'écriture.** Quand Claude crée ou remplace une page seule, le router contrôle le texte que Claude lui a envoyé, sans relire le vault. Quand Claude modifie un passage ou les champs d'en-tête, ou fait une écriture groupée, le router relit la page dans le vault. Un simple **ajout en fin de page** n'est pas contrôlé.
- **Dix pages par appel.** Quand un seul appel écrit plus de dix pages, seules les dix premières sont contrôlées. La réponse nomme les autres.
- **Cinq secondes en tout.** Le router se donne cinq secondes pour l'ensemble du contrôle d'un appel. Passé ce délai, les pages déjà contrôlées gardent leur résultat ; celles qui n'ont pas pu être relues sont nommées dans la réponse comme « non contrôlées ».

**Pour tout le reste, le router ne vérifie rien** : le H1 unique, les niveaux sautés, la règle des 200 mots et les sections des autres types de page reposent sur Claude, qui suit la consigne.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **Conventions** du vault, **Hiérarchie des titres**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `heading-hierarchy` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install heading-hierarchy` ou `/obsidian-router:conventions remove heading-hierarchy`.

Les avertissements sur les pages de décision ne dépendent pas de l'installation : ils restent actifs après un retrait.

Voir aussi : [la liste des conventions](README.md).
