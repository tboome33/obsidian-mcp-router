# Résumé en tête de page (`page-summary`) — un court résumé en haut de chaque page, toujours

🇬🇧 [Read this page in English](page-summary.en.md)

> Chaque page du wiki commence par un court résumé : ce qu'elle conclut, et ce qu'on y trouve. C'est la seule convention qui ne se choisit pas : elle vaut dans tous les vaults.

**La version 0.141.1 du router et les précédentes n'ont pas cette règle.** Cette page décrit la version qui suit.

## Ce que fait la convention, et quand elle s'applique

Un vault a deux sortes de lecteurs : des personnes et des agents. Le résumé sert aux deux. Vous savez tout de suite ce que contient la page. L'assistant, lui, sait s'il doit la lire en entier.

Le résumé tient en **deux à quatre phrases simples**, juste sous le titre et avant la première section. Il s'écrit pour quelqu'un qui n'a rien lu d'autre. Dans une page à plusieurs langues, il ouvre la section de chaque langue.

La règle concerne toutes les pages rangées dans `wiki/`. Les fichiers qui servent à naviguer ou à tenir le journal (`index.md`, `catalog.md`, `journal.md`, `log.md`, `hot.md`, `overview.md`), les fichiers de consignes `CLAUDE.md` et les dessins Excalidraw n'en ont pas besoin.

### Ne pas confondre avec la description

La [description des pages](description-frontmatter.md) est **une seule phrase**, rangée dans l'en-tête de la page. Elle est faite pour les index. Le résumé, lui, se lit **sur la page elle-même**. Une page peut porter les deux, si la convention de description est installée.

## Un exemple concret

**Avant.** La page s'ouvre sur « ## Contexte », puis trois paragraphes d'historique. Il faut arriver au milieu pour apprendre ce qui a été décidé.

**Après.**

```markdown
# Base de données de l'application

Nous gardons SQLite pour l'application de bureau. Cette page explique
pourquoi, et dans quel cas il faudra changer.

## Contexte
```

## Avantages

- On comprend une page en quelques secondes, sans la parcourir.
- L'assistant lit moins de texte pour trouver la bonne page.
- Les pages restent agréables à relire pour une personne, et pas seulement utiles à un agent.

## Inconvénients

- Il y a quelques phrases de plus à écrire pour chaque page.
- Quand la page change, le résumé doit changer aussi. Un résumé périmé trompe le lecteur.
- La règle ne se désactive pas, même dans un vault où elle vous paraît inutile.

## Limites

- Le router voit qu'il y a un texte en haut de la page. Il ne sait pas si ce texte est un bon résumé, ni s'il est encore juste.
- Une page sans section compte comme son propre résumé, si elle contient au moins une phrase de texte.
- Vos anciennes pages ne sont pas réécrites en masse. Chacune reçoit son résumé le jour où elle est modifiée.

## Ce que le router vérifie vraiment

- **Avant l'écriture.** Le router rappelle la règle à l'assistant, avec les autres règles du vault.
- **À l'écriture.** Quand l'assistant vient d'écrire ou de modifier une page, le router regarde si elle commence par un texte. S'il n'y en a pas, il le signale dans sa réponse. C'est un avertissement, pas un refus : la page est écrite quand même, à l'assistant d'ajouter le résumé. Une liste, un tableau, une image ou une ligne de liens ne comptent pas comme un résumé.

Un simple ajout en fin de page n'est pas contrôlé, sauf s'il crée la page. Quand un seul appel écrit plus de dix pages, seules les dix premières le sont ; la réponse nomme les autres.

## Installer ou retirer

Il n'y a rien à installer ni à retirer. La règle vient du router, et non du fichier de conventions du vault.

**Dans « Gestion de la mémoire »**, bouton **⚙ Conventions** du vault, elle est la première de la liste. Elle porte la mention **Toujours activé**, avec un cadenas à la place de l'interrupteur.

Voir aussi : [la liste des conventions](README.md).
