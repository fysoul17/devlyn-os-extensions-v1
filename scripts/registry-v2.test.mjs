import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { sha256 } from "devlyn-plugin";
import { main } from "./registry.mjs";

// The four rules catalog v2 adds to `validate` (E5): the feed is the container a Devlyn reads;
// the base's withdrawals stay and `revision` rises on a change; no listing is withdrawn; a
// listing's bundle is present with its digest and manifest, and bundles are only added.
// The cases change the launch feed, kept fixed in sdk/test/fixtures/launch/. The live feed is
// judged by the rules alone, so the operator's next change passes the same workflow.

const root = new URL("../", import.meta.url);
const launch = new URL("../sdk/test/fixtures/launch/", import.meta.url);
const FEED = "catalog.v2.json";
const MIRROR = "https://raw.githubusercontent.com/fysoul17/devlyn-os-extensions-v1/main/bundles/v2/";
const REHEARSAL = "devlyn.rehearsal-1.0.0.devlyn-plugin";
const rehearsal = await readFile(new URL(`bundles/v2/${REHEARSAL}`, launch));
const unsafe = { catalog: "devlyn", id: "devlyn.gone", version: "1.0.0", reason: "Unsafe." };

/** A registry holding the launch feed and its bundles, and an empty v1 catalog. */
async function registry(t, name) {
  const directory = await mkdtemp(join(tmpdir(), `devlyn-registry-v2-${name}-`));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(
    join(directory, "catalog.json"),
    JSON.stringify({ schemaVersion: 1, plugins: [], revoked: [] }),
  );
  await writeFile(
    join(directory, "registry-state.json"),
    JSON.stringify({ schemaVersion: 1, publishers: [], releases: [] }),
  );
  for (const path of [FEED, "bundles"]) {
    await cp(new URL(path, launch), join(directory, path), { recursive: true });
  }
  return directory;
}
async function feedOf(directory) {
  return JSON.parse(await readFile(join(directory, FEED), "utf8"));
}
async function writeFeed(directory, feed) {
  await writeFile(join(directory, FEED), `${JSON.stringify(feed, null, 2)}\n`);
}
async function editFeed(directory, edit) {
  const feed = await feedOf(directory);
  edit(feed);
  await writeFeed(directory, feed);
}
/** The rehearsal's package at `version`, mirrored, and its listing. */
async function release(directory, version) {
  const bundle = JSON.parse(rehearsal);
  bundle.manifest.version = version;
  const bytes = Buffer.from(JSON.stringify(bundle));
  const name = `devlyn.rehearsal-${version}.devlyn-plugin`;
  await writeFile(join(directory, "bundles", "v2", name), bytes);
  return { manifest: bundle.manifest, bundleUrl: `${MIRROR}${name}`, sha256: sha256(bytes) };
}
function cases(t, prepare, list) {
  return Promise.all(
    list.map(([name, mutate, error, args = ["validate"]]) =>
      t.test(name, async (s) => {
        const directory = await prepare(s, name);
        await mutate(directory);
        await assert.rejects(main(args, directory), error);
      }),
    ),
  );
}

test("the launch feed and bundles pass the check", async (t) => {
  const directory = await registry(t, "launch");
  assert.match(await main(["validate"], directory), /Valid catalog.*2 listings/);
});

