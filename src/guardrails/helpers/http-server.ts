import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

function isAddressInfo(
  address: ReturnType<Server["address"]>,
): address is AddressInfo {
  return address instanceof Object;
}

/** Starts an HTTP server on an ephemeral loopback port, closes it after `t`, and returns its port, trailing-slash URL, and server handle. */
export async function listen(
  t: TestContext,
  handler: RequestListener,
): Promise<{ port: number; url: string; server: Server }> {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => {
    server.closeAllConnections();
    if (server.listening) server.close();
  });
  const address = server.address();
  if (!isAddressInfo(address)) throw new Error("no loopback port bound");
  return {
    port: address.port,
    url: `http://127.0.0.1:${address.port}/`,
    server,
  };
}
