# An editor

This folder is a Devlyn extension whose page shows a project's `.csv` files, in the file's own tab.

- `plugin.json`: set your stable `publisher.product` id in place of `your-name.editor`. `contributes.editors` names the page and the file types it opens (each a file name's last suffix, lower case, no dot).
- `ui/table.html`, `ui/table.css`, `ui/table.js`: the page. It says `ready`, then hears `init` with `document` (the file's name, type and text). Devlyn keeps the file: the page only shows it.
- `plugin.files.json`: every file the package carries.

Run `devlyn-plugin validate .` and `devlyn-plugin pack .`. In Devlyn, Extensions › Develop › Load folder… loads this folder; press Reload after each change. See the kit's `docs/views.md` and `docs/develop.md`.