test("rule 1: the feed is the container a Devlyn reads, or the check refuses it", async (t) => {
  const edit = (change) => (directory) => editFeed(directory, change);
  await cases(
    t,
    (s, name) => registry(s, name.replaceAll(/\W+/g, "-")),
    [
      ["a later schema", edit((feed) => (feed.schemaVersion = 3)), /catalog\.v2\.json.*newer/],
      ["a schema as text", edit((feed) => (feed.schemaVersion = "2")), /catalog\.v2\.json/],
      ["another catalog", edit((feed) => (feed.catalog = "other")), /catalog\.v2\.json/],
      ["no revision", edit((feed) => delete feed.revision), /catalog\.v2\.json/],
      ["a negative revision", edit((feed) => (feed.revision = -1)), /catalog\.v2\.json/],
      ["a fractional revision", edit((feed) => (feed.revision = 1.5)), /catalog\.v2\.json/],
      ["no withdrawals", edit((feed) => delete feed.withdrawals), /catalog\.v2\.json/],
      [
        "a withdrawal with a fifth key",
        edit((feed) => feed.withdrawals.push({ ...unsafe, note: "x" })),
        /catalog\.v2\.json/,
      ],
      [
        "a withdrawal whose version is null",
        edit((feed) => feed.withdrawals.push({ ...unsafe, version: null })),
        /catalog\.v2\.json/,
      ],
      [
        "a withdrawal of another catalog",
        edit((feed) => feed.withdrawals.push({ ...unsafe, catalog: "other" })),
        /catalog\.v2\.json/,
      ],
      [
        "a reason over 200 bytes",
        edit((feed) => feed.withdrawals.push({ ...unsafe, reason: "é".repeat(101) })),
        /catalog\.v2\.json/,
      ],
      [
        "a reason with a control character",
        edit((feed) => feed.withdrawals.push({ ...unsafe, reason: "Unsafe.\nReally." })),
        /catalog\.v2\.json/,
      ],
      ["no listings", edit((feed) => delete feed.listings), /catalog\.v2\.json/],
      [
        "a listing with a fourth key",
        edit((feed) => (feed.listings[0].note = "x")),
        /catalog\.v2\.json/,
      ],
      [
        "two listings of one id",
        edit((feed) => feed.listings.push(structuredClone(feed.listings[1]))),
        /catalog\.v2\.json/,
      ],
      [
        "a listing whose manifest is no v2 manifest",
        edit((feed) => (feed.listings[0].manifest.installHook = "execute")),
        /catalog\.v2\.json/,
      ],
      [
        "a repeated key",
        async (directory) => {
          const text = await readFile(join(directory, FEED), "utf8");
          await writeFile(join(directory, FEED), text.replace('"revision": 1,', '"revision": 0, "revision": 1,'));
        },
        /catalog\.v2\.json/,
      ],
      [
        "a number in a longer form",
        async (directory) => {
          const text = await readFile(join(directory, FEED), "utf8");
          await writeFile(join(directory, FEED), text.replace('"revision": 1,', '"revision": 1.0,'));
        },
        /catalog\.v2\.json/,
      ],
      ["no JSON", (directory) => writeFile(join(directory, FEED), "{"), /catalog\.v2\.json/],
      [
        "an ignored key of a lone surrogate",
        async (directory) => {
          const text = await readFile(join(directory, FEED), "utf8");
          await writeFile(join(directory, FEED), text.replace('"revision": 1,', '"revision": 1, "\\ud800": 1,'));
        },
        /catalog\.v2\.json.*surrogate/,
      ],
      [
        "a symbolic link",
        async (directory) => {
          await rm(join(directory, FEED));
          await symlink(new URL(FEED, launch), join(directory, FEED));
        },
        /catalog\.v2\.json/,
      ],
    ],
  );
  const directory = await registry(t, "unknown-key");
  await editFeed(directory, (feed) => (feed.mirrors = []));
  assert.match(await main(["validate"], directory), /Valid catalog/);
  const text = await readFile(join(directory, FEED), "utf8");
  await writeFile(join(directory, FEED), text.replace('"catalog": "devlyn"', '"catalog": "\\u0064evlyn"'));
  assert.match(await main(["validate"], directory), /Valid catalog/);
  // Devlyn skips a key it does not read, so a key written twice inside it is not judged.
  await writeFile(join(directory, FEED), text.replace('"revision": 1,', '"revision": 1, "note": {"x": 1, "x": 2},'));
  assert.match(await main(["validate"], directory), /Valid catalog/);
});

