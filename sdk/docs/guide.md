# Make a Devlyn extension

You are making a Devlyn extension in this folder for its owner. This manual is the format's only source: rely on nothing else. `devlyn-plugin` below is the command you ran it with.

## 1. Choose the fewest points that serve the wish

| The owner wants | Point | Template |
|---|---|---|
| a task their own agent carries out when they ask | an agent command and its instructions | `agent` |
| something that runs by itself in a project: watch, poll, count, remember | a background program (`main`) | `worker` |
| a command in the palette, with a short live status | a command and a status item, handled by the program | `commands` |
| a page beside the project: notes, a list, a dashboard | a panel | `panel` |
| a project's files of one type, shown their own way | an editor: it shows a file and does not change it | `editor` |
| colours for the terminal and the code editor | a theme | `theme` |

Settings, what the owner sets for the project, join any of them, and points combine in one manifest: a panel can ask a program, a program can set status items.

If no point gives the wish, tell the owner in one sentence what is possible, and stop. Never emulate it: no changes to Devlyn itself, no windows or pages of your own making, no other project's files, nothing that runs before the owner chooses to use it.

## 2. Start

Run `devlyn-plugin init . --template <name>`. The id is `local.<folder>`: leave it. It is private to this Devlyn, and publishing never changes it.

## 3. Write it

Change the template's files. List every file the extension needs at run time in `plugin.files.json`; nothing else is packaged. The reference: `devlyn-plugin guide manifest`, `guide program`, `guide pages` and `guide types`.

## 4. Test each behaviour asked for

Write `test/<name>.test.mjs` with `node:test`, `node:assert` and `devlyn-plugin/test`. When the wish implies memory, test a restart.

```js
import test from "node:test";
import assert from "node:assert/strict";
import { extension } from "devlyn-plugin/test";

test("Count once counts, and the count survives a restart", async () => {
  const devlyn = await extension();
  await devlyn.run("count");
  assert.equal(devlyn.status("count").text, "Counted 1");
  await devlyn.restart();
  await devlyn.until(() => devlyn.status("count").text === "Counted 1");
  await devlyn.stop();
});
```

`extension({ settings, data, secrets, project })` starts the packed extension on a test host that answers as Devlyn does, with a scratch project, empty data, the declared settings and the text `test-<id>` for each secret unless you give others. Then:

- `run(command)`: the owner runs a command. It resolves with the program's result, or rejects with its error.
- `ask(params)`: a page asks the program (`{ type: "worker", params }`). It resolves with the program's answer.
- `set(setting, value)`: the owner changes a setting, and the program hears `settings.changed`.
- `status(id)` is `{ text, tone }` as the status row shows it; `data(key)` the value kept; `settings`, `posts` (each `view.post`), `output` (the program's Output), `refused` (each call Devlyn refused) and `file(path)`, a packaged file's text.
- `restart()` ends the program and starts it again with the same data and settings. `stop()` ends it, and fails if it does not end cleanly when its input closes.
- `until(() => …)` waits until its check holds, for what the program does on its own time: its start after `extension()` or `restart()`, a timer, a retry. It fails after 10 s with the program's Output.

Each act resolves once the program has answered and gone quiet, but a machine under load can be slower than that: wait with `until` for what the program does by itself. Pages are not run: test what their program answers, and tell the owner how a page looks is unchecked. Tests run as you, with your environment and access: the scratch project, data and keys are what the extension is given, not a sandbox.

## 5. Run `devlyn-plugin test` until it exits 0 with nothing untested

It packs the folder and runs the packed files from a scratch folder, in phases: `package`, `files`, `pages`, `program` and `tests`. Each says ok or why it failed, and `Untested:` names each command no test ran. Exit 0 is a pass; 1 means fix the extension; 2 means the run could not complete or be recorded, and its message says why. A pass writes `.devlyn/tested.json`: the package's SHA-256 and that of each file the run read (plugin.json, plugin.files.json and every listed file), which Devlyn applies only while the folder still holds those bytes, so after any edit, test again.

## 6. Tell the owner, in their language, in three lines or fewer

What it does; what it adds to Devlyn (the `Gives:` lines, in plain words); and what they do next. The first time, they press **사용** (Use) in Extensions › **만들기** (Make). After that, a revision that passes `test` is applied by itself, data and settings kept, unless it gives more than they allowed: then it waits for their **다시 확인** (Review again). Name anything not checked, such as how a page looks. Then stop.

## 7. Never

Install, approve or publish anything; write outside this folder; put a key or password in a file (`pack` and `test` refuse one: declare a secret instead).

When the owner asks to publish: `devlyn-plugin guide publish`.
