# Panels and editors

A panel is a page in the project's right rail; an editor is a page that shows a project's file of the types it names, in that file's own tab. Each is a packaged `.html` file that Devlyn serves from the installed package, in a view of its own.

## What a page may load

Devlyn serves every page under this header, so plan for it:

```
default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: https:; font-src 'self' data: https:; media-src 'self' https:;
connect-src 'self' https: wss:; frame-src 'none'; worker-src 'none'; object-src 'none';
base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

Scripts are packaged files: no inline script, no `on…=` handler or `javascript:` address, and no script from the network. Styles are packaged files or inline. A page reaches only files the package lists. `devlyn-plugin test` checks these rules in its `pages` phase without running the page. A page that fails draws its own error: there is no console to read in a released Devlyn.

## Messages

A page sends with `window.ipc.postMessage(JSON.stringify(message))` and hears each of Devlyn's messages as a `message` event on `window`, its object in `event.data`. `devlyn-plugin guide types` types both as `PageMessage` and `DevlynMessage`.

| The page sends | Devlyn answers |
|---|---|
| `{ type: "ready" }`, once, when it listens | `init` |
| `{ type: "data.get", id, key }` | `{ type: "answer", id, result: { value } }` |
| `{ type: "data.set", id, key, value }` | `{ type: "answer", id, result: null }` |
| `{ type: "worker", id, params }` | the background program's result for `view.request`, as `{ type: "answer", id, result }`; a test sends it with `ask(params)` |
| `{ type: "link", url }` | nothing: Devlyn shows the link, and opens an `http`, `https` or `mailto` address only when the owner clicks it |

An `id` is a number or a string of up to 64 bytes. A refused call is answered `{ type: "answer", id, error }`, `error` a name: one of the program's codes (`devlyn-plugin guide program`), or `worker-off` (no program running), `stopped`, `timed-out` (30 seconds) or `failed` (the program answered an error). Up to 4 `worker` requests are in flight at once. A kept value is at most 64 KiB written as JSON: check it before you send it, as the panel template does.

Devlyn also sends:

- `{ type: "init", settings, theme, document? }` after `ready`: the use's setting values, Devlyn's colours, and for an editor `document: { name, type, text }`, the file it shows;
- `{ type: "settings", settings }` when the owner changes a setting;
- `{ type: "post", params }` when the program sends `view.post`, after `init`, while the view is still current.

## Colours

`theme` holds Devlyn's own colours, each `#rrggbb`: `background`, `raised`, `text`, `muted`, `accent`, `accentText`, `border`, `danger`, `warning`, `success`. The templates set each as a CSS variable, `--background` and so on, so a page matches Devlyn in its light and dark looks.

## An editor's file

Devlyn keeps the file: it reads it, gives its text with `init`, and holds it in the tab. In Devlyn 0.6.0 an editor's page shows the file and does not change it.

A page is not given a project's folder, files beyond its own document, or anything of the program's but what the program answers.