test("rule 2: every withdrawal of the base stays, and revision rises on a change", async (t) => {
  const prepare = async (s, name) => {
    const base = await registry(s, `base-${name.replaceAll(/\W+/g, "-")}`);
    await editFeed(base, (feed) => {
      feed.revision = 2;
      feed.withdrawals.push(unsafe);
    });
    const head = await registry(s, `head-${name.replaceAll(/\W+/g, "-")}`);
    await cp(join(base, FEED), join(head, FEED));
    return [base, head];
  };
  const base = (change) => async (directory) => editFeed(directory, change);
  const checks = [
    [
      "a withdrawal removed",
      base((feed) => {
        feed.revision = 3;
        feed.withdrawals = [];
      }),
      /withdrawal.*devlyn\.gone@1\.0\.0/,
    ],
    [
      "a withdrawal's reason changed",
      base((feed) => {
        feed.revision = 3;
        feed.withdrawals[0].reason = "Different.";
      }),
      /withdrawal.*devlyn\.gone@1\.0\.0/,
    ],
    [
      "a change at the same revision",
      base((feed) => feed.withdrawals.push({ ...unsafe, version: "2.0.0" })),
      /revision/,
    ],
    [
      "a change at a lower revision",
      base((feed) => {
        feed.revision = 1;
        feed.withdrawals.push({ ...unsafe, version: "2.0.0" });
      }),
      /revision/,
    ],
    ["the feed removed", (directory) => rm(join(directory, FEED)), /catalog\.v2\.json/],
  ];
  await Promise.all(
    checks.map(([name, mutate, error]) =>
      t.test(name, async (s) => {
        const [base, head] = await prepare(s, name);
        await mutate(head);
        await assert.rejects(main(["validate", "--base", base], head), error);
      }),
    ),
  );
  for (const key of ["withdrawals", "revision"]) {
    await t.test(`a base that writes ${key} twice`, async (s) => {
      // JSON.parse keeps the last: an earlier list would drop out of the comparison.
      const [base, head] = await prepare(s, `twice-${key}`);
      const text = await readFile(join(base, FEED), "utf8");
      await writeFile(join(base, FEED), text.replace(`"${key}":`, `"${key}": ${key === "revision" ? 9 : "[]"}, "${key}":`));
      await assert.rejects(main(["validate", "--base", base], head), new RegExp(`${key}.*twice`));
    });
  }
  await t.test("unchanged, or changed with a higher revision", async (s) => {
    const [base, head] = await prepare(s, "accepted");
    assert.match(await main(["validate", "--base", base], head), /Valid catalog/);
    await editFeed(head, (feed) => {
      feed.revision = 3;
      feed.withdrawals.push({ ...unsafe, version: "2.0.0" });
    });
    assert.match(await main(["validate", "--base", base], head), /Valid catalog/);
  });
  await t.test("a base without the feed keeps nothing", async (s) => {
    const base = await registry(s, "no-feed-base");
    await rm(join(base, FEED));
    const head = await registry(s, "no-feed-head");
    assert.match(await main(["validate", "--base", base], head), /Valid catalog/);
  });
});

test("rule 3: no listing is withdrawn", async (t) => {
  const withdraw = (entry) => (directory) => editFeed(directory, (feed) => feed.withdrawals.push(entry));
  await cases(
    t,
    (s, name) => registry(s, name.replaceAll(/\W+/g, "-")),
    [
      [
        "its version",
        withdraw({ ...unsafe, id: "devlyn.rehearsal", version: "1.0.0" }),
        /devlyn\.rehearsal@1\.0\.0.*withdrawn/,
      ],
      [
        "its whole id",
        withdraw({ catalog: "devlyn", id: "devlyn.rehearsal", reason: "Unsafe." }),
        /devlyn\.rehearsal@1\.0\.0.*withdrawn/,
      ],
    ],
  );
  const directory = await registry(t, "other-version");
  await withdraw({ ...unsafe, id: "devlyn.rehearsal", version: "0.9.0" })(directory);
  assert.match(await main(["validate"], directory), /Valid catalog/);
  await editFeed(directory, (feed) => {
    feed.withdrawals.push({ catalog: "devlyn", id: "devlyn.rehearsal", reason: "Unsafe." });
    feed.listings = feed.listings.filter((listing) => listing.manifest.id !== "devlyn.rehearsal");
  });
  assert.match(await main(["validate"], directory), /Valid catalog.*1 listings/);
});

