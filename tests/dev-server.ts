import type { AddressInfo } from "node:net";
import { createServer, type InlineConfig } from "vite";

/**
 * A Vite dev server for specs that need the source served with other settings
 * than the shared demo build.
 *
 * Each Playwright worker gets its own dependency cache. Vite swaps that folder
 * for a new one when a server finishes preparing its dependencies, so with one
 * folder between two workers, the second server could pull it out from under
 * the first one's page: the page's scripts came back 504, and with reloading
 * off it stayed blank until the test timed out. Two workers never share a
 * parallel index at the same time, and a later file in the same worker reuses
 * the folder.
 */
export async function startDevServer({ port = 0, plugins }: { port?: number; plugins?: InlineConfig["plugins"] } = {}) {
  const server = await createServer({
    plugins,
    cacheDir: `node_modules/.vite-e2e-${process.env.TEST_PARALLEL_INDEX ?? "0"}`,
    server: { host: "127.0.0.1", port, hmr: false },
    logLevel: "error",
  });
  await server.listen();
  return { origin: `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`, close: () => server.close() };
}
