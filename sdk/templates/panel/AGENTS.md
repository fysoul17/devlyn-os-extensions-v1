# A panel

This folder is a Devlyn extension with a panel in the project's right rail and no background program.

- `plugin.json`: set your stable `publisher.product` id in place of `your-name.panel`. `contributes.panels` names each panel's page; `contributes.settings` declares what the owner can set.
- `ui/panel.html`, `ui/panel.css`, `ui/panel.js`: the page. It says `ready`, then hears `init` (its settings and Devlyn's colours) and `settings`; it keeps data with `data.get` and `data.set`, and offers a link with `link`. Scripts must be packaged files: Devlyn's header allows no inline script, while inline styles are fine.
- `plugin.files.json`: every file the package carries.

Run `devlyn-plugin validate .` and `devlyn-plugin pack .`. In Devlyn, Extensions › Develop › Load folder… loads this folder; press Reload after each change. A page draws its own errors. See the kit's `docs/views.md` and `docs/develop.md`.
