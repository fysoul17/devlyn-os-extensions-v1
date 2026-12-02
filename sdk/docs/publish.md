# Publish

The owner asked to put this extension in Devlyn's public catalog. Publishing never changes the folder: it keeps its `local.` id, so the owner's own use and its data stay where they are. Never change plugin.json's `id`.

The owner needs a GitHub account to sign in with: the account that submits a release is its publisher, recorded at review by its numeric id. They also need a public GitHub repository for releases; the extension's own source can stay private.

1. Agree with the owner on the public id, `publisher.product` (lower-case letters, digits and `-`), kept for good, and a SemVer version above any earlier release of it.
2. Run `devlyn-plugin pack . --id <publisher.product> --version <x.y.z>`. It writes the package to a new temporary folder, prints its path, and changes none of this folder's files. After a repair, pack again: each run makes a new file.
3. Run `devlyn-plugin test <that file>` until it exits 0.
4. The owner uploads that exact file to a release of their public repository. Everything in it becomes public: keep confidential code and every key out of it. A private release or a signed link cannot be submitted.
5. Run `devlyn-plugin submit <that file> --url <the release asset's URL>`. It downloads the upload anonymously, checks it byte for byte, and prints a GitHub issue link. Nothing is sent or published by it: the owner opens the link, signed in, and submits the issue.
6. Devlyn reviews the release. The issue is where its approval, or a request for changes, arrives.

A published version's bytes never change: each change is a new version, packed, tested, uploaded and submitted the same way. Never submit for the owner, publish anything yourself, or put a key in a file.
