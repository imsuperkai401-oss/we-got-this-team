# Picture packs

One folder per pack. Adding or removing a pack never touches game code.

```
content/packs/my-pack/pack.json
content/packs/my-pack/originals/*.png     (authorised artwork only)
```

`pack.json` is a `PackSource`; every field is documented in `apps/server/src/content-schema.ts`.

1. `npm run content:ingest -- content/packs/my-pack`: checks every rule, bakes title masks into the pixels, and writes hashed 480/768/1200 px WebP files to `content/build/`.
2. `npm run content:contact-sheet -- my-pack`: writes a page showing each stage with the real crop. Add `--blind` to hide the answers for a second reviewer.
3. When a person has looked at a question, set `review.status` to `published` with their name in `inspectedBy` (and `blindTestedBy` if they tried it blind). Import again.
4. `npm run content:stats`: file-validated, inspected, blind-tested and published counts, reported separately.

To remove a pack, delete `content/build/<pack>/`. A running server picks changes up on `SIGHUP`; live matches keep the version they started with.

IDs must stay stable forever: progress is stored against them. Give crops of one frame the same `frameId`, and lookalike frames the same `family`.
