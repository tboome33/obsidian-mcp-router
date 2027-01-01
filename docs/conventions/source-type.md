# Origine du contenu (`source-type`) — dire d'où vient le contenu d'une page

🇬🇧 [Read this page in English](source-type.en.md)

> Avec cette convention, chaque page de fond indique si son contenu est cité d'une source, déduit d'une source, ou rédigé par Claude sans appui direct.

## Ce que fait la convention, et quand elle s'applique

Dans un wiki écrit en partie par Claude, une phrase peut être trois choses très différentes : la reprise fidèle d'un document, une interprétation raisonnable, ou une idée de Claude. Sans marque, le lecteur ne peut pas le savoir.

La convention demande à chaque page de fond de porter, dans son en-tête (le **frontmatter**, le bloc de réglages placé en haut du fichier), un champ `source_type` avec l'une de ces trois valeurs :

| Valeur | Ce que ça veut dire | Confiance sur « que dit la source ? » |
|---|---|---|
| `extracted` | Repris tel quel, ou presque, d'une source. | Forte |
| `inferred` | Déduit par Claude en lisant la source. | Moyenne |
| `claude_synthesized` | Rédigé par Claude, sans appui textuel direct. | Faible |

Quand une page mélange plusieurs origines, un paragraphe peut porter sa propre marque, qui l'emporte sur celle de la page.

Dans le doute, la règle demande la valeur la plus prudente.

Elle s'applique aux pages de fond : sources, réponses, décisions, références, concepts. Pour dire **à quelles lignes** de la source se trouve une affirmation, voir [`claim-citations`](claim-citations.md).

## Un exemple concret

**Avant.** Un compte rendu de réunion affirme : « Le budget est validé. » Est-ce une phrase prononcée, ou la conclusion que Claude a tirée de la discussion ?

**Après.** La page porte `source_type: inferred`, parce que c'est un résumé. Et la seule phrase reprise mot pour mot est marquée à part :

```markdown
> [!extracted]
> « On valide le budget, mais pas avant janvier. »
```

Le lecteur voit ce qui a été dit, et ce qui a été compris.

## Avantages

- On distingue d'un coup d'œil une citation d'une interprétation.
- Quand Claude cite une page dans une réponse, il peut rappeler son niveau de fiabilité.
- La règle « dans le doute, le plus prudent » évite la fausse assurance.

## Inconvénients

- Un champ de plus à remplir, et un choix à faire sur chaque page.
- Sur une page qui mélange les origines, marquer chaque paragraphe demande du soin.

## Limites

- La marque décrit **la façon dont le texte a été écrit**. Elle ne prouve ni que la source existe, ni que ce qu'elle dit est vrai.
- `extracted` ne dit pas de **quelle** source le texte vient, ni qu'il n'y en a qu'une.
- La frontière entre « déduit » et « rédigé par Claude » est une appréciation ; deux sessions peuvent trancher différemment.

## Ce que le router vérifie vraiment

- **À l'écriture, pour les pages de décision seulement.** Quand Claude écrit une page de type décision sans `source_type`, la réponse du router le signale : comme un avertissement si la convention est installée dans le vault, comme une simple information sinon. La page est écrite dans tous les cas. Un simple ajout en fin de page n'est pas contrôlé, et un appel qui écrit plus de dix pages n'est contrôlé que sur les dix premières.

Pour tous les autres types de page, **rien n'est contrôlé**. Et nulle part le router ne vérifie que la valeur choisie est la bonne : il ne peut pas savoir si un texte est une citation ou une interprétation.

Le reste repose sur Claude, qui suit la consigne, et sur les commandes d'enregistrement du router, dont les instructions demandent de remplir ce champ.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **Conventions** du vault, **Origine du contenu**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `source-type` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install source-type` ou `/obsidian-router:conventions remove source-type`.

Retirer la convention ne supprime pas les marques déjà écrites dans vos pages.

Voir aussi : [la liste des conventions](README.md).
