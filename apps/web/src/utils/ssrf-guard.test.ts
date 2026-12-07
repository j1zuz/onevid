// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { afterEach, describe, expect, test } from "bun:test";
import { SafeFetchError, safeFetch } from "./ssrf-guard";

const URL = "https://addon.example.com/v1/streams";
const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Cuerpo que entrega cada trozo cuando la prueba lo pide. */
function manualBody() {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(started) {
      controller = started;
    },
  });
  return {
    body,
    close: () => controller.close(),
    fail: (error: unknown) => controller.error(error),
    push: (text: string) => controller.enqueue(encoder.encode(text)),
  };
}

function respondWith(body: ReadableStream<Uint8Array>, signals?: AbortSignal[]) {
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    if (init?.signal) {
      signals?.push(init.signal);
    }
    return Promise.resolve(new Response(body));
  }) as typeof fetch;
}

async function readError(reader: ReadableStreamDefaultReader<Uint8Array>) {
  try {
    await reader.read();
  } catch (error) {
    return error;
  }
  throw new Error("The read did not fail");
}

describe("safeFetch", () => {
  test("sin `stream` espera el cuerpo completo", async () => {
    const source = manualBody();
    respondWith(source.body);
    let settled = false;
    const pending = safeFetch(URL).then((response) => {
      settled = true;
      return response;
    });
    source.push("a");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(settled).toBe(false);
    source.push("b");
    source.close();
    expect(await (await pending).text()).toBe("ab");
  });

  test("un destino privado se rechaza también en modo `stream`", async () => {
    await expect(
      safeFetch("https://127.0.0.1/v1/streams", undefined, { stream: true })
    ).rejects.toMatchObject({ code: "blocked-target" });
  });
});

describe("safeFetch en modo `stream`", () => {
  test("entrega cada trozo antes de que el cuerpo termine", async () => {
    const source = manualBody();
    respondWith(source.body);
    const response = await safeFetch(URL, undefined, { stream: true });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();

    source.push("uno\n");
    expect(decoder.decode((await reader.read()).value)).toBe("uno\n");
    source.push("dos\n");
    expect(decoder.decode((await reader.read()).value)).toBe("dos\n");
    source.close();
    expect((await reader.read()).done).toBe(true);
  });

  test("el tope de bytes corta la lectura", async () => {
    const source = manualBody();
    respondWith(source.body);
    const response = await safeFetch(URL, undefined, {
      maxBodyBytes: 4,
      stream: true,
    });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    source.push("1234");
    expect((await reader.read()).value?.byteLength).toBe(4);
    source.push("5");
    const error = await readError(reader);
    expect(error).toBeInstanceOf(SafeFetchError);
    expect((error as SafeFetchError).code).toBe("too-large");
  });

  test("el tiempo máximo sigue activo durante el cuerpo", async () => {
    const source = manualBody();
    const signals: AbortSignal[] = [];
    respondWith(source.body, signals);
    const response = await safeFetch(URL, undefined, {
      stream: true,
      timeoutMs: 30,
    });
    // El `fetch` real corta el cuerpo cuando la señal se activa.
    signals[0].addEventListener("abort", () => source.fail(new Error("aborted")));
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const error = await readError(reader);
    expect((error as SafeFetchError).code).toBe("timeout");
  });

  test("si quien lee cancela, la conexión se cierra", async () => {
    let cancelled = false;
    respondWith(
      new ReadableStream<Uint8Array>({
        cancel() {
          cancelled = true;
        },
      })
    );
    const response = await safeFetch(URL, undefined, { stream: true });
    await response.body?.cancel();
    expect(cancelled).toBe(true);
  });
});
