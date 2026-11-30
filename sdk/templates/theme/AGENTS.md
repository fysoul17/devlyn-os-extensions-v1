# A theme

This folder is a Devlyn extension that gives a theme for the terminal and the code editor.

- `plugin.json`: set your stable `publisher.product` id in place of `your-name.theme`. A theme gives every key of the kit's `theme-tokens.json` and no other, each as `#rrggbb`. Devlyn draws each colour at its own lightness for that key, so any colour is taken.
- `README.md`: a package carries at least one file; this one describes the theme.
- `plugin.files.json`: every file the package carries.

Run `devlyn-plugin validate .` and `devlyn-plugin pack .`. See the kit's `docs/manifest.md`.
