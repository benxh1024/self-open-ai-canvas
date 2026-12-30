import { afterEach, describe, expect, test } from "bun:test";

import { sha256Hex } from "@/lib/sha256";

const ABC_SHA_256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");

afterEach(() => {
    if (cryptoDescriptor) Object.defineProperty(globalThis, "crypto", cryptoDescriptor);
    else Reflect.deleteProperty(globalThis, "crypto");
});

describe("SHA-256 digest compatibility", () => {
    test("uses a deterministic equivalent when Web Crypto is unavailable", async () => {
        const longInput = "generated-media:".repeat(64);
        const nativeDigest = await sha256Hex(longInput);
        Object.defineProperty(globalThis, "crypto", { configurable: true, value: undefined });
        expect(await sha256Hex("abc")).toBe(ABC_SHA_256);
        expect(await sha256Hex(longInput)).toBe(nativeDigest);
        expect(await sha256Hex("generation-result")).toBe(await sha256Hex("generation-result"));
    });

    test("matches Web Crypto output when the browser implementation is available", async () => {
        expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(ABC_SHA_256);
    });

    test("preserves image bytes and view boundaries when Web Crypto rejects the request", async () => {
        const subtle = { digest: () => Promise.reject(new Error("digest unavailable")) };
        Object.defineProperty(globalThis, "crypto", { configurable: true, value: { subtle } });
        const bytes = new TextEncoder().encode("_abc_");
        expect(await sha256Hex(bytes.buffer.slice(1, 4))).toBe(ABC_SHA_256);
        expect(await sha256Hex(bytes.subarray(1, 4))).toBe(ABC_SHA_256);
    });
});
