# Les conventions du router

> Cette page liste les quatorze conventions que le router sait installer dans un vault, avec une ligne par convention et un lien vers sa fiche détaillée.

## Une convention, c'est quoi ?

Un **vault** est un dossier de notes ouvert dans Obsidian. Chaque vault peut contenir un **fichier de conventions**, nommé `CLAUDE.md`, que Claude lit au début de chaque session. Une **convention** est une section de ce fichier : un paragraphe de consignes qui dit à Claude comment écrire, ranger ou vérifier les notes de ce vault.

Installer une convention, c'est donc ajouter sa section au fichier. La retirer, c'est enlever cette section. Rien d'autre ne change dans le vault.

**Une convention est une consigne, pas un verrou.** Claude la suit parce qu'il la lit, comme une personne suit une règle de la maison. Pour certaines conventions, le router ajoute un contrôle réel : un avertissement au moment de l'écriture, un rappel automatique, ou une vérification à la demande. Pour d'autres, il n'y a aucun contrôle. Chaque fiche dit lequel des deux cas s'applique, dans la section « Ce que le router vérifie vraiment ».

## Les quatorze conventions

| Convention | Ce qu'elle fait, en une ligne |
|---|---|
| [`auto-enrichment`](auto-enrichment.md) | Claude propose d'enregistrer dans le wiki ce qui vaut d'être gardé d'une conversation, selon le mode choisi. |
| [`claim-citations`](claim-citations.md) | Une affirmation tirée d'une source longue indique les lignes de la source qui la justifient. |
| [`default-vault-health-check`](default-vault-health-check.md) | Au début d'une session, Claude vérifie que le vault répond ; sinon il le dit, avec un lien pour l'ouvrir. |
| [`description-frontmatter`](description-frontmatter.md) | Chaque page porte une phrase « description » qui dit ce qu'on y apprend. |
| [`heading-hierarchy`](heading-hierarchy.md) | Chaque page a un seul grand titre, puis des sections et sous-sections dans l'ordre. |
| [`languages`](languages.md) | Déclare les langues du vault ; la première est la langue principale des pages. |
| [`log-discipline`](log-discipline.md) | Le journal reste un index d'une ligne par étape ; le détail va dans un fichier par session. |
| [`path-disambiguation`](path-disambiguation.md) | Empêche de mélanger le chemin du projet et celui du vault quand les deux dossiers portent le même nom. |
| [`prompt-status`](prompt-status.md) | Une page de type « prompt » (un ordre de travail) porte un statut qui dit où en est son exécution. |
| [`roadmap-discipline`](roadmap-discipline.md) | Les roadmaps du vault ont une forme fixe, et leurs cases sont cochées dès que le travail est livré. |
| [`source-type`](source-type.md) | Chaque page dit d'où vient son contenu : cité d'une source, déduit d'elle, ou rédigé par Claude. |
| [`temporal-validity`](temporal-validity.md) | Une page peut dire de quand à quand elle s'applique (un taux, une règle, un contrat). |
| [`tribu-routing`](tribu-routing.md) | Pour un vault partagé en famille : les notes vont dans le dossier de la personne qui parle. |
| [`wiki-query-first`](wiki-query-first.md) | Claude cherche dans le wiki avant de répondre à une question de fond. |

## Comment chaque fiche est construite

Toutes les fiches suivent le même plan, pour que vous retrouviez la même information au même endroit :

1. ce que fait la convention, et quand elle s'applique ;
2. un exemple concret, avant et après ;
3. ses avantages ;
4. ses inconvénients ;
5. ses limites ;
6. ce que le router vérifie vraiment ;
7. comment l'installer ou la retirer.

## Installer ou retirer une convention

Il y a deux façons de faire, et elles donnent le même résultat.

**Depuis le panneau des vaults.** Ouvrez l'onglet **Configuration**, section **Conventions**. Chaque convention a une case : cochez-la pour installer, décochez-la pour retirer. Rien n'est écrit tant que vous n'avez pas cliqué sur **Enregistrer** ; **Annuler** abandonne vos changements. Avant de retirer quoi que ce soit, le router fait une copie de sauvegarde du fichier de conventions, rangée à côté de lui sous un nom du type `CLAUDE.md.bak-conventions-2026-12-16-143005`. Si cette copie ne peut pas être écrite, rien n'est retiré.

**Depuis la conversation.** Tapez `/obsidian-router:conventions install <nom>` pour installer, ou `/obsidian-router:conventions remove <nom>` pour retirer. Dans ce cas, Claude vous montre d'abord le texte exact qui va partir, puis fait la même sauvegarde.

Un cas particulier : la convention `languages` a besoin d'une valeur (la liste des langues du vault). Le panneau ne peut pas la demander, donc elle s'installe depuis la conversation. Une fois installée, elle se retire depuis le panneau comme les autres.

**Attention si vous avez modifié une section à la main.** Retirer une convention enlève toute sa section, y compris ce que vous y avez ajouté. La copie de sauvegarde est là pour ça : elle contient le fichier tel qu'il était juste avant.
