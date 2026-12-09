import { execFileSync, spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const IMAGE = "postgres:17";
const DATABASE = "docs_captures";
const READY_ATTEMPTS = 240;
const POLL_MS = 500;

/** A throwaway PostgreSQL server: the URL of its empty database, and how to remove it. */
export interface Postgres {
  url: string;
  stop: () => void;
}

function docker(args: string[]): string {
  return execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/** Whether the server answers on TCP, which the image's entrypoint opens only once its init scripts are done. */
function answers(container: string): boolean {
  try {
    docker([
      "exec",
      container,
      "pg_isready",
      "-h",
      "127.0.0.1",
      "-U",
      "postgres",
      "-d",
      DATABASE,
    ]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Starts an empty PostgreSQL in a Docker container published on a free loopback port, so a server already on
 * 5432 is neither needed nor touched, and resolves once it accepts connections. `stop` removes the container.
 */
export async function startPostgres(): Promise<Postgres> {
  const container = `antelopejs-capture-${process.pid}`;
  try {
    docker([
      "run",
      "--detach",
      "--rm",
      "--name",
      container,
      "--env",
      "POSTGRES_HOST_AUTH_METHOD=trust",
      "--env",
      `POSTGRES_DB=${DATABASE}`,
      "--publish",
      "127.0.0.1::5432",
      IMAGE,
    ]);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `the capture runs its PostgreSQL in Docker, and docker run ${IMAGE} failed: ${reason}`,
      {
        cause: error,
      },
    );
  }
  const stop = (): void => {
    spawnSync("docker", ["rm", "--force", container], { stdio: "ignore" });
  };
  try {
    for (let attempt = 1; !answers(container); attempt += 1) {
      if (attempt === READY_ATTEMPTS)
        throw new Error(
          `${IMAGE} did not accept connections within ${(READY_ATTEMPTS * POLL_MS) / 1000}s`,
        );
      await sleep(POLL_MS);
    }
    const published = docker(["port", container, "5432/tcp"]).split("\n")[0];
    return { url: `postgres://postgres@${published}/${DATABASE}`, stop };
  } catch (error) {
    stop();
    throw error;
  }
}
