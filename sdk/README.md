# Devlyn extension kit

`devlyn-plugin` makes, tests and submits extensions for Devlyn OS, without Devlyn OS source or a Devlyn account. The kit, its types and its schemas are MIT licensed; this license does not cover Devlyn OS. An extension declares its own license, `LicenseRef-Proprietary` included, and ships only what its publisher may distribute.

In Devlyn, Extensions › 만들기 starts your own agent with this kit: there is nothing to install. Anywhere else, with Node.js 20.11 or later:

```sh
npm install -g https://github.com/fysoul17/devlyn-os-extensions-v1/releases/download/sdk-v0.4.0/devlyn-plugin-0.4.0.tgz
devlyn-plugin guide
```

`devlyn-plugin guide` is the manual, for an agent or a person: what to make, how to test it and how to publish it. Its pages are `docs/`, and `guide types` prints the types in `index.d.ts` and `test.d.ts`.

| Command | What it does |
|---|---|
| `guide [manifest\|program\|pages\|publish\|types]` | Prints the manual, or one of its pages. |
| `init <folder> --template agent\|worker\|commands\|panel\|editor\|theme` | Writes a template, with one passing test, into a new folder or one that holds only `AGENTS.md`, `CLAUDE.md` or `.devlyn/`. Its id is `local.<folder>`. |
| `test [folder-or-bundle] [--json]` | Packs the extension and runs the packed files: package, files, pages, program, tests. Exit 0 passed, 1 failed, 2 could not run. A pass writes `.devlyn/tested.json`. |
| `validate <folder-or-bundle>` | Checks a folder or package as Devlyn's review does. |
| `pack <folder> [output] [--id <publisher.product>] [--version <x.y.z>]` | Writes the package, under another id and version when given, without changing the folder. |
| `submit <bundle> --url <release-asset> [--open]` | Checks a public upload byte for byte and drafts the review issue. It sends nothing. |

A test imports `devlyn-plugin/test`: `extension()` runs the packed program on a test host that answers as Devlyn does. `schema/` helps an editor; the kit decides. `examples/sample/` holds Devlyn Sample, which uses every app point.

From this folder, `npm test` and `npm pack` work without Devlyn OS source.
