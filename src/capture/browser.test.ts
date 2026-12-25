import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createContext, runInContext } from "node:vm";

import { freezeClock, playScene, type ScenePage } from "./browser.ts";
import type { CaptureScene, CaptureStep } from "./scenes.ts";

const MOUNT_MS = 200;

/**
 * A DMS page as the browser gets it: the server-rendered markup at `load`, and the app mounted
 * `MOUNT_MS` later. Each step records whether it acted on the mounted app; one that acts on the
 * server-rendered markup is lost when the app mounts, or submits the form natively.
 */
class DmsPage implements ScenePage {
  mounted = false;
  readonly acted: { step: CaptureStep; onApp: boolean }[] = [];

  open(): Promise<void> {
    this.mounted = false;
    setTimeout(() => {
      this.mounted = true;
    }, MOUNT_MS).unref();
    return Promise.resolve();
  }

  perform(step: CaptureStep): Promise<void> {
    this.acted.push({ step, onApp: this.mounted });
    return Promise.resolve();
  }

  async ready(): Promise<void> {
    while (!this.mounted) await sleep(10);
  }

  shoot(): Promise<Buffer> {
    return Promise.resolve(Buffer.from(this.mounted ? "app" : "markup"));
  }
}

const STEPS: CaptureStep[] = [
  { action: "fill", selector: 'input[name="name"]', value: "Helio" },
  { action: "click", selector: 'button:has-text("Continue")' },
];

function scene(setup: boolean): CaptureScene {
  return {
    id: "onboarding",
    route: "/onboarding",
    viewport: { width: 1440, height: 900 },
    steps: STEPS,
    setup,
    signedOut: false,
  };
}

for (const setup of [true, false])
  test(`the steps of a ${setup ? "setup" : "screenshot"} scene act on the mounted app, not on the server-rendered page`, async () => {
    const page = new DmsPage();
    await playScene(page, scene(setup));
    assert.deepEqual(
      page.acted,
      STEPS.map((step) => ({ step, onApp: true })),
    );
  });

test("a screenshot scene shoots the mounted app", async () => {
  const shot = await playScene(new DmsPage(), scene(false));
  assert.equal(shot?.toString(), "app");
});

for (const [setup, message] of [
  [true, 'step 2 (click "button:has-text(\\"Continue\\")"): Timeout'],
  [false, "Timeout"],
] as const)
  test(`a failed step of a ${setup ? "setup" : "screenshot"} scene reports ${message}`, async () => {
    const page = new DmsPage();
    page.perform = (step) =>
      step.action === "click"
        ? Promise.reject(new Error("Timeout"))
        : Promise.resolve();
    await assert.rejects(playScene(page, scene(setup)), { message });
  });

/**
 * Answers what `read` sees in a page whose clock `freezeClock` set, over a clock frozen as Playwright freezes it:
 * `performance.now()` still follows real time, which `read` moves with `pass(ms)`.
 */
async function inScenePage(read: string): Promise<string> {
  let elapsed = 0;
  const page = createContext({
    performance: { now: () => elapsed },
    pass: (ms: number) => {
      elapsed += ms;
    },
  });
  await freezeClock({
    clock: {
      setFixedTime: (time) => {
        runInContext(
          `Date = class extends Date {
            constructor(...args) { super(...(args.length ? args : [${time.getTime()}])); }
            static now() { return ${time.getTime()}; }
          };`,
          page,
        );
        return Promise.resolve();
      },
    },
    addInitScript: (script) => {
      runInContext(`(${script.toString()})()`, page);
      return Promise.resolve();
    },
  });
  return String(runInContext(read, page));
}

test("Date.now() rises between two reads, so Vue never takes a listener for one attached after the event", async () => {
  assert.equal(await inScenePage("Date.now() < Date.now()"), "true");
});

test("a scene reads the demo's instant as the date, however often it read the time", async () => {
  const date = await inScenePage(
    "Date.now(); Date.now(); new Date().toISOString()",
  );
  assert.equal(date, "2026-06-15T09:00:00.000Z");
});

test("page code that waits 300 ms of Date.now() finishes after 300 ms of real time", async () => {
  const waited = await inScenePage(
    "const changedAt = Date.now(); pass(300); Date.now() - changedAt >= 300",
  );
  assert.equal(waited, "true");
});

test('a time read before the shot is no age once the shot holds the clock, so "Updated 12 s ago" reads 0 s', async () => {
  const age = await inScenePage(
    "const readAt = Date.now(); pass(12_000); holdCaptureClock(); Date.now() - readAt",
  );
  assert.ok(Number(age) < 1000, `${age} ms old`);
});
