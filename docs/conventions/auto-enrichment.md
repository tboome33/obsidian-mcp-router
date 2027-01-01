# Enrichir le wiki (`auto-enrichment`) — proposer d'enregistrer ce qui vaut d'être gardé

🇬🇧 [Read this page in English](auto-enrichment.en.md)

> Avec cette convention, Claude repère pendant la conversation ce qui mérite d'être conservé (une décision, une préférence, un résultat) et propose de l'enregistrer dans le wiki, ou l'enregistre lui-même, selon le mode que vous avez choisi.

## Ce que fait la convention, et quand elle s'applique

Sans consigne, Claude n'écrit dans le vault (votre dossier de notes Obsidian) que si vous le lui demandez. Cette convention lui demande d'être attentif à trois moments : quand vous validez quelque chose (« oui, on part là-dessus »), quand une action réussit (un test passe, un fichier est créé), et quand la conversation change de sujet.

Ce qu'il fait à ces moments dépend du **mode**, un réglage à quatre valeurs :

- **Avec confirmation** (`ClaudeAsk`) : Claude propose, vous confirmez toujours. C'est le mode prudent.
- **Hybride** (`Hybrid`) : Claude enregistre seul les éléments sans enjeu, et demande pour le reste.
- **Écriture automatique** (`FullAuto`) : Claude enregistre presque tout seul, avec quelques garde-fous. Ce mode se règle pour tout l'ordinateur ; le panneau ne le propose pas.
- **Désactivé** (`off`) : aucune proposition ; seules vos demandes explicites comptent.

Ces noms sont ceux du nouveau panneau. Dans la version 0.141.1, « Avec confirmation » s'affiche **Demander**, et l'écriture automatique n'apparaît que sous son nom `FullAuto`.

La convention ne s'applique que si la session est liée à ce vault, et tant que vous n'avez pas dit « pas de notes cette fois ».

### Ne pas confondre avec le droit du vault

Le nouveau panneau montre deux réglages qui emploient presque les mêmes mots. Ils répondent à deux questions différentes :

| | Le droit du vault | « Enrichir le wiki » |
|---|---|---|
| La question | L'assistant **peut-il** écrire dans ce vault ? | L'assistant **pense-t-il de lui-même** à noter ce qui compte ? |
| Où le régler | L'icône de droit, sur la tuile du vault | La convention dans **Conventions**, son mode dans les **Paramètres** (la roue crantée), onglet **Ce workspace** |
| Ce qu'il concerne | Tout ce qu'il écrit, même à votre demande | Seulement ce qu'il propose de lui-même |

**Le droit passe toujours avant.** C'est la porte du vault : fermée, rien n'entre. La convention, elle, dit si l'assistant pense à apporter quelque chose.

- Vault en **lecture seule**, convention activée : rien n'est écrit.
- Droit **écriture sur accord**, mode **écriture automatique** : l'assistant pense seul à noter, mais demande votre oui avant d'écrire.
- Droit **écriture automatique**, mode **écriture sur accord** : il pourrait écrire seul, mais il vous propose d'abord ce qu'il a repéré de lui-même.
- Droit **écriture automatique**, convention désactivée : il écrit quand vous le demandez, et ne propose rien.

Le panneau ne propose pas le mode **écriture automatique** : demandez-le dans la discussion, il vaut pour cette session.

## Un exemple concret

**Avant.** Vous décidez avec Claude de garder SQLite plutôt que PostgreSQL. La conversation continue, la session se ferme. Un mois plus tard, personne ne retrouve pourquoi ce choix a été fait.

**Après, en mode `Hybrid`.** Au moment où vous dites « OK, on garde SQLite », Claude note discrètement l'élément en fin de réponse. Quand le sujet change, il vous présente un court récapitulatif : le fait « le build passe » est enregistré seul, la décision « SQLite plutôt que PostgreSQL » attend votre accord.

## Avantages

- Les décisions sont notées au moment où elles sont prises, pas reconstruites de mémoire plus tard.
- Vous choisissez le niveau d'autonomie, et vous pouvez le changer en cours de session.
- Le mode `off` coupe tout d'un mot, sans retirer la convention.

## Inconvénients

- Les propositions interrompent parfois le fil du travail.
- En mode `FullAuto`, le wiki peut se remplir de notes de faible valeur.
- La section est longue : elle occupe de la place dans ce que Claude lit à chaque session.

## Limites

- Ce que Claude juge « digne d'être gardé » ou « sensible » est une appréciation, pas un calcul. Deux sessions peuvent trancher différemment.
- Les garde-fous décrits dans la convention (ne pas proposer trop souvent, limiter le nombre d'enregistrements) sont des consignes : rien ne les compte à la place de Claude.

## Ce que le router vérifie vraiment

Le router fait une seule chose : il **retient le mode** et le communique à Claude. Il refuse aussi qu'un fichier du projet active `FullAuto` tout seul, parce qu'un fichier peut arriver avec un dépôt copié depuis ailleurs.

Tout le reste repose sur Claude. Le router ne filtre pas ce qui est enregistré, ne vérifie pas que Claude a demandé votre accord, et ne limite pas le nombre de notes. Le code le dit lui-même : le changement de comportement se passe dans le raisonnement de Claude, le router se contente de suivre le mode et de l'exposer.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **Conventions** du vault, **Enrichir le wiki**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `auto-enrichment` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install auto-enrichment` ou `/obsidian-router:conventions remove auto-enrichment`.

Pour changer seulement le mode, sans toucher à la convention : `/obsidian-router:auto-mode <mode>`.

Voir aussi : [la liste des conventions](README.md).
