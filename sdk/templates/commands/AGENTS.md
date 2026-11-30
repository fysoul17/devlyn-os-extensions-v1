# A command and its status item

This folder is a Devlyn extension whose background program handles a command.

- `plugin.json`: set your stable `publisher.product` id in place of `your-name.commands`. `contributes.commands` declares each command the owner can run; a status item's `command` names the one its press runs. Commands need `main`.
- `worker.mjs`: the program (an ES module, so it runs the same in any folder). It answers each `command.run` with a result or an error, and sets the item with `status.set` (text up to 24 characters, tone `ok`, `warn` or `danger`).
- `plugin.files.json`: every file the package carries.

Run `devlyn-plugin validate .` and `devlyn-plugin pack .`. In Devlyn, Extensions › Develop › Load folder… loads this folder; press Reload after each change, and read the program's stderr in Output. See the kit's `docs/worker.md` and `docs/develop.md`.
