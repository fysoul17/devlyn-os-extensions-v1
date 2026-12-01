# Devlyn extension kit

`devlyn-plugin` makes, tests and submits extensions for Devlyn OS, without Devlyn OS source or a Devlyn account. The kit, its types and its schemas are MIT licensed; this license does not cover Devlyn OS. An extension declares its own license and ships only what its publisher may distribute.

Devlyn carries the kit. Anywhere else, with Node.js 20.11 or later (21.2 or later on 21):

```sh
npm install -g https://github.com/fysoul17/devlyn-os-extensions-v1/releases/download/sdk-v0.4.0/devlyn-plugin-0.4.0.tgz
devlyn-plugin guide
```

`devlyn-plugin guide` is the manual, and `devlyn-plugin help` lists the commands. From this folder, `npm test` and `npm pack` work without Devlyn OS source.
