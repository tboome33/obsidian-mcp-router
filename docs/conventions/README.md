# Les conventions du router

🇬🇧 [Read this page in English](README.en.md)

> Cette page liste les conventions du router : quatorze que vous choisissez pour chaque vault, et une qui vaut toujours, à partir de la version qui suit la 0.141.1. Chacune a une ligne et un lien vers sa fiche détaillée.

## Une convention, c'est quoi ?

Un **vault** est un dossier de notes ouvert dans Obsidian. Chaque vault peut contenir un **fichier de conventions**, nommé `CLAUDE.md`, que Claude lit au début de chaque session. Une **convention** est une section de ce fichier : un paragraphe de consignes qui dit à Claude comment écrire, ranger ou vérifier les notes de ce vault.

Installer une convention, c'est donc ajouter sa section au fichier. La retirer, c'est enlever cette section. Aucune note du vault n'est touchée. Un retrait laisse en plus un fichier dans le vault : la copie de sauvegarde du fichier de conventions, décrite plus bas.

**Une convention est une consigne, pas un verrou.** Claude la suit parce qu'il la lit, comme une personne suit une règle de la maison. Pour certaines conventions, le router ajoute un contrôle réel : un avertissement au moment de l'écriture, un rappel automatique, ou une vérification à la demande. Pour d'autres, il n'y a aucun contrôle. Chaque fiche dit lequel des deux cas s'applique, dans la section « Ce que le router vérifie vraiment ».

## Les conventions, une par ligne

Toutes se choisissent, sauf une : « Résumé en tête de page » vaut dans tous les vaults, sans rien installer. La version 0.141.1 et les précédentes ne l'ont pas.

| Convention | Ce qu'elle fait, en une ligne |
|---|---|
| [Enrichir le wiki](auto-enrichment.md) (`auto-enrichment`) | Claude propose d'enregistrer dans le wiki ce qui vaut d'être gardé d'une conversation, selon le mode choisi. |
| [Preuves des affirmations](claim-citations.md) (`claim-citations`) | Une affirmation tirée d'une source longue indique les lignes de la source qui la justifient. |
| [Vérifier le vault au départ](default-vault-health-check.md) (`default-vault-health-check`) | Au début d'une session, Claude vérifie que le vault répond ; sinon il le dit, avec un lien pour l'ouvrir. |
| [Description des pages](description-frontmatter.md) (`description-frontmatter`) | Chaque page porte une phrase « description » qui dit ce qu'on y apprend. |
| [Rangement familial](family-routing.md) (`family-routing`) | Pour un vault partagé en famille : chaque note va dans le dossier de la personne qu'elle concerne, et rien de sensible n'est écrit sans un oui. |
| [Titres en ordre](heading-hierarchy.md) (`heading-hierarchy`) | Chaque page a un seul grand titre, puis des sections et sous-sections dans l'ordre. |
| [Langues](languages.md) (`languages`) | Déclare les langues du vault ; la première est la langue principale des pages. |
| [Journal court](log-discipline.md) (`log-discipline`) | Le journal reste un index d'une ligne par étape ; le détail va dans un fichier par session. |
| [Résumé en tête de page](page-summary.md) (`page-summary`) | **Toujours active** (après la 0.141.1). Chaque page commence par un court résumé, pour les personnes comme pour les agents. |
| [Chemins sans confusion](path-disambiguation.md) (`path-disambiguation`) | Empêche de mélanger le chemin du projet et celui du vault quand les deux dossiers portent le même nom. |
| [Suivi des prompts](prompt-status.md) (`prompt-status`) | Une page de type « prompt » (un ordre de travail) porte un statut qui dit où en est son exécution. |
| [Roadmaps à jour](roadmap-discipline.md) (`roadmap-discipline`) | Les roadmaps du vault ont une forme fixe, et leurs cases sont cochées dès que le travail est livré. |
| [Sources des pages](source-type.md) (`source-type`) | Chaque page dit d'où vient son contenu : cité d'une source, déduit d'elle, ou rédigé par Claude. |
| [Validité dans le temps](temporal-validity.md) (`temporal-validity`) | Une page peut dire de quand à quand elle s'applique (un taux, une règle, un contrat). |
| [Chercher avant de répondre](wiki-query-first.md) (`wiki-query-first`) | Claude cherche dans le wiki avant de répondre à une question de fond. |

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

