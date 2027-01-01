# Citer les passages sources (`claim-citations`) — dire quelles lignes de la source justifient une affirmation

🇬🇧 [Read this page in English](claim-citations.en.md)

> Avec cette convention, un paragraphe qui s'appuie sur un passage précis d'une source longue se termine par un petit repère qui donne le nom du fichier source et les numéros de lignes concernés.

## Ce que fait la convention, et quand elle s'applique

Quand Claude résume un long document dans le wiki (un article, une transcription, un fichier de code), le lecteur ne peut pas vérifier une affirmation sans relire toute la source. Cette convention demande d'ajouter, à la fin du paragraphe, un **repère de citation** : le nom du fichier source, suivi des lignes qui justifient ce qui vient d'être dit.

Elle s'applique surtout aux sources de plus d'une centaine de lignes. Pour une source courte, ou dont les lignes ne sont pas stables (une page web, par exemple), le repère cite le fichier seul, sans numéros. Et quand la page entière est déjà déclarée comme tirée d'une seule source, le repère est jugé inutile.

Cette convention complète [`source-type`](source-type.md), qui dit d'où vient une page dans son ensemble.

## Un exemple concret

**Avant.**

```markdown
PKCE remplace le secret client pour les applications publiques.
```

Le lecteur doit croire la phrase sur parole, ou relire les 300 lignes du guide.

**Après.**

```markdown
PKCE remplace le secret client pour les applications publiques. ^[oauth-howto.md:42-58]
```

Le lecteur ouvre `oauth-howto.md`, va aux lignes 42 à 58, et vérifie en quelques secondes.

## Avantages

- Une affirmation devient vérifiable rapidement, sans relire toute la source.
- La différence entre « c'est écrit là » et « c'est une interprétation » devient visible.
- En cas de doute, la règle demande la forme la plus prudente : citer le fichier seul plutôt qu'inventer des numéros.

## Inconvénients

- Les repères alourdissent un peu le texte.
- Ils demandent un travail de précision au moment de l'écriture.
- Si la source est modifiée ensuite, les numéros de lignes peuvent pointer vers un autre passage.

## Limites

- Un repère dit **où regarder**, pas que le passage dit bien ce que la page affirme. Personne ne contrôle ce point à votre place.
- Les numéros se rapportent à la copie de la source rangée dans le vault. Si cette copie est un résumé et non l'original, les lignes de l'original ne correspondent pas.
- La convention ne signale pas les paragraphes qui **devraient** porter un repère et n'en ont pas.

## Ce que le router vérifie vraiment

Aucun contrôle n'est automatique : rien ne se déclenche quand une page est écrite.

Un contrôle existe **à la demande**. La commande `/obsidian-router:wiki-lint` (un « lint » est une vérification d'ensemble du wiki) contient une étape, nommée *Check H*, qui relit les repères. Elle signale un fichier source introuvable, un intervalle écrit à l'envers (`8-3`), une ligne zéro, ou un intervalle qui dépasse la longueur de la source. Ce sont des avertissements, jamais des blocages.

Cette étape est une procédure que Claude suit quand vous lancez le lint ; ce n'est pas un programme du router. Elle vérifie la **forme** du repère, pas le sens du passage cité.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **Conventions** du vault, **Citer les passages sources**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `claim-citations` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install claim-citations` ou `/obsidian-router:conventions remove claim-citations`.

Retirer la convention ne supprime pas les repères déjà écrits dans vos pages.

Voir aussi : [la liste des conventions](README.md).
