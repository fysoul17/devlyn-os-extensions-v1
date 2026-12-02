# The manifest: plugin.json, version 2

`devlyn-plugin validate`, `pack` and `test` apply every rule below exactly as Devlyn's review does, and say why in these terms. `schema/manifest.v2.schema.json` helps your editor; the kit decides. This kit validates against Devlyn 0.6.0.

## The top level

| Key | Required | Rule |
|---|---|---|
| `manifestVersion` | yes | `2` |
| `id` | yes | `publisher.product`: two parts of lower-case letters, digits and `-`, each starting with a letter, at most 64 each. `init` writes `local.<folder>`, private to one Devlyn: keep it. A published package takes its own id when it is packed (`devlyn-plugin guide publish`). |
| `version` | yes | SemVer, no `v`. Every change of bytes needs a higher one. |
| `devlyn` | yes | `>=` and a SemVer version: the oldest Devlyn that runs the extension. Write `>=0.6.0`. |
| `name`, `description`, `license` | yes | Text of 1–80, 1–1000 and 1–128 characters, without control or format characters. |
| `engines` | with an agent command, a tool or a skill | Distinct of `claude`, `codex`, `grok`, `omp`. |
| `prerequisites` | no | Up to 16 `{ command, name, url }`: a bare program name, its name, an HTTPS page to get it. |
| `secrets` | no | Up to 8 `{ id, label }`. The owner keeps each key in Devlyn. A tool (its `secrets`) or the background program (`mainSecrets`) receives only those it names, each as the environment variable `DEVLYN_SECRET_` and the id in capitals, `-` as `_`: `api-key` is `DEVLYN_SECRET_API_KEY`. |
| `main` | no | The background program, a packaged file run on Devlyn's Node (`devlyn-plugin guide program`). Write an `.mjs` file. `null` is none. |
| `mainSecrets` | no | Ids of declared `secrets` the program receives, each once. Only beside `main`. |
| `contributes` | yes | The points below: at least one entry in all, unless `main` is there. |

Any other key is refused. A list you leave out is empty; a list written `null` is refused.

## contributes

| Point | At most | Each entry | Rule |
|---|---|---|---|
| `agentCommands` | 32 | `id`, `title`, `description`, `instructions`, `inputs` | A command the owner runs from a project's Extensions sheet; `instructions` is a packaged file the agent follows. Up to 8 inputs `{ id, label, type: "text" \| "multiline", required }`. |
| `tools` | 4 | `id` (up to 16), `title`, `description`, `run`, `secrets`? | An MCP server over stdio that an agent is given. `run.command` is one of the prerequisites; `run.args` up to 16, each text up to 512 bytes or `{ "file": "<packaged path>" }`. |
| `skills` | 16 | `id`, `title`, `description`, `path` | Know-how an agent opens when its work calls for it: `path` is a packaged file named `SKILL.md`. |
| `settings` | 32 | `id`, `title`, `description`, `type`, `default`, `minimum`?, `maximum`?, `options`? | What the owner sets for a project's use. `type` is `string` (up to 1000 characters, no control or bidi character), `number`, `integer` (a whole number within ±(2^53−1), written `3`, never `3.0` or `-0`), `boolean` or `choice` (2–16 options `{ value, title }`, distinct values of up to 64 characters). Only numbers have bounds, the minimum at most the maximum; only a choice has options. The default is a value its setting takes, with no format character. |
| `statusItems` | 2 | `id`, `text` (up to 24), `tooltip` (up to 500), `icon`, `command`? | Shown in the project's status row while the use is live. `icon` is one of `check`, `alert`, `info`, `clock`, `play`, `pause`, `branch`, `server`, `database`, `globe`, `terminal`, `bot`, `package`, `star`, `bell`, `chart`. `command` names one of `commands`, which a press runs; `null` is none. |
| `commands` | 16 | `id`, `title` | What the owner runs from the palette or a status item. The background program handles it, so commands need `main`. |
| `panels` | 4 | `id`, `title`, `page` | A page in the project's right rail; `page` is a packaged file ending `.html` (`devlyn-plugin guide pages`). |
| `editors` | 4 | `id`, `title`, `page`, `extensions` | A page that shows a project's file in its own tab. `extensions` holds 1–8 file types, each a file name's last suffix: 1–16 lower-case letters or digits, no dot. |
| `themes` | 4 | `id`, `title`, `colors` | Colours for the terminal and the code editor. `colors` gives every key of `theme-tokens.json` and no other, each `#rrggbb`. Devlyn draws each at its own lightness for that key, so any colour is taken. |

Every `id` is a slug: a lower-case letter, then lower-case letters, digits or `-`, up to 64, distinct within its point. Every title is 1–80 characters and every description 1–500, without control or format characters. Every file a point names must be packaged, with content.

## plugin.files.json

The files the package carries: a list of 1–256 paths relative to the folder, never a glob or a folder. Each is a portable ASCII path whose parts do not start or end with `.` or a space, so `.devlyn/` can never be listed. `test/` holds the extension's tests: `pack` and `test` refuse a listed path under it, and a program runs only from its packed files, so it must not read anything there. A file is UTF-8 text of at most 1 MiB, and the package at most 4 MiB. Symbolic links, paths leaving the folder, names that differ only by case and binary files are refused.

`pack` and `test` refuse a package that would publish what looks like a key: a private-key block (`-----BEGIN … PRIVATE KEY-----`), a GitHub token (`ghp_…`, `github_pat_…`), an API key `sk-…`, a Slack token (`xoxb-…`, `xoxp-…`) or an AWS access key (`AKIA…`). They read each file's path and text, plugin.json as written, and the manifest as it will be published, its escapes read and `--id` and `--version` applied; `test` reads a package file the same way. They name the file and the line, never the value. Declare a secret instead: the owner keeps the key in Devlyn.

## What the owner's review shows

Before a use starts, Devlyn shows what the extension gives: each point, each program line in full (a tool's command and arguments, the background program), each secret and who receives it. `devlyn-plugin test` lists the same under `Gives:`. When a revision gives more than the owner allowed, Devlyn asks again before it runs.
