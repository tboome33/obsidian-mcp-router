export const contract = {
  "version": 1,
  "scenarios": [
    {
      "id": "normal",
      "title": {
        "fr": "Projet lié",
        "en": "Bound project"
      },
      "listVaults": {
        "workspaceBinding": {
          "vault": "atelier",
          "also": [
            "recettes"
          ],
          "locked": false,
          "confirmedVia": "tool",
          "primaryMode": "writable"
        },
        "vaults": [
          {
            "name": "atelier",
            "type": "remote",
            "online": true
          },
          {
            "name": "recettes",
            "type": "remote",
            "online": true
          }
        ],
        "disabled": []
      },
      "facts": [
        {
          "id": "primary-name",
          "meaning": {
            "fr": "Le panneau nomme le principal.",
            "en": "The panel names the primary."
          },
          "fr": "atelier",
          "en": "atelier",
          "scope": "primary-row"
        },
        {
          "id": "primary-rights",
          "meaning": {
            "fr": "Atelier autorise l’écriture automatique.",
            "en": "Atelier allows automatic writes."
          },
          "fr": "◉ ✏️",
          "en": "◉ ✏️",
          "key": "tier-writable-atelier",
          "kind": "button",
          "dim": false
        },
        {
          "id": "retained",
          "meaning": {
            "fr": "La secondaire reste nommée.",
            "en": "The secondary is still named."
          },
          "fr": "recettes",
          "en": "recettes",
          "scope": "sec-recettes"
        },
        {
          "id": "secondary-access",
          "meaning": {
            "fr": "Recettes conserve l’écriture sur demande.",
            "en": "Recettes retains write-on-request access."
          },
          "fr": "◉ ✋",
          "en": "◉ ✋",
          "key": "tier-soft-recettes",
          "kind": "button",
          "dim": false
        },
        {
          "id": "both-answer",
          "meaning": {
            "fr": "Les deux coffres liés répondent.",
            "en": "Both bound vaults respond."
          },
          "fr": "2 liés · tous ouverts",
          "en": "2 bound · all open"
        },
        {
          "id": "refresh",
          "meaning": {
            "fr": "Relire l’état du routeur.",
            "en": "Read the router status again."
          },
          "fr": "↻ Rafraîchir",
          "en": "↻ Refresh",
          "key": "refresh",
          "kind": "button"
        },
        {
          "id": "pause-offered",
          "meaning": {
            "fr": "Recettes est active et peut être mise en pause.",
            "en": "Recettes is active and can be paused."
          },
          "fr": "❚❚ Pause",
          "en": "❚❚ Pause",
          "key": "pause-recettes",
          "kind": "button",
          "dim": true
        }
      ]
    },
    {
      "id": "no-primary",
      "title": {
        "fr": "Sans principal",
        "en": "No primary"
      },
      "listVaults": {
        "workspaceBinding": null,
        "vaults": [
          {
            "name": "atelier",
            "type": "remote",
            "online": true
          }
        ],
        "disabled": [],
        "openVaults": [],
        "defaultVault": null
      },
      "facts": [
        {
          "id": "no-default",
          "meaning": {
            "fr": "Sans défaut, chaque appel doit nommer son coffre ou lier ce projet.",
            "en": "With no default, each call must name its vault or bind the project."
          },
          "fr": "Aucun vault par défaut : chaque appel nomme son vault, ou lie ce workspace.",
          "en": "No default vault: every call names its vault, or binds this project."
        },
        {
          "id": "primary-default",
          "meaning": {
            "fr": "Aucun coffre n’est marqué par défaut.",
            "en": "No vault has a default badge."
          },
          "fr": "Par défaut",
          "en": "Default",
          "key": "primary-badge",
          "kind": "node",
          "absent": true
        },
        {
          "id": "choose",
          "meaning": {
            "fr": "Le sélecteur n’a pas de sélection.",
            "en": "The primary chooser is unselected."
          },
          "fr": "— Choisir un vault —",
          "en": "— Choose a vault —",
          "kind": "option",
          "key": "setup-primary-select",
          "value": "-",
          "selected": true
        },
        {
          "id": "offered",
          "meaning": {
            "fr": "Le sélecteur propose Atelier, qui répond.",
            "en": "The chooser offers the responding Atelier."
          },
          "fr": "atelier (distant)",
          "en": "atelier (remote)",
          "kind": "option",
          "key": "setup-primary-select",
          "value": "v:atelier"
        }
      ]
    },
    {
      "id": "closed-vault",
      "title": {
        "fr": "Secondaire locale fermée",
        "en": "Closed local secondary"
      },
      "listVaults": {
        "workspaceBinding": {
          "vault": "atelier",
          "also": [
            "voyages"
          ],
          "locked": false,
          "confirmedVia": "tool"
        },
        "vaults": [
          {
            "name": "atelier",
            "type": "remote",
            "online": true
          },
          {
            "name": "voyages",
            "type": "local",
            "online": false
          }
        ],
        "disabled": []
      },
      "facts": [
        {
          "id": "primary-default",
          "meaning": {
            "fr": "Le principal porte le badge du vault par défaut.",
            "en": "The primary carries the default vault badge."
          },
          "fr": "Par défaut",
          "en": "Default",
          "scope": "primary-row",
          "key": "primary-badge",
          "kind": "node"
        },
        {
          "id": "offer-open",
          "meaning": {
            "fr": "L’ouverture du coffre fermé est proposée.",
            "en": "Opening the closed vault is offered."
          },
          "fr": "Ouvrir le vault local fermé",
          "en": "Open the closed local vault",
          "key": "open-closed",
          "kind": "button"
        },
        {
          "id": "closed-name",
          "meaning": {
            "fr": "Le coffre fermé reste nommé.",
            "en": "The closed vault is still named."
          },
          "fr": "voyages",
          "en": "voyages",
          "scope": "sec-voyages"
        },
        {
          "id": "closed-mark",
          "meaning": {
            "fr": "Le marqueur du coffre indique fermé.",
            "en": "The vault marker indicates closed."
          },
          "fr": "fermé",
          "en": "closed",
          "scope": "sec-voyages",
          "kind": "alt"
        },
        {
          "id": "primary-name",
          "meaning": {
            "fr": "Le panneau nomme le principal.",
            "en": "The panel names the primary."
          },
          "fr": "atelier",
          "en": "atelier",
          "scope": "primary-row"
        },
        {
          "id": "primary-open",
          "meaning": {
            "fr": "Le principal répond encore.",
            "en": "The primary still responds."
          },
          "fr": "ouvert",
          "en": "open",
          "scope": "primary-row",
          "kind": "alt"
        }
      ]
    },
    {
      "id": "paused-vault",
      "title": {
        "fr": "Secondaire en pause",
        "en": "Paused secondary"
      },
      "listVaults": {
        "workspaceBinding": {
          "vault": "atelier",
          "also": [
            "recettes"
          ],
          "locked": false,
          "confirmedVia": "tool",
          "alsoPaused": [
            "recettes"
          ]
        },
        "vaults": [
          {
            "name": "atelier",
            "type": "remote",
            "online": true
          }
        ],
        "disabled": [],
        "routerBuild": {
          "version": "0.141.1"
        }
      },
      "facts": [
        {
          "id": "retained",
          "meaning": {
            "fr": "La secondaire reste nommée.",
            "en": "The secondary is still named."
          },
          "fr": "recettes",
          "en": "recettes"
        },
        {
          "id": "pause-selected",
          "meaning": {
            "fr": "Pause est l’état sélectionné de recettes.",
            "en": "Pause is the selected state for recettes."
          },
          "fr": "❚❚ Pause",
          "en": "❚❚ Pause",
          "key": "pause-recettes",
          "kind": "button",
          "dim": false
        },
        {
          "id": "secondary-access",
          "meaning": {
            "fr": "Recettes conserve l’écriture sur demande.",
            "en": "Recettes retains write-on-request access."
          },
          "fr": "◉ ✋",
          "en": "◉ ✋",
          "key": "tier-soft-recettes",
          "kind": "button",
          "dim": false
        },
        {
          "id": "resume",
          "meaning": {
            "fr": "On peut remettre Recettes en activité.",
            "en": "Recettes can be resumed."
          },
          "fr": "▶ Actif",
          "en": "▶ Active",
          "key": "resume-recettes",
          "kind": "button",
          "dim": true
        }
      ]
    },
    {
      "id": "silent-router",
      "title": {
        "fr": "Routeur sans réponse",
        "en": "No router reply"
      },
      "listVaults": null,
      "facts": [
        {
          "id": "unreachable",
          "meaning": {
            "fr": "Le routeur est injoignable, pas un inventaire vide.",
            "en": "The router is unreachable, not an empty inventory."
          },
          "fr": "router injoignable",
          "en": "router unreachable"
        },
        {
          "id": "primary-default",
          "meaning": {
            "fr": "Aucun badge de coffre par défaut.",
            "en": "There is no default-vault badge."
          },
          "fr": "Par défaut",
          "en": "Default",
          "key": "primary-badge",
          "kind": "node",
          "absent": true
        },
        {
          "id": "name",
          "meaning": {
            "fr": "Aucun nom de coffre de la fixture n’est affiché.",
            "en": "No fixture vault name is displayed."
          },
          "fr": "atelier",
          "en": "atelier",
          "absent": true,
          "kind": "fragment"
        },
        {
          "id": "count",
          "meaning": {
            "fr": "Aucun décompte de coffres liés, même zéro.",
            "en": "No bound-vault count, not even zero."
          },
          "fr": "0 lié",
          "en": "0 bound",
          "absent": true,
          "kind": "count"
        },
        {
          "id": "refresh",
          "meaning": {
            "fr": "Relire l’état du routeur.",
            "en": "Read the router status again."
          },
          "fr": "↻ Rafraîchir",
          "en": "↻ Refresh",
          "key": "refresh",
          "kind": "button"
        }
      ]
    },
    {
      "id": "family-not-activated",
      "title": {
        "fr": "Coffre familial non activé ici",
        "en": "Family vault not activated here"
      },
      "listVaults": {
        "workspaceBinding": {
          "vault": "atelier",
          "also": [],
          "locked": false,
          "confirmedVia": "tool"
        },
        "vaults": [
          {
            "name": "atelier",
            "type": "remote",
            "online": true
          }
        ],
        "disabled": []
      },
      "facts": [
        {
          "id": "family-off",
          "meaning": {
            "fr": "Configuration nomme le coffre et le dit désactivé ici.",
            "en": "Configuration names the vault and says it is inactive here."
          },
          "fr": "albums : désactivé ici",
          "en": "albums: not activated here",
          "view": "configuration"
        },
        {
          "id": "activate",
          "meaning": {
            "fr": "L’activation est proposée pour cet espace.",
            "en": "Activation is offered for this workspace."
          },
          "fr": "Activer",
          "en": "Activate",
          "view": "configuration",
          "key": "family-here-on",
          "kind": "button",
          "dim": true
        },
        {
          "id": "no-member",
          "meaning": {
            "fr": "La section ne propose pas de liste de membres.",
            "en": "The section does not offer a member list."
          },
          "fr": "Membres",
          "en": "Members",
          "scope": "config-family",
          "absent": true,
          "kind": "fragment"
        },
        {
          "id": "no-notes",
          "meaning": {
            "fr": "La section ne propose pas de notes familiales.",
            "en": "The section does not offer family notes."
          },
          "fr": "notes",
          "en": "notes",
          "scope": "config-family",
          "absent": true,
          "kind": "fragment"
        },
        {
          "id": "private-view",
          "meaning": {
            "fr": "Le coffre familial n’est pas dans la vue des coffres liés.",
            "en": "The family vault is absent from the bound vaults view."
          },
          "fr": "albums",
          "en": "albums",
          "absent": true,
          "kind": "fragment",
          "view": "vaults"
        }
      ],
      "familyStatus": {
        "familyVault": "albums",
        "invalid": false,
        "familyNames": [
          "albums"
        ],
        "allowWorkspaceActivation": true,
        "savedHere": false,
        "activeHere": false,
        "activeWorkspaceCount": 0,
        "openVaults": [],
        "vaults": [
          "atelier",
          "albums"
        ],
        "places": {},
        "listen": {},
        "appliesAfterReload": true
      },
      "knownGap": "Une ancienne liaison peut encore nommer le coffre familial dans workspaceBindingOnFile. Défaut du routeur ouvert pour l’étape 3, non reproduit et non attendu ici."
    }
  ],
  "englishTexts": {
    "refresh": "↻ Refresh",
    "summary.bound.one": "{count} bound",
    "summary.bound.other": "{count} bound",
    "status.allOpen": "all open",
    "primary.badge": "Default",
    "primary.noDefault": "No default vault: every call names its vault, or binds this project.",
    "secondaries.openOne": "Open the closed local vault",
    "state.active": "▶ Active",
    "state.pause": "❚❚ Pause",
    "setup.choose": "— Choose a vault —",
    "place.remote": "remote",
    "summary.unreachable": "router unreachable",
    "config.family.off": "{vault}: not activated here",
    "config.family.activate": "Activate",
    "alt.closed": "closed",
    "alt.open": "open"
  }
}