test("rule 4: a listing's bundle is present with its digest and manifest", async (t) => {
  const edit = (change) => (directory) => editFeed(directory, change);
  const bundle = (directory) => join(directory, "bundles", "v2", REHEARSAL);
  await cases(
    t,
    (s, name) => registry(s, name.replaceAll(/\W+/g, "-")),
    [
      ["its bundle missing", (directory) => rm(bundle(directory)), new RegExp(REHEARSAL)],
      [
        "another digest",
        edit((feed) => (feed.listings[1].sha256 = "a".repeat(64))),
        /devlyn\.rehearsal@1\.0\.0.*digest/,
      ],
      [
        "another manifest",
        edit((feed) => (feed.listings[1].manifest.description = "Something else.")),
        /devlyn\.rehearsal@1\.0\.0.*manifest/,
      ],
      [
        "the manifest's keys in another order",
        edit((feed) => {
          const { id, ...rest } = feed.listings[1].manifest;
          feed.listings[1].manifest = { id, ...rest };
        }),
        /devlyn\.rehearsal@1\.0\.0.*manifest/,
      ],
      [
        "an address that is not the mirror",
        edit(
          (feed) =>
            (feed.listings[1].bundleUrl =
              "https://github.com/fysoul17/devlyn-os-extensions-v1/releases/download/x/devlyn.rehearsal-1.0.0.devlyn-plugin"),
        ),
        /devlyn\.rehearsal@1\.0\.0.*mirror/,
      ],
      [
        "the bundle reformatted with its digest",
        async (directory) => {
          const formatted = Buffer.from(JSON.stringify(JSON.parse(rehearsal), null, 2));
          await writeFile(bundle(directory), formatted);
          await editFeed(directory, (feed) => (feed.listings[1].sha256 = sha256(formatted)));
        },
        /exact compact pack output/,
      ],
      [
        "a local id, private to one Devlyn, listed",
        async (directory) => {
          const bundle = JSON.parse(rehearsal);
          bundle.manifest.id = "local.rehearsal";
          const bytes = Buffer.from(JSON.stringify(bundle));
          const name = "local.rehearsal-1.0.0.devlyn-plugin";
          await writeFile(join(directory, "bundles", "v2", name), bytes);
          await editFeed(directory, (feed) =>
            feed.listings.push({ manifest: bundle.manifest, bundleUrl: `${MIRROR}${name}`, sha256: sha256(bytes) }),
          );
        },
        /local\.rehearsal.*a local id/,
      ],
      [
        "the folder a symbolic link",
        async (directory) => {
          await rm(join(directory, "bundles", "v2"), { recursive: true });
          await symlink(new URL("bundles/v2", launch), join(directory, "bundles", "v2"), "dir");
        },
        /symbolic link/,
      ],
    ],
  );
});

test("rule 4: bundles are only added", async (t) => {
  const prepare = async (s, name) => [
    await registry(s, `base-${name.replaceAll(/\W+/g, "-")}`),
    await registry(s, `head-${name.replaceAll(/\W+/g, "-")}`),
  ];
  const delist = (feed) => {
    feed.revision = 2;
    feed.listings = feed.listings.filter((listing) => listing.manifest.id !== "devlyn.rehearsal");
  };
  const checks = [
    [
      "a published bundle removed",
      async (directory) => {
        await editFeed(directory, delist);
        await rm(join(directory, "bundles", "v2", REHEARSAL));
      },
    ],
    [
      "a published bundle rewritten",
      async (directory) => {
        await editFeed(directory, delist);
        await writeFile(join(directory, "bundles", "v2", REHEARSAL), `${rehearsal}\n`);
      },
    ],
  ];
  await Promise.all(
    checks.map(([name, mutate]) =>
      t.test(name, async (s) => {
        const [base, head] = await prepare(s, name);
        await mutate(head);
        await assert.rejects(main(["validate", "--base", base], head), new RegExp(REHEARSAL));
      }),
    ),
  );
  await t.test("a new version added and listed", async (s) => {
    const [base, head] = await prepare(s, "added");
    const listing = await release(head, "1.0.1");
    await editFeed(head, (feed) => {
      feed.revision = 2;
      feed.listings[1] = listing;
    });
    assert.match(await main(["validate", "--base", base], head), /Valid catalog/);
  });
  for (const [name, file, bytes, error] of [
    ["a new file that is no package", "notes.txt", "notes", /bundles\/v2\/notes\.txt/],
    [
      "a new package under another version's name",
      "devlyn.rehearsal-9.9.9.devlyn-plugin",
      rehearsal,
      /devlyn\.rehearsal-9\.9\.9\.devlyn-plugin.*devlyn\.rehearsal@1\.0\.0/,
    ],
  ]) {
    await t.test(name, async (s) => {
      const [base, head] = await prepare(s, name);
      await writeFile(join(head, "bundles", "v2", file), bytes);
      await assert.rejects(main(["validate", "--base", base], head), error);
    });
  }
  await t.test("a package the base lists under earlier rules can be withdrawn", async (s) => {
    // Listed when `"args": null` passed; today's rules refuse it, so the base fails as a candidate.
    const [base, head] = await prepare(s, "legacy");
    const legacy = JSON.parse(rehearsal);
    legacy.manifest.id = "devlyn.legacy";
    legacy.manifest.contributes.tools[0].run.args = null;
    const bytes = Buffer.from(JSON.stringify(legacy));
    const name = "devlyn.legacy-1.0.0.devlyn-plugin";
    for (const directory of [base, head]) await writeFile(join(directory, "bundles", "v2", name), bytes);
    await editFeed(base, (feed) =>
      feed.listings.push({ manifest: legacy.manifest, bundleUrl: `${MIRROR}${name}`, sha256: sha256(bytes) }),
    );
    await assert.rejects(main(["validate"], base), /devlyn\.legacy|args/);
    await editFeed(head, (feed) => {
      feed.revision = 2;
      feed.withdrawals.push({ catalog: "devlyn", id: "devlyn.legacy", version: "1.0.0", reason: "Unsafe." });
    });
    assert.match(await main(["validate", "--base", base], head), /Valid catalog/);
  });
});

