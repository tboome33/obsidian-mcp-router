# tribu-routing — ranger les notes dans le dossier de la personne qui parle

> Avec cette convention, dans un vault partagé par plusieurs personnes, Claude demande d'abord qui parle, puis range les notes personnelles dans le dossier de cette personne et les notes communes dans un dossier collectif.

## Ce que fait la convention, et quand elle s'applique

Cette convention est faite pour un **vault partagé** : un dossier de notes utilisé par une famille ou un petit groupe. Elle suppose que le vault contient un dossier par personne (`wiki/People/<prénom>/`) et un dossier commun (`wiki/Family/`), et que la liste des membres est écrite dans le fichier de conventions du vault.

Au début de la session, avant toute écriture, Claude doit **savoir qui parle**. S'il ne le sait pas, il le demande, une seule fois. Ensuite :

- il limite la session à ce vault, pour éviter d'écrire ailleurs par accident ;
- il règle l'enregistrement automatique sur le mode intermédiaire (voir [`auto-enrichment`](auto-enrichment.md)) ;
- il range ce qui concerne une personne dans son dossier, et ce qui concerne tout le monde dans le dossier commun.

Si la personne n'est pas reconnue, Claude n'enregistre rien sans un accord explicite. Et pour les sujets sensibles, comme la santé, il demande toujours avant d'enregistrer.

Elle ne sert à rien dans un vault utilisé par une seule personne.

## Un exemple concret

**Avant.** Camille dit : « j'ai mal dormi cette semaine ». La note est rangée à la racine du wiki, mélangée aux notes de tout le monde.

**Après.** Claude a demandé « qui parle ? » en début de session. La note va dans `wiki/People/Camille/`. Plus tard, Camille dit : « on part en Italie en août ». Cette note-là va dans `wiki/Family/`, parce qu'elle concerne tout le monde.

## Avantages

- Les notes de chacun restent regroupées, faciles à retrouver.
- Le commun et le personnel ne se mélangent pas.
- La question « qui parle ? » n'est posée qu'une fois par session.

## Inconvénients

- Une question de plus au début de chaque session.
- Si quelqu'un d'autre prend le clavier en cours de route, il doit le dire ; sinon ses notes vont dans le mauvais dossier.
- La convention change le mode d'enregistrement automatique de la session, même si vous en aviez choisi un autre.

## Limites

- **Ce n'est pas de la confidentialité.** La convention parle d'un espace « privé », mais le dossier d'une personne est simplement un dossier : toute personne qui ouvre le vault peut le lire. La convention organise le rangement, elle ne protège rien.
- **L'identité est déclarée, pas vérifiée.** Dire « c'est Camille » suffit ; il n'y a ni mot de passe ni contrôle.
- Décider si une note est personnelle ou commune est une appréciation de Claude, qui peut se tromper.

## Ce que le router vérifie vraiment

Le router fournit deux outils que la convention utilise :

- le **verrou de vault**, qui limite la session à un seul vault. Il agit au niveau du vault entier : il n'empêche pas d'écrire dans le dossier d'une autre personne du même vault ;
- le **réglage du mode** d'enregistrement automatique, que le router retient et communique.

Une procédure d'accompagnement, `who-is-speaking`, guide Claude pour poser la question et enchaîner ces deux réglages.

**Le router ne vérifie rien d'autre** : ni qui parle, ni que la note va dans le bon dossier, ni que Claude a demandé votre accord avant d'enregistrer un sujet sensible. Tout cela repose sur Claude, qui suit la consigne.

## Installer ou retirer

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `tribu-routing` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install tribu-routing` ou `/obsidian-router:conventions remove tribu-routing`.

Installer la convention ne crée ni les dossiers ni la liste des membres : ils doivent exister dans le vault.

Voir aussi : [la liste des conventions](README.md).
