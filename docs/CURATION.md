# Curation manifest

Put any number of `content/curation/*.json` files in the repository. They apply in name order, field by field, so a later file refines an earlier one. Every field is optional. No code changes are needed. JSON Schema: `content/curation/curation.schema.json`.

A wrong ID, field or value is skipped and listed under `curationProblems` in `content/quality/report.json`. It never stops the game or the other entries.

```json
{
  "version": 1,
  "author": "ChatGPT",
  "updated": "2026-12-26",
  "assets": {
    "aw-7442-e1": { "focus": [0.62, 0.35], "prominence": 80, "difficulty": 35, "note": "Titan's face is the giveaway" },
    "aw-7881-e8": { "approve": true, "note": "Dark on purpose, still readable" },
    "aw-290-e5": { "exclude": "Too dark on a phone" }
  },
  "questions": {
    "aw-q-7442-e1": { "tier": "easy", "modes": ["rush", "memory", "daily"] },
    "set-show-one-piece": { "clueOrder": ["aw-12-e5", "aw-12-e8", "aw-12-e1"] }
  },
  "characters": { "buggy": { "prominence": 85 } },
  "anime": { "one-piece": { "familiarity": 98 } }
}
```

| Where | Field | Meaning |
|---|---|---|
| `assets` | `focus` | `[x, y]`, 0 to 1 from the top left of the picture **as the game shows it**. The part that gives the answer away. Hard openings avoid it; it replaces the automatic face detector. |
| | `prominence` | 0 to 100. How much the subject dominates. High numbers are saved for late clues in a set and count as easier. |
| | `difficulty` | 0 (anyone would know it) to 100. This picture alone, whatever the show. |
| | `approve` | `true` plays a picture that the quality check held back. |
| | `exclude` | The reason. The picture is not used anywhere; sets get a replacement. |
| `questions` | `tier` | `easy`, `medium` or `hard`. Final: matches will not change it. |
| | `difficulty` | 0 to 100 for the whole question. Final, like `tier`. Under 38 is Easy, 58 and over is Hard. |
| | `modes` | The only modes that may use it. IDs are in the schema. |
| | `clueOrder` | The three picture IDs of a set, hardest first. If a picture was replaced, the order is ignored. |
| | `approve`, `exclude` | As above, for one question. |
| `characters` | `prominence` | 0 (unknown) to 100 (everyone knows them). Replaces the public favourites count. |
| `anime` | `familiarity` | 0 to 100. Replaces the public popularity count. |

**Finding IDs.** `aw-<show>-e<episode>` is a scene, `aw-<show>-c` key art, `ac-<character>` a portrait. The question about a picture has `q` after the first part: `aw-q-7442-e1`, `ac-q-38505`. Sets are `set-show-…`, `set-dna-…`, `set-connect-…`. `content/quality/report.json` lists every picture that needs a look, with the reason. `npm run content:contact-sheet -- anime-wide` shows them.

**Checking.** Run `npm run content:audit`. It should report no curation problems and no clue problems.
