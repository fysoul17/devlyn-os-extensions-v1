# The background program

`main` names a program Devlyn runs for each project that uses the extension, once the owner allows it there. Devlyn runs it with its own Node (v24), in the project's folder, and ends it when the use stops, the owner turns it off, or Devlyn quits. It runs as the owner, with their access: it is trusted code, not a sandbox.

## The channel

JSON-RPC 2.0, one message a line, UTF-8:

- the program writes its requests and answers to **stdout**, and reads Devlyn's answers, notices and requests on **stdin**;
- **stderr** is the program's own: while you develop a folder it is the Output Devlyn shows; a line on stdout that is not JSON is shown there too and otherwise dropped. A program given a key (`mainSecrets`) keeps no Output: Devlyn discards its output, so print nothing you need to see there.

A line the program sends is at most 394,498 bytes, enough for the largest `data.set`; a longer one is answered `too-large`. An id is a number, or a string of up to 64 bytes. The templates carry a small line reader of their own: there is no library to install.

## What the program asks

| Method | Params | Result |
|---|---|---|
| `project.get` | `{}` | `{ name, folder }`: the project, its folder an absolute path |
| `settings.get` | `{}` | `{ values }`: each setting's value, by id |
| `status.set` | `{ id, text, tone? }` | `null`. Sets a declared status item's text, up to 24 characters, and its tone, `ok`, `warn` or `danger`. `text: null` shows the declared text again. |
| `data.get` | `{ key }` | `{ value }`: what `data.set` kept under `key`, or `null` |
| `data.set` | `{ key, value }` | `null`. Keeps `value`, any JSON up to 64 KiB, under `key` (1–128 characters); `null` deletes the key. Up to 256 keys, 1 MiB in all. |

The data is the installation's: kept through updates and restarts, shared with its pages, and deleted when the owner removes the extension.

## What Devlyn sends

| Message | Kind | What to do |
|---|---|---|
| `settings.changed` `{ values }` | notice | The owner changed a setting. |
| `command.run` `{ id }` | request | The owner ran one of `contributes.commands`. Answer with a result when it is done, or an error when it failed. |
| `view.request` `{ params }` | request | One of the use's panels asked (`{ type: "worker", params }`). Your result is its answer. |

The program may also send the notice `view.post` `{ params }`: each view of its use, a panel or an editor, hears `{ type: "post", params }` after its `init`, while the view is still current. A view that opens later does not get an earlier post: answer its `view.request` instead.

## Keys

Each id in `mainSecrets` reaches the program as an environment variable: `DEVLYN_SECRET_` and the id in capitals, each `-` a `_`, so `api-key` is `process.env.DEVLYN_SECRET_API_KEY`. No other key, and no `DEVLYN_SECRET_` variable of its own environment, reaches it. Never print a key.

## Codes

A refused call is answered with `error: { code, message, data: { code } }`. The program is never ended for one.

| Code | `data.code` | Why |
|---|---|---|
| −32600 | `invalid-request` | Not a JSON-RPC 2.0 request. |
| −32601 | `unknown-method` | No such method. |
| −32602 | `invalid-params` | Params not exactly the method's, or a status item not declared. |
| −32001 | `not-allowed` | The use is no longer live or allowed. Stop. |
| −32002 | `too-fast` | More than 20 calls a second. `data.retryAfterMs` says when to try again. |
| −32003 | `too-large` | Past a line's or a value's bound. |
| −32004 | `unavailable` | Devlyn could not do it now. Try again later. |
