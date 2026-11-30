# Develop with Devlyn

Work on the folder itself; import the packed bundle once before you submit it.

## Load your folder

1. In Devlyn, open a project to try the extension in, then Extensions › Develop › **Load folder…** and choose the folder that holds `plugin.json`.
2. Devlyn reviews it as it reviews a package: what it gives, each program line in full, its keys, and the folder's path. Choose **Use in this project**. A folder's program runs as you, from the folder: changes in it, an agent's included, run whenever the program starts.
3. If the extension has a background program, turn it on from its row when Devlyn asks.

## Change, then Reload

After each change, press **Reload** on the folder's row. Devlyn reads the folder again, ends the old program and pages, and starts the new ones; the use's data and settings stay. Under the row, **Output** shows the program's stderr and any line on stdout that is not JSON, since the last Reload: print there what you want to see. A program given a key keeps no Output. A page draws its own errors.

Devlyn asks again when the folder now gives more than you approved: a first panel or editor, a new or changed program line, another key for a program. Press **Review again** to see it. A folder whose `id` changed is refused: load it as a new extension.

## Before you submit

1. Raise `version` in `plugin.json`, then run `devlyn-plugin validate .` and `devlyn-plugin pack .`.
2. Open a second project (a project holds one use of an id, and the first keeps your folder's), and import the packed bundle there once with Extensions › Develop › **Import bundle**. Use it as an owner would: it is the exact package the catalog would carry.
3. Put that bundle on a public GitHub release and run `devlyn-plugin submit <bundle> --url <release-url>`.

A published version's bytes never change: every change after this is a new version.
