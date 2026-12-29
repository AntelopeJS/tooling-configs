const SIGNAL_EXIT = new Map<NodeJS.Signals, number>([
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
]);

/** Aborts on the first SIGHUP, SIGINT or SIGTERM, remembers its exit code (129, 130 or 143) and ignores later signals. */
export function abortOnSignals() {
  const controller = new AbortController();
  let exitCode = 1;
  for (const [name, code] of SIGNAL_EXIT)
    process.on(name, () => {
      if (controller.signal.aborted) return;
      exitCode = code;
      controller.abort(name);
    });
  return {
    signal: controller.signal,
    exitCode: () => exitCode,
  };
}

export async function runCli(
  main: () => number | Promise<number>,
): Promise<void> {
  try {
    process.exitCode = await main();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
