import { createRequire } from "node:module";
import { cloudflare } from "@cloudflare/vite-plugin";
import { imagesOptimizer } from "@vinext/cloudflare/images/images-optimizer";
import vinext from "vinext";
import { defineConfig, type Plugin } from "vite";

const require = createRequire(import.meta.url);
// En el entorno del Worker (`rsc`) necesitamos el build Node de `stream-chat`:
// su build ESM/browser trae `https`, `jsonwebtoken`, `crypto` y `zlib`
// reemplazados por stubs vacíos, y el cliente servidor falla al instanciarse.
const streamChatNodeEntry = require.resolve("stream-chat");

const streamChatNodeForWorker: Plugin = {
  name: "onevid:stream-chat-node-worker",
  enforce: "pre",
  applyToEnvironment(environment) {
    return environment.name === "rsc";
  },
  resolveId(source) {
    if (source === "stream-chat") {
      return streamChatNodeEntry;
    }
    return null;
  },
};

export default defineConfig({
  plugins: [
    streamChatNodeForWorker,
    vinext({
      react: { compiler: true },
      images: { optimizer: imagesOptimizer() },
    }),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