test("validate --remote compares the served feed and each listing's bundle", async (t) => {
  const directory = await registry(t, "remote");
  const files = new Map([[`https://raw.githubusercontent.com/fysoul17/devlyn-os-extensions-v1/main/${FEED}`, FEED]]);
  for (const listing of (await feedOf(directory)).listings)
    files.set(listing.bundleUrl, `bundles/v2/${listing.bundleUrl.split("/").at(-1)}`);
  let served = (path) => readFile(join(directory, path));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.credentials, "omit");
    const path = files.get(String(url));
    assert.ok(path, `unexpected request ${url}`);
    return new Response(await served(path));
  });
  assert.match(await main(["validate", "--remote"], directory), /Valid catalog/);
  const local = served;
  served = async (path) => (path === FEED ? Buffer.from("{}") : local(path));
  await assert.rejects(main(["validate", "--remote"], directory), /served catalog\.v2\.json/);
  served = async (path) => (path.endsWith(REHEARSAL) ? Buffer.from(`${rehearsal}\n`) : local(path));
  await assert.rejects(main(["validate", "--remote"], directory), /Remote.*devlyn\.rehearsal@1\.0\.0/);
});

/** A copy of this repository whose feed and bundles/v2 are the launch fixture's, then `changes`. */
async function seeded(t, name, changes) {
  const copy = await mkdtemp(join(tmpdir(), `devlyn-registry-workflow-${name}-`));
  t.after(() => rm(copy, { recursive: true, force: true }));
  await cp(root, copy, {
    recursive: true,
    filter: (path) => ![".git", ".registry-base", "node_modules"].includes(basename(path)),
  });
  await rm(join(copy, "bundles", "v2"), { recursive: true, force: true });
  for (const path of [FEED, "bundles/v2"]) {
    await cp(new URL(path, launch), join(copy, path), { recursive: true });
  }
  for (const change of changes) await change(copy);
  return copy;
}
/** The rehearsal (operator.md step 6): 1.0.1 published and listed, then withdrawn. */
async function update(directory) {
  const listing = await release(directory, "1.0.1");
  await editFeed(directory, (feed) => {
    feed.revision = 2;
    feed.listings = feed.listings.map((each) =>
      each.manifest.id === "devlyn.rehearsal" ? listing : each,
    );
  });
}
function withdraw(directory) {
  return editFeed(directory, (feed) => {
    feed.revision = 3;
    feed.withdrawals.push({
      catalog: "devlyn",
      id: "devlyn.rehearsal",
      version: "1.0.1",
      reason: "Withdrawn in a test.",
    });
    feed.listings = feed.listings.filter((each) => each.manifest.id !== "devlyn.rehearsal");
  });
}