Il y a deux façons de faire, et elles donnent le même résultat. Une troisième arrive avec le nouveau panneau.

**Depuis « Gestion de la mémoire ».** C'est le nouveau panneau, absent de la version 0.141.1 et des précédentes. Le bouton **⚙ Conventions** d'un vault y montre une fiche par convention, avec une aide, et un interrupteur pour celles qui se choisissent. Si vous ne l'avez pas encore, utilisez l'une des deux façons ci-dessous.

**Depuis le panneau des vaults.** Ouvrez l'onglet **Configuration**, section **Conventions**. Chaque convention a une case : cochez-la pour installer, décochez-la pour retirer. Rien n'est écrit tant que vous n'avez pas cliqué sur **Enregistrer** ; **Annuler** abandonne vos changements.

**Depuis la conversation.** Tapez `/obsidian-router:conventions install <nom>` pour installer, ou `/obsidian-router:conventions remove <nom>` pour retirer. Dans ce cas, Claude vous montre d'abord le texte exact qui va partir.

Un cas particulier : la convention `languages` a besoin d'une valeur (la liste des langues du vault). L'onglet **Configuration** ne la demande pas, donc dans un vault existant elle s'installe depuis la conversation. Le formulaire de création d'un vault, lui, demande cette valeur. Une fois installée, elle se retire depuis l'onglet **Configuration** comme les autres.

### Ce qui se passe pendant un retrait

Les deux façons passent par le même outil du router, qui fait les choses dans cet ordre :

1. Il lit le fichier de conventions et repère la section à retirer. Si la section est présente deux fois, ou si l'endroit où elle finit n'est pas sûr, il refuse et n'écrit rien (voir plus bas).
2. Il calcule le fichier sans la section et vérifie, sans rien écrire encore, que seule cette section disparaît.
3. Il écrit une **copie de sauvegarde** du fichier entier, à côté de lui, puis la relit pour vérifier qu'elle est identique. Son nom ressemble à `CLAUDE.md.bak-conventions-2026-12-16-143005-3f9a1c0e` : la date, l'heure, puis huit caractères tirés au hasard. Deux retraits faits dans la même seconde ont ainsi très peu de chances de viser le même nom ; ce n'est pas une garantie absolue. Si le nom est déjà pris, le router ne l'écrase pas : il en tire un autre. Cette copie n'est jamais effacée automatiquement.
4. Il écrit le fichier sans la section, à une condition : que le fichier n'ait pas changé depuis l'étape 1.
5. Il relit le fichier et confirme que la section est partie.

**Si la copie de sauvegarde ne peut pas être confirmée, le fichier de conventions n'est pas modifié.** Il peut en revanche rester dans le vault une copie incomplète ou non vérifiée : le message d'erreur dit si c'est le cas, et sous quel nom.

**Un retrait a besoin du plugin Obsidian du router** (`obsidian-mcp-router-bridge`, version 0.7.0 ou plus récente), actif dans le vault. C'est lui qui fait l'étape 4 en un seul geste, à l'intérieur d'Obsidian : « écris seulement si le fichier est encore celui que j'ai lu ». Sans lui, le router devrait relire puis écrire en deux temps, et une modification arrivée entre les deux serait écrasée : il refuse donc le retrait. Le fichier n'est alors pas modifié, et la copie de sauvegarde reste. L'installation, elle, ne demande pas ce plugin.

Cette protection a une limite : elle vaut entre les écritures du router. Si vous êtes en train de taper dans ce même fichier dans Obsidian à l'instant précis du retrait, votre frappe peut encore être perdue. La copie de sauvegarde contient le fichier tel que le router l'a lu, pas ce que vous avez tapé après.

**Si le router dit que la fin de la section est « en doute ».** Cela arrive quand la section contient un bloc de code dont la ligne d'ouverture ou de fermeture est décalée par des espaces. Le router lit alors le fichier de deux façons, et les deux lectures ne placent pas la fin de la section au même endroit. Il refuse de couper plutôt que d'emporter la section suivante ou de laisser un morceau de la convention. Le message nomme les lignes concernées. Remettez la ligne de fermeture du bloc au début de sa ligne, ou retirez la section à la main dans Obsidian.

**Attention si vous avez modifié une section à la main.** Retirer une convention enlève toute sa section, y compris ce que vous y avez ajouté. La copie de sauvegarde est là pour ça : elle contient le fichier tel qu'il était juste avant.
