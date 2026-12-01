# The background program

`main` names a program Devlyn runs for each project that uses the extension, once the owner allows it there. Devlyn runs it with its own Node (v24), as `node <main>` in the project's folder, and ends it when the use stops, the owner turns it off, or Devlyn quits. It runs as the owner, with their access: it is trusted code, not a sandbox.

## The channel

JSON-RPC 2.0, one message a line, UTF-8:

- the program writes its requests and answers to **stdout**, and reads Devlyn's answers, notices and requests on **stdin**;
- **stderr** is the program's own: Devlyn shows it as the extension's Output while you make it, with each line on stdout that is not a message, and drops it otherwise. A program given a key (`mainSecrets`) keeps no Output in Devlyn: print nothing you need to see there, and never a key.

A line the program sends is at most 394,498 bytes, enough for the largest `data.set`; a longer one is answered `too-large` with `id: null`. An id is a number, or a string of up to 64 bytes. The templates carry a small line reader of their own: there is no library to install.

**End when stdin closes.** Devlyn stops the program by closing its input, and ends it 3 seconds later. `devlyn-plugin test` fails a program that is still running then. Start no detached process, and end your children when stdin closes: on Windows, the test cannot end a child your program leaves behind once it has exited.

## What the program asks

| Method | Params | Result |
|---|---|---|
| `project.get` | `{}` | `{ name, folder }`: the project, its folder an absolute path |
| `settings.get` | `{}` | `{ values }`: each setting's value, by id |
| `status.set` | `{ id, text, tone? }` | `null`. Sets a declared status item's text, up to 24 characters, and its tone, `ok`, `warn` or `danger`. `text: null`, with no tone, shows the declared text again. |
| `data.get` | `{ key }` | `{ value }`: what `data.set` kept under `key`, or `null` |
| `data.set` | `{ key, value }` | `null`. Keeps `value`, any JSON of up to 64 KiB as written, under `key` (1–128 characters); `null` deletes the key. Up to 256 keys, 1 MiB in all. |

Params are exactly these: another key, or params that are not an object, is `invalid-params`. The data is the use's: kept through updates and restarts, shared with its pages, and deleted when the owner removes the extension. A status item's live text lasts while this run of the program does.

## What Devlyn sends

| Message | Kind | What to do |
|---|---|---|
| `settings.changed` `{ values }` | notice | The owner changed a setting. |
| `command.run` `{ id }` | request | The owner ran one of `contributes.commands`. Answer with a result when it is done, or an error when it failed, within 30 seconds. |
| `view.request` `{ params }` | request | One of the use's pages asked (`{ type: "worker", params }`). Your result is its answer, within 30 seconds. |

Answer a request with exactly `{ jsonrpc: "2.0", id, result }` or `{ jsonrpc: "2.0", id, error }`, the id Devlyn gave it. The program may also send the notice `view.post` `{ params }`: each open page of its use hears `{ type: "post", params }` after its `init`. A page that opens later does not get an earlier post: answer its `view.request` instead.

## Keys

Each id in `mainSecrets` reaches the program as an environment variable: `DEVLYN_SECRET_` and the id in capitals, each `-` a `_`, so `api-key` is `process.env.DEVLYN_SECRET_API_KEY`. No other key, and no `DEVLYN_SECRET_` variable of its own environment, reaches it. The program's environment holds only `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ` and `TMPDIR` of Devlyn's own (on Windows, its system and profile folders), then its keys.

## Codes

A refused call is answered with `error: { code, message, data: { code } }`. The program is never ended for one.

| Code | `data.code` | Why |
|---|---|---|
| −32600 | `invalid-request` | Not a JSON-RPC 2.0 request: another `jsonrpc`, a key beside `jsonrpc`, `id`, `method` and `params`, or an id that cannot be answered (then `id: null`). |
| −32601 | `unknown-method` | No such method. |
| −32602 | `invalid-params` | Params not exactly the method's, a key or text past its bound, or a status item not declared. |
| −32001 | `not-allowed` | The use is no longer live or allowed, or this run of the program has ended. Stop. |
| −32002 | `too-fast` | More than 20 messages a second, answers and notices included. `data.retryAfterMs` says when to try again. |
| −32003 | `too-large` | Past a line's or a value's bound, or past 256 keys or 1 MiB of data. |
| −32004 | `unavailable` | Devlyn could not do it now. Try again later. |
