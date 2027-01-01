# Suivi des prompts (`prompt-status`) — dire où en est un ordre de travail

🇬🇧 [Read this page in English](prompt-status.en.md)

> Avec cette convention, une page de type « prompt » porte un statut qui dit si l'ordre de travail est en cours d'écriture, prêt, en cours d'exécution, exécuté ou abandonné.

## Ce que fait la convention, et quand elle s'applique

Dans un vault, une **page de type prompt** est un **ordre de travail** : un texte complet, écrit pour être collé dans une nouvelle session de Claude qui l'exécutera. Ce n'est pas une proposition à accepter ou à refuser.

La convention demande à chacune de ces pages de porter, dans son en-tête (le **frontmatter**, le bloc de réglages placé en haut du fichier), un champ `status` avec l'une de ces cinq valeurs :

| Valeur | Ce que ça veut dire | Ce qu'il faut faire |
|---|---|---|
| `draft` | L'ordre est encore en cours d'écriture. | Ne pas l'exécuter. |
| `ready` | L'ordre est fini et peut être lancé. | C'est le seul état qui invite à l'exécuter. |
| `in-progress` | Une session l'exécute en ce moment. | Ne pas en lancer une seconde. |
| `executed` | Il a été exécuté et livré. | Le lire pour l'historique, ne pas le relancer. |
| `abandoned` | Il ne sera pas exécuté. | Le lire pour comprendre pourquoi. |

Le statut décrit **l'exécution**, pas la rédaction. Une page exécutée ou abandonnée est gardée, avec une courte note qui dit ce qui s'est passé.

La convention ne s'applique qu'aux pages de type prompt.

## Un exemple concret

**Avant.** Une page « Migrer les notes vers le nouveau format » sans statut. Trois semaines plus tard, une nouvelle session la trouve, la croit à faire, et relance une migration déjà livrée.

**Après.** La page porte `status: executed`, et une note en haut : « Exécuté le 2 décembre, voir le compte rendu de session ». La nouvelle session lit le résultat au lieu de refaire le travail.

## Avantages

- Un travail déjà livré n'est pas refait par erreur.
- Deux sessions évitent de lancer le même ordre en même temps.
- L'historique est conservé : on sait ce qui a été fait, et pourquoi quelque chose a été abandonné.

## Inconvénients

- Le statut doit être mis à jour à trois moments : avant de commencer, à la fin, et en cas d'abandon. Un oubli suffit à le rendre faux.
- Les pages fermées restent dans le wiki et dans les résultats de recherche.

## Limites

- **Un statut n'est pas un verrou.** Si deux sessions lisent `ready` au même instant, rien ne les empêche de démarrer toutes les deux.
- La convention ne dit pas quoi faire d'une session interrompue en plein travail, qui laisse la page en `in-progress`.
- Le statut dit que l'ordre a été exécuté, pas que le résultat est bon.

## Ce que le router vérifie vraiment

Un contrôle existe **à la demande** seulement. La commande `/obsidian-router:wiki-lint` (une vérification d'ensemble du wiki) contient une étape, nommée *Check P*, qui signale une page de type prompt sans statut, ou avec une valeur hors des cinq. Quand la valeur est une ancienne écriture connue, elle propose le remplacement. Ce sont des avertissements.

Ce contrôle vérifie la **valeur**, rien d'autre. Il ne vérifie ni le passage d'un statut à l'autre, ni qu'un ordre marqué « exécuté » a vraiment été livré, ni la présence de la note de résultat.

**Rien n'est contrôlé au moment de l'écriture**, et rien n'empêche une session d'exécuter une page qui n'est pas `ready`. Lire le statut avant d'agir, et le mettre à jour, repose sur Claude, qui suit la consigne.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **⚙ Conventions** du vault, **Suivi des prompts**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `prompt-status` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install prompt-status` ou `/obsidian-router:conventions remove prompt-status`.

Voir aussi : [la liste des conventions](README.md).
