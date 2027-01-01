# Description des pages (`description-frontmatter`) — une phrase qui dit ce qu'on apprend dans la page

🇬🇧 [Read this page in English](description-frontmatter.en.md)

> Avec cette convention, chaque page du wiki porte une phrase de description, rangée dans son en-tête, qui dit ce que le lecteur apprend en l'ouvrant.

## Ce que fait la convention, et quand elle s'applique

Chaque note peut commencer par un **frontmatter** : un petit bloc de réglages, placé tout en haut du fichier entre deux lignes de tirets, que les outils lisent sans afficher. Cette convention demande d'y mettre un champ `description` : **une seule phrase**, dans la langue principale du vault, sans mise en forme.

La phrase doit dire ce que la page **est ou conclut**, pas seulement son sujet. Elle sert aux index du wiki : chaque dossier a une page d'index qui liste ses pages, avec leur description à côté du titre.

La convention s'applique à toutes les pages du wiki. Elle explique **comment écrire** la phrase ; l'exigence d'avoir une description existe, elle, même quand la convention n'est pas installée.

## Un exemple concret

**Avant.**

```yaml
description: "Recherche"
```

Dans l'index, la ligne répète le titre et n'apprend rien.

**Après.**

```yaml
description: "Décision : la recherche classe les pages avec BM25 plutôt qu'avec des embeddings, parce que c'est plus rapide et suffisant à notre taille."
```

Le lecteur sait, depuis l'index, ce qui a été décidé et pourquoi.

## Avantages

- Les index deviennent une vraie carte : on choisit la bonne page sans les ouvrir toutes.
- La phrase est écrite par quelqu'un qui connaît la page, jamais fabriquée par une machine.
- Les rappels automatiques de décisions et les exports s'appuient sur la même phrase.

## Inconvénients

- Une phrase de plus à écrire, et à tenir à jour quand la page change.
- Une bonne phrase demande un effort : « ce que la page conclut » est plus dur à écrire que « de quoi elle parle ».

## Limites

- Rien ne juge la **qualité** de la phrase. Une description vide de sens (« Note sur la recherche ») passe tous les contrôles.
- Les index ne couvrent que les pages rangées dans le dossier `wiki/`.
- La convention annonce que l'outil qui régénère les index liste les pages sans description. Dans le code actuel, cet outil ne renvoie pas cette liste ; c'est le lint, décrit ci-dessous, qui la donne.

## Ce que le router vérifie vraiment

- **À l'écriture, pour les pages de décision seulement.** Quand Claude écrit une page de type décision sans description, la réponse du router contient un avertissement. La page est quand même écrite : c'est un signalement, pas un refus. Pour les autres types de page, il n'y a pas d'avertissement à l'écriture. Un simple ajout en fin de page n'est pas contrôlé, et un appel qui écrit plus de dix pages n'est contrôlé que sur les dix premières.
- **À la demande, pour toutes les pages.** La commande `/obsidian-router:wiki-lint` (une vérification d'ensemble du wiki) liste les pages sans description. C'est une procédure que Claude suit quand vous la lancez. Elle refuse volontairement de remplir la phrase à votre place.

En dehors de ces deux cas, écrire la description repose sur Claude, qui suit la consigne.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **⚙ Conventions** du vault, **Description des pages**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `description-frontmatter` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install description-frontmatter` ou `/obsidian-router:conventions remove description-frontmatter`.

Retirer la convention retire le guide d'écriture. Les contrôles ci-dessus continuent de signaler les pages sans description.

Voir aussi : [la liste des conventions](README.md).