test(
  "the rehearsal's update and withdrawal pass the workflow's steps",
  { skip: process.env.DEVLYN_REGISTRY_COPY === "1" && "this run is the copy" },
  async (t) => {
    const run = promisify(execFile);
    const env = { ...process.env, DEVLYN_REGISTRY_COPY: "1" };
    delete env.NODE_TEST_CONTEXT;
    for (const [name, before, change] of [
      ["the update to 1.0.1", [], update],
      ["the withdrawal of 1.0.1", [update], withdraw],
    ]) {
      await t.test(name, async (s) => {
        const base = await seeded(s, "base", before);
        const candidate = await seeded(s, "candidate", [...before, change]);
        await mkdir(join(candidate, "node_modules"));
        await symlink("../sdk", join(candidate, "node_modules", "devlyn-plugin"), "dir");
        // A step that fails says why: the copy's failing tests, which its report writes to stdout.
        const step = (args) =>
          run(process.execPath, args, { cwd: candidate, env }).catch((error) => {
            const failing = String(error.stdout ?? "").match(/^ *not ok [^]*?^ *\.\.\.$/gm) ?? [];
            throw new Error(`${error.message}\n${failing.join("\n")}`, { cause: error });
          });
        const suites = async (folder) =>
          (await readdir(join(candidate, folder)))
            .filter((file) => file.endsWith(".test.mjs"))
            .map((file) => `${folder}/${file}`);
        // npm test, npm run validate, and validate --base against the change's base.
        await step(["--test", "--test-reporter=tap", ...(await suites("sdk/test")), ...(await suites("scripts"))]);
        await step(["scripts/registry.mjs", "validate"]);
        await step(["scripts/registry.mjs", "validate", "--base", base]);
      });
    }
  },
);

test("the report form takes the id and version Devlyn's Report link fills in", async () => {
  // Devlyn opens issues/new?template=report.yml&id=<id>&version=<version>.
  const form = await readFile(new URL(".github/ISSUE_TEMPLATE/report.yml", root), "utf8");
  const inputs = [...form.matchAll(/^ {2}- type: input\n {4}id: (\S+)$/gm)].map((match) => match[1]);
  assert.deepEqual(inputs, ["id", "version"]);
});

test("a local id is never withdrawn anew nor mirrored, and history stays as it is", async (t) => {
  const directory = await registry(t, "local");
  const local = { catalog: "devlyn", id: "local.counter", reason: "Private." };
  await editFeed(directory, (feed) => {
    feed.revision += 1;
    feed.withdrawals.push(local);
  });
  await assert.rejects(main(["validate"], directory), /withdrawal of local\.counter names a local id/);
  await editFeed(directory, (feed) => (feed.withdrawals = feed.withdrawals.filter((entry) => entry.id !== "local.counter")));
  await writeFile(join(directory, "bundles", "v2", "local.counter-1.0.0.devlyn-plugin"), rehearsal);
  await assert.rejects(main(["validate"], directory), /bundles\/v2\/local\.counter-1\.0\.0\.devlyn-plugin: a local id is private/);
  await rm(join(directory, "bundles", "v2", "local.counter-1.0.0.devlyn-plugin"));
  // A public-looking name does not hide the local id its manifest holds.
  const disguised = JSON.parse(rehearsal);
  disguised.manifest.id = "local.counter";
  await writeFile(join(directory, "bundles", "v2", "acme.counter-1.0.0.devlyn-plugin"), JSON.stringify(disguised));
  await assert.rejects(main(["validate"], directory), /bundles\/v2\/acme\.counter-1\.0\.0\.devlyn-plugin: a local id is private/);
  await rm(join(directory, "bundles", "v2", "acme.counter-1.0.0.devlyn-plugin"));
  // An unlisted mirror names its id, and one that cannot be read says which it is.
  await writeFile(join(directory, "bundles", "v2", "acme.none-1.0.0.devlyn-plugin"), "{}");
  await assert.rejects(main(["validate"], directory), /bundles\/v2\/acme\.none-1\.0\.0\.devlyn-plugin: its manifest names no id/);
  await writeFile(join(directory, "bundles", "v2", "acme.none-1.0.0.devlyn-plugin"), "not json");
  await assert.rejects(main(["validate"], directory), /bundles\/v2\/acme\.none-1\.0\.0\.devlyn-plugin: .*JSON/);
  await rm(join(directory, "bundles", "v2", "acme.none-1.0.0.devlyn-plugin"));
  // A withdrawal the base already holds is history, judged no more.
  const base = await registry(t, "local-base");
  await editFeed(base, (feed) => feed.withdrawals.push(local));
  await editFeed(directory, (feed) => feed.withdrawals.push(local));
  assert.match(await main(["validate", "--base", base], directory), /Valid/);
});
