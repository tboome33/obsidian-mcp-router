# family-routing — un seul vault pour la famille, un dossier par personne, rien de privé

> Avec cette convention, dans un vault partagé par toute une famille, Claude range chaque note dans le dossier de la personne qu'elle concerne, met le commun dans un dossier commun, et n'écrit rien de sensible sans un « oui » clair de la personne concernée, puisque tout le monde peut tout lire.

## Ce que fait la convention, et quand elle s'applique

Cette convention est faite pour **un seul vault partagé par toute une famille**, ou par un petit groupe. Elle suppose que le vault contient un dossier par personne (`wiki/People/<prénom>/`), un dossier commun (`wiki/Family/`), et une section **Members** dans son fichier de conventions, qui donne pour chaque personne le nom de son dossier et les autres noms qu'on lui donne (surnoms, diminutifs).

Elle a deux rôles, et seulement deux :

- **décider où va une note**, une fois que quelqu'un a décidé de l'enregistrer ;
- **empêcher que Claude écrive une information sensible sans l'accord de la personne concernée**, parce que dans ce vault tout le monde peut tout lire.

Elle ne décide pas *s'il faut* enregistrer : c'est le rôle de la convention [`auto-enrichment`](auto-enrichment.md) et du mode d'enregistrement choisi.

Concrètement, Claude :

1. s'assure de savoir **qui parle** avant chaque enregistrement, qu'il le propose, qu'on le lui demande ou que le mode d'enregistrement le fasse seul ; sinon il le demande, dans la langue de la conversation, et compare la réponse à la section Members. S'il ne reconnaît pas le prénom, il redemande sans proposer de noms ;
2. range chaque note **selon la personne dont elle parle**, pas selon la personne qui parle : « mon fils a de la fièvre » concerne le fils ;
3. met dans `wiki/Family/` ce qui est vraiment destiné à tout le monde : un voyage, un calendrier commun, une décision prise ensemble ;
4. garde la place habituelle d'une note, mais sous le bon dossier : une décision personnelle va dans `wiki/People/<prénom>/decisions/`, une décision de famille dans `wiki/Family/decisions/` ;
5. demande quel dossier choisir quand il hésite ;
6. n'écrit aucun détail personnel dans les fichiers communs des autres conventions : la ligne du journal dit seulement qu'une note a été rangée, sans dossier, sans nom, sans sujet.

Elle ne sert à rien dans un vault utilisé par une seule personne. Elle remplace l'ancienne convention `tribu-routing`, retirée parce qu'elle présentait le dossier d'une personne comme privé et changeait d'office le mode d'enregistrement.

## Un exemple concret

**Avant.** Camille dit : « j'ai mal dormi, et mon fils a rendez-vous chez le dentiste jeudi ». Les deux informations sont enregistrées ensemble, à la racine du wiki, sans que personne ait rien demandé.

**Après.** Claude a demandé « qui parle ? » en début de conversation : c'est Camille. Le sommeil de Camille touche à la santé : Claude montre le texte qu'il propose d'écrire dans `wiki/People/Camille/`, rappelle que toute la famille pourra le lire, et attend un « oui ». Pour le fils, Camille ne peut pas dire oui à sa place : rien n'est écrit dans le dossier du fils. Claude propose au plus un fait neutre dans le calendrier commun, « occupé jeudi à 16 h », sans le dentiste, montre ce texte, son dossier et qui pourra le lire, et attend un « oui » donné pour ce texte-là.

## Avantages

- Les notes de chacun sont regroupées et faciles à retrouver ; le commun ne se mélange pas au personnel.
- Rien de sensible n'arrive dans l'espace commun par surprise : santé, argent et identifiants passent toujours par un « oui » donné en voyant le texte exact.
- Le mode d'enregistrement choisi n'est jamais modifié par la convention.

## Inconvénients

- Une question de plus au début de la conversation, et quelques questions sur le dossier quand le sujet n'est pas clair.
- Si quelqu'un d'autre prend le clavier sans le dire, ses notes peuvent aller dans le mauvais dossier.
- Une information sensible sur un autre membre attend que ce membre dise oui lui-même, dans une conversation où c'est lui qui parle ; d'ici là, Claude n'en garde au plus qu'un fait neutre dans le calendrier commun, ce qui peut paraître frustrant. Il n'y a pas d'exception, même pour un enfant.

## Limites

- **Rien n'est privé.** Le dossier d'une personne est un dossier ordinaire : tous les membres peuvent le lire, et le router n'enferme personne dans un dossier. Pour des notes vraiment privées, il faut un vault séparé.
- **L'identité est déclarée, pas vérifiée.** Dire un prénom suffit pour être pris pour cette personne.
- Décider de qui parle une note, ou si elle est commune, reste une appréciation de Claude, qui peut se tromper ; c'est pourquoi il demande en cas de doute.
- Si la section Members manque, est illisible, est en double, ou si un nom désigne deux personnes, Claude ne range rien dans les dossiers de personnes.
- **La convention ne règle que les notes que Claude écrit.** Le journal de session du router, s'il n'est pas désactivé, recopie **chaque demande en entier** (secrets masqués, rien d'autre retiré) dans `wiki-meta/Sessions/` du vault lié au dossier de travail, sans rien demander, et ajoute un résumé de deux lignes à `wiki-meta/journal.md` en fin de session. Pour le désactiver, réglez `OBSIDIAN_ROUTER_NO_SESSION_JOURNAL=true` puis **ouvrez une nouvelle session** : le changer en cours de session n'arrête pas le journal de cette session, et ce qui est déjà écrit reste.

## Ce que le router vérifie vraiment

**Rien de cette convention.** Aucun outil et aucun hook ne vérifie qui parle, si une note est dans le bon dossier, ni si un « oui » a été donné. Tout repose sur Claude, qui suit la consigne.

Le router fournit seulement ce que Claude utilise : l'écriture d'une note renvoie le vault et le chemin réellement écrits, que Claude peut comparer au dossier annoncé ; et le **verrou de vault** (`lock_vault`), que Claude peut proposer pour limiter la session à ce vault. Ce verrou agit sur le vault entier : il n'empêche pas d'écrire dans le dossier d'une autre personne.

Un guide d'accompagnement, `who-is-speaking`, aide Claude à poser la question « qui parle ? » et à reconnaître les surnoms.

## Installer ou retirer

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `family-routing` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install family-routing` ou `/obsidian-router:conventions remove family-routing`.

Installer la convention ne crée ni les dossiers ni la section Members : ils doivent exister dans le vault. **Si votre vault contient encore l'ancienne convention `tribu-routing`**, retirez-la : ses consignes (verrou automatique, mode Hybrid imposé, dossiers présentés comme privés) restent actives tant que sa section est dans le fichier, même après l'installation de `family-routing`. Dites « migre tribu-routing » à Claude : il vous montre le texte exact qui part et celui qui arrive, puis, sur votre oui, retire l'ancienne section et ajoute la nouvelle en une seule écriture. Il ne touche ni au verrou ni au mode d'enregistrement en place : changez-les vous-même si vous le souhaitez.

Voir aussi : [la liste des conventions](README.md).
