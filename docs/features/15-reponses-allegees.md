# 15 · Des réponses plus légères (la « compression »)

🇬🇧 [Read this page in English](15-reponses-allegees.en.md)

Le router envoie à l'agent des réponses plus courtes, sans résumer ni reformuler vos notes. Cette fiche explique pourquoi, comment, et ce que cela change pour vous.

## L'idée en une minute

**Le besoin.** Un agent (Claude, ChatGPT, Codex, Hermes…) a une mémoire de travail limitée : le **contexte**. Tout ce qu'il lit y prend de la place, y compris ce qui ne lui sert à rien. Une réponse trop longue coûte plus cher, encombre la conversation, et peut même ne pas s'afficher : certains clients la rangent alors dans un fichier, que l'agent doit relire par morceaux.

**Le principe.** Il tient en deux gestes :

1. **Retirer l'emballage.** Les espaces qui ne servent qu'à la présentation disparaissent. Aucune information n'est perdue.
2. **Envoyer l'essentiel d'abord.** Quand une réponse reste trop longue, le router en envoie la partie la plus utile, dit ce qu'il a laissé de côté, et garde le reste à disposition.

Le mot « compression » peut tromper, alors précisons ce que ce n'est **pas** :

- ce n'est pas un fichier zip : l'agent lit la réponse directement, sans rien décompresser ;
- ce n'est pas un résumé de vos notes : aucune IA ne les réécrit ;
- ce n'est pas une modification du vault : vos fichiers ne changent pas, seule la réponse envoyée est plus courte.

## Les trois règles

1. **Une note demandée en entier arrive en entier.** L'allègement ne retire rien de son texte.
2. **Ce que le router laisse de côté de lui-même est annoncé.** Quand il raccourcit une réponse de `list_vaults` ou de `search`, la réponse le dit et, sauf cas particulier, indique comment obtenir le reste.
3. **On peut demander plus.** La version complète de `list_vaults` reste disponible, et la limite de `search` se règle ou se retire.

## Ce qui est automatique

Vous n'avez rien à activer.

### Les espaces inutiles disparaissent

Le router répond en JSON, un format de données structurées. On le présente souvent avec des retours à la ligne et des espaces, pour l'œil humain. L'agent n'en a pas besoin.

Avant :

```json
{
  "vault": "cuisine",
  "path": "Recettes/Pain.md"
}
```

Après :

```json
{"vault":"cuisine","path":"Recettes/Pain.md"}
```

L'information est la même. Les espaces et les retours à la ligne **à l'intérieur de vos notes** sont conservés : ils font partie du texte.

### La liste des vaults est abrégée

`list_vaults` est appelé au début de presque chaque session. Par défaut, il donne ce qui sert à travailler : les vaults, leur état, les droits. Le reste est laissé de côté : descriptions des vaults, liens de lecture, fichiers récents, détails de diagnostic. Le champ `omitted` en donne la liste.

Pour tout avoir :

```jsonc
{ "detail": "full" }   // la réponse complète
{ "detail": "guide" }  // l'explication de chaque champ
```

### Les réponses de `search` trop longues sont découpées

Chercher un mot courant peut trouver des milliers de passages. Tant que la réponse de `search` tient dans 40 000 caractères, elle n'est pas découpée. Au-delà :

1. chaque note garde ses 5 premiers passages, et `matchesOmitted` dit combien d'autres elle contient ;
2. si cela ne suffit pas, les notes les mieux classées sont montrées d'abord, en partageant la place entre les vaults ;
3. le champ `budget` dit combien de passages et de notes ont été laissés de côté.

Pour obtenir le reste, il y a deux cas :

- **des notes n'ont pas été montrées** : `truncated.continueWith` donne les réglages de l'appel suivant, à envoyer avec la même recherche. C'est comme passer à la page suivante d'un moteur de recherche ;
- **des passages manquent dans une note montrée** : l'agent lit la note, ou relance la recherche en augmentant `maxMatchesPerFile`.

Un extrait est un court passage autour du mot trouvé : environ 100 caractères de chaque côté, réglable avec `contextLength`. Il commence donc souvent au milieu d'une phrase, avec ou sans découpage. Le découpage ne le raccourcit pas davantage : un extrait est envoyé tel quel, ou pas du tout.

## Ce que l'agent peut demander en plus

Ces deux options ne s'appliquent que si l'appel les demande. Les modes d'emploi fournis avec le plugin (les *skills*) indiquent à l'agent quand s'en servir.

### Lire une partie d'une longue note

Pour répondre à une question sur un seul chapitre, inutile de lire tout le livre. L'agent demande d'abord le sommaire, puis la section voulue :

