# A background program

This folder is a Devlyn extension whose program runs in the background of a project.

- `plugin.json`: set your stable `publisher.product` id in place of `your-name.worker`, the name and the description. `main` names the program; `contributes.settings` declares what the owner can set.
- `worker.mjs`: the program (an ES module, so it runs the same in any folder). It asks Devlyn with `project.get`, `settings.get`, `data.get` and `data.set`, and hears `settings.changed`. Keep its messages on stdout and print everything else to stderr.
- `plugin.files.json`: every file the package carries. Add each new runtime file there.

Run `devlyn-plugin validate .` and `devlyn-plugin pack .`. In Devlyn, Extensions › Develop › Load folder… loads this folder; press Reload after each change, and read the program's stderr in Output. See the kit's `docs/worker.md` and `docs/develop.md`.
