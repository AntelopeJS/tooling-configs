import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createContext, runInContext } from "node:vm";

import {
  freezeClock,
  playScene,
  type ScenePage,
  watchPage,
} from "./browser.ts";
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

const FILE = "http://demo/geist.woff2";

/** One object the fake page hands every listener: the members of a request, a response and a console message. */
interface PageEvent {
  url(): string;
  resourceType(): string;
  failure(): { errorText: string } | null;
  request(): PageEvent;
  status(): number;
  headers(): Record<string, string>;
  text(): string;
}

/** An event about the font file, with what `about` says of it. */
function fontEvent(about: {
  errorText?: string;
  status?: number;
  text?: string;
}): PageEvent {
  const event: PageEvent = {
    url: () => FILE,
    resourceType: () => "font",
    failure: () =>
      about.errorText === undefined ? null : { errorText: about.errorText },
    request: () => event,
    status: () => about.status ?? 200,
    headers: () => ({}),
    text: () => about.text ?? "",
  };
  return event;
}

/**
 * A watched page with one line of text whose face fails to load, as `document.fonts.load` reports it. The
 * browser reports `events` while it loads it.
 */
function pageWithFailingFace(events: [name: string, event: PageEvent][]) {
  const listeners = new Map<string, (event: PageEvent) => void>();
  const body = { textContent: "Invoices" };
  const texts = [{ textContent: "Invoices", parentElement: body }];
  const dom = createContext({
    NodeFilter: { SHOW_TEXT: 4 },
    getComputedStyle: () => ({ fontFamily: "Consolas, monospace" }),
    document: {
      body,
      createTreeWalker: () => ({ nextNode: () => texts.shift() }),
      querySelectorAll: () => [],
      fonts: {
        load: () => {
          for (const [name, event] of events) listeners.get(name)?.(event);
          return Promise.reject(new Error("NetworkError"));
        },
        ready: Promise.resolve(),
      },
    },
  });
  return watchPage({
    on: (name: string, listener: (event: PageEvent) => void) => {
      listeners.set(name, listener);
    },
    evaluate: async (script) => await runInContext(`(${script})()`, dom),
  });
}

test("a local() face the host lacks does not stop the capture", async () => {
  await assert.doesNotReject(pageWithFailingFace([]).loadFonts());
});

const BROKEN_FILES: [string, [string, PageEvent][]][] = [
  [
    "HTTP 404",
    [
      ["response", fontEvent({ status: 404 })],
      ["requestfailed", fontEvent({ errorText: "net::ERR_ABORTED" })],
    ],
  ],
  [
    "net::ERR_EMPTY_RESPONSE",
    [["requestfailed", fontEvent({ errorText: "net::ERR_EMPTY_RESPONSE" })]],
  ],
  [
    "not a font",
    [
      [
        "console",
        fontEvent({ text: `Failed to decode downloaded font: ${FILE}` }),
      ],
    ],
  ],
];

for (const [reason, events] of BROKEN_FILES)
  test(`a font file that fails with ${reason} stops the capture and is named`, async () => {
    await assert.rejects(pageWithFailingFace(events).loadFonts(), {
      message: `the font file ${FILE} did not load: ${reason}`,
    });
  });