```jsonc
{ "path": "Projets/Maison.md", "outline": true }              // les titres et la taille de chaque section
{ "path": "Projets/Maison.md", "section": "Travaux du toit" } // cette section, sans résumé
```

Une réponse partielle porte `partial: true`, pour que l'agent ne la prenne pas pour la note entière. Un sommaire très long perd ses titres du milieu, et `outlineOmitted` dit combien.

### Recevoir les extraits seuls

Avec `excerptsOnly: true`, `search` envoie les extraits sans leur position exacte dans le fichier (« du caractère 120 au caractère 125 »). Le texte des extraits est le même. Quand c'est le nom du fichier qui correspond à la recherche, la position reste.

## Moins de relectures entre deux écritures

Quand il modifie une note, l'agent peut joindre l'**empreinte** de la version qu'il a lue (`ifMatch`). C'est un code calculé à partir du texte, qui change dès que le texte change. Si la note a changé entre-temps, l'écriture est refusée, et rien n'est écrasé par erreur.

Après une écriture réussie avec cette empreinte, la réponse donne le plus souvent la nouvelle : l'agent peut continuer sans relire toute la note. Quand le router ne peut pas la garantir, il le dit (`contentSha256Unavailable`), et l'agent relit la note.

## Combien on y gagne

Ces chiffres ont été relevés en novembre et décembre 2026 sur **un seul poste**. Ils donnent un ordre de grandeur, pas une promesse : chez vous, tout dépend du nombre de vaults, de la longueur des notes et des recherches. Un octet correspond à peu près à un caractère simple, un peu plus pour une lettre accentuée.

| Mécanisme | Ce qui a été mesuré | Résultat |
|---|---|---|
| Espaces inutiles retirés | 13 257 appels enregistrés | 6,6 % d'octets en moins au total ; environ 24 % sur `search` et `list_vaults`, presque rien sur la lecture de notes |
| `list_vaults` abrégé | une configuration de 46 vaults, dont 13 qui répondaient | 9 708 octets au lieu de 21 860, sans les champs laissés de côté |
| Découpage de `search` | 33 réponses trop longues, rejouées | 33 sur 33 passent sous la limite ; taille médiane de 253 357 à 37 890 caractères pour la première page, le reste n'étant envoyé que sur demande |
| Extraits seuls | 178 recherches rejouées | 18,4 % d'octets en moins |

Deux précisions pour bien lire ce tableau :

- le gain en **tokens**, l'unité que comptent les modèles, n'a pas été mesuré ;
- ces pourcentages ne s'additionnent pas : ils ont été mesurés séparément, sur des ensembles d'appels qui peuvent se recouper.

## Comment l'utiliser

Parlez normalement, l'agent choisit. Vous pouvez aussi être précis :

> « donne-moi le sommaire de la note Maison », « lis seulement la section Travaux du toit », « montre-moi la suite des résultats », « lis la note en entier »

Pour régler le découpage d'une recherche :

```jsonc
{ "query": "toiture", "maxMatchesPerFile": 10 }  // 10 passages par note au lieu de 5, si la réponse est découpée
{ "query": "toiture", "maxResponseChars": 0 }    // aucune limite : la réponse peut être très longue
```

## À savoir

- **Il n'y a pas d'interrupteur général.** Retirer les espaces ne fait perdre aucune information. Pour le reste, la version complète se demande appel par appel, comme ci-dessus.
- **Lire une note entière coûte toujours sa taille.** Pour une longue note, la vraie économie est de n'en lire qu'une section.
- **Une recherche découpée n'est pas une recherche complète.** Avant de conclure « il n'y a rien d'autre », l'agent doit regarder `budget` et demander la suite si besoin.
- **La limite de 40 000 caractères peut être dépassée** dans de rares cas, par exemple quand une seule note porte des extraits énormes. La réponse le signale alors avec `overBudget: true`.
- **`search_smart` fonctionne autrement.** La recherche par sens limite le nombre de résultats, pas la taille de la réponse, et ses extraits peuvent être des débuts de passage. Pour le texte exact, il faut lire la note.
- **Une protection distincte peut changer quelques caractères à l'affichage.** Pour des raisons de sécurité, le router neutralise ou retire certains signes, comme des balises qui imitent celles du système. Cela n'a rien à voir avec l'allègement et ne change pas le fichier. `get_file` le signale avec `contentAlteredForDisplay: true` ; `search` ne le signale pas.

Voir aussi : [Lecture et recherche](02-lecture-et-recherche.md) pour les outils eux-mêmes, et [Écriture et édition](03-ecriture-et-edition.md) pour modifier une note.
