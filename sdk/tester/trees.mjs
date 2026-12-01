// The processes the test host starts: each leads a tree of its own — a new process group on POSIX,
// what `taskkill /T` reaches on Windows — so that the tree is ended whole, and on every way out
// of this process: its end, its exit, or a signal. Under `devlyn-plugin test` each tree a test
// starts is recorded (DEVLYN_PLUGIN_RECORD), so the command can end one a killed test left.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const WINDOWS = process.platform === "win32";
/** How long an ended tree has to be gone: a confirmation, which a loaded system can stretch. */
const GONE = 10000;
/**
 * What kill(-group, …) answers for a group with nothing left to signal. macOS answers EPERM, not
 * ESRCH, while the group holds only processes that have exited and are not reaped yet (zombies):
 * they hold nothing, so the tree has ended.
 */
const ENDED = ["ESRCH", "EPERM"];
const record = process.env.DEVLYN_PLUGIN_RECORD;
/** The trees this process leads and has not ended yet, by their leader's pid. */
const owned = new Set();

/** Ends the tree `pid` leads at once: its whole group on POSIX; on Windows, what taskkill reaches. */
export function killTree(pid) {
  if (WINDOWS) {
    // taskkill fails when the tree has already gone, which is what it is asked for.
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (!ENDED.includes(error.code)) throw error;
  }
}

/** Whether no running process of the tree `pid` leads is left (on Windows, its leader alone is seen). */
function gone(pid) {
  try {
    process.kill(WINDOWS ? pid : -pid, 0);
    return false;
  } catch (error) {
    if ((WINDOWS ? ["ESRCH"] : ENDED).includes(error.code)) return true;
    throw error;
  }
}

/** `command` started as the leader of a tree of its own. */
export function spawnTree(command, args, options) {
  const child = spawn(command, args, { ...options, detached: !WINDOWS, windowsHide: true });
  if (child.pid !== undefined) {
    owned.add(child.pid);
    if (record) appendFileSync(record, `${JSON.stringify({ tree: child.pid })}\n`);
  }
  return child;
}

/** Ends the tree `pid` leads, and waits until none of it is left. */
export async function endTree(pid) {
  killTree(pid);
  for (const end = performance.now() + GONE; !gone(pid); await delay(20))
    if (performance.now() > end) throw new Error(`Processes the program started (process group ${pid}) did not end`);
  owned.delete(pid);
  if (record) appendFileSync(record, `${JSON.stringify({ ended: pid })}\n`);
}

function endAll() {
  for (const pid of owned) killTree(pid);
}
process.on("exit", endAll);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.once(signal, () => {
    endAll();
    process.kill(process.pid, signal);
  });
