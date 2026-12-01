// `submit`: a packed release checked against its public upload, then a review issue drafted.
import { spawn } from "node:child_process";
import {
  downloadArtifact,
  REGISTRY_REPOSITORY,
  sha256,
  validatePublicationBundle,
  validatePublicationBundleV2,
  validateSourceArtifactUrl,
  validateSubmission,
} from "./index.mjs";
import { readBounded, readPackage } from "./pack.mjs";

function openUrl(url) {
  const command =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "rundll32.exe"
        : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  return new Promise((resolveOpen, reject) => {
    const child = spawn(command, args, { stdio: "ignore", shell: false });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0
        ? resolveOpen()
        : reject(new Error(`Browser opener exited ${code}; open the printed URL manually.`)),
    );
  });
}

export async function submit(target, url, open, fetcher) {
  const bytes = await readBounded(target);
  const bundle =
    readPackage(bytes).schemaVersion === 2
      ? validatePublicationBundleV2(bytes)
      : validatePublicationBundle(bytes);
  if (bundle.schemaVersion !== 2)
    throw new Error(
      "The catalog takes manifest version 2 packages only. A version 1 package still installs in Devlyn as a package file; to submit it, move plugin.json to manifest version 2 (see the guide), raise its version and pack again.",
    );
  const submission = validateSubmission({
    id: bundle.manifest.id,
    version: bundle.manifest.version,
    bundleUrl: url,
    sha256: sha256(bytes),
  });
  validateSourceArtifactUrl(submission.bundleUrl);
  try {
    const uploaded = await downloadArtifact(submission.bundleUrl, fetcher);
    if (!bytes.equals(uploaded)) throw new Error("Downloaded bytes differ from the local packed bundle");
  } catch (error) {
    throw new Error(
      `Public upload check failed: ${error.message}. Upload the exact bundle to a public release-only repository and retry. Your product source can stay private, but the distributed bundle must be readable without login and must not contain confidential code or secrets.`,
      { cause: error },
    );
  }
  const body = `Please review this free Devlyn extension release.\n\n<!-- devlyn-plugin-submission -->\n\`\`\`json\n${JSON.stringify(submission, null, 2)}\n\`\`\`\n\nI own or am authorized to distribute this extension and its publisher namespace.\n\nWhat it does:\n${bundle.manifest.description}\n\nHow I tested it in Devlyn:\n`;
  const issue = new URL(`https://github.com/${REGISTRY_REPOSITORY}/issues/new`);
  issue.searchParams.set("title", `Submit ${submission.id}@${submission.version}`);
  issue.searchParams.set("body", body);
  if (open) {
    process.stdout.write(`Submit for review (not yet submitted):\n${issue}\n`);
    await openUrl(issue.toString());
  }
  return `Public upload verified; nothing has been sent or published.\nReview and submit this GitHub issue:\n${issue}`;
}
