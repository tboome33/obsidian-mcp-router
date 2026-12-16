# languages — déclarer les langues du vault

> Avec cette convention, le vault déclare une liste ordonnée de langues ; les pages sont écrites dans ces langues, quelle que soit la langue de la conversation.

## Ce que fait la convention, et quand elle s'applique

Sans cette convention, rien ne dit dans quelle langue écrire une page : c'est la langue de la conversation qui décide, par hasard. Cette convention fait porter au vault (votre dossier de notes) une ligne du type « Langues de ce vault : fr, en ». Les langues sont notées par leur code à deux lettres.

- **Une seule langue** : toutes les pages sont écrites dans cette langue, même si vous posez votre question dans une autre.
- **Plusieurs langues** : chaque page de fond contient une section complète par langue, dans l'ordre de la liste.

La **première** langue de la liste est la langue principale : elle sert pour ce qui n'existe qu'une fois sur la page, c'est-à-dire le titre et la phrase de description.

C'est la seule convention qui porte une **valeur propre à chaque vault**. Deux vaults avec des listes différentes sont tous les deux en règle.

## Un exemple concret

**Avant.** Dans un vault tenu en français, vous posez une question en anglais. Claude range sa réponse en anglais. Le wiki devient un mélange des deux langues.

**Après, avec « fr ».** La même question en anglais produit une page en français. Le code, les noms d'outils et les citations gardent leur forme d'origine.

**Après, avec « fr, en ».** La page contient une section « Version française » complète, puis une section « English version » complète, dans cet ordre.

## Avantages

- La langue d'une page est prévisible : elle ne dépend plus de la conversation.
- Un lecteur d'une langue n'a jamais besoin d'aller lire l'autre section.
- La règle fonctionne pour toute liste de langues, pas seulement pour le couple français-anglais.

## Inconvénients

- Avec plusieurs langues, chaque page est à écrire et à tenir à jour autant de fois qu'il y a de langues.
- Les pages sont plus longues.
- Une traduction peut dériver de l'original sans que personne le voie.

## Limites

- Le contrôle regarde si chaque section de langue **existe** et si l'ordre est bon. Il ne vérifie pas que les sections sont complètes, ni que la traduction est fidèle.
- Seules sept langues sont reconnaissables par le contrôle : français, anglais, espagnol, allemand, italien, portugais et néerlandais. Une autre langue est signalée comme « non vérifiable », jamais comme présente.
- Les pages de moins de 500 mots environ ne sont pas contrôlées sur les sections.
- Les fichiers de navigation du vault et le fichier de conventions sont exclus du contrôle.
- Les sections de langue sont des titres de niveau H2, ce qui croise la convention [`heading-hierarchy`](heading-hierarchy.md).

## Ce que le router vérifie vraiment

C'est la convention la mieux contrôlée.

- **À l'installation.** Le router relit le fichier après l'avoir écrit, et confirme que la valeur enregistrée est bien celle demandée.
- **À chaque écriture de page**, dans un vault qui déclare ses langues. Le router relit la page et signale, dans sa réponse : un code de langue étranger à la liste du vault, une section de langue manquante, ou des sections dans le mauvais ordre.

Ces signalements sont des **avertissements, jamais des refus** : la page est écrite, et c'est à Claude de la corriger. Si le vault a deux fichiers de conventions concurrents, ou une valeur illisible, le router ne contrôle rien plutôt que de deviner.

## Installer ou retirer

**Installer : depuis la conversation.** Cette convention a besoin d'une valeur, que le panneau ne peut pas demander. Tapez `/obsidian-router:conventions install languages` : Claude vous demande la liste des langues, puis l'installe. Dans le panneau, tant qu'elle est absente, sa case n'est pas cochable et une ligne vous renvoie vers cette commande.

**Retirer : depuis le panneau ou la conversation.** Dans l'onglet **Configuration**, section **Conventions**, décochez `languages` puis cliquez sur **Enregistrer**. Ou tapez `/obsidian-router:conventions remove languages`. Avant le retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

Cette convention remplace l'ancienne convention `bilingual`. Pour passer de l'une à l'autre : `/obsidian-router:conventions migrate-bilingual`.

Voir aussi : [la liste des conventions](README.md).
