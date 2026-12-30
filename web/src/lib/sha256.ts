type DigestInput = string | ArrayBuffer | ArrayBufferView;

function digestBytes(input: DigestInput) {
    if (typeof input === "string") return new TextEncoder().encode(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength).slice();
    return new Uint8Array(input.slice(0));
}

function hex(bytes: Uint8Array) {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 保持素材 ID 和幂等键与后端一致，兼容没有 Web Crypto 的局域网 HTTP 页面。 */
export async function sha256Hex(input: DigestInput): Promise<string> {
    const bytes = digestBytes(input);
    const subtle = globalThis.crypto?.subtle;
    if (typeof subtle?.digest === "function") {
        try {
            return hex(new Uint8Array(await subtle.digest("SHA-256", bytes)));
        } catch {
            // 部分内嵌浏览器提供了 Web Crypto 接口，但调用时会失败。
        }
    }
    return hex((await import("@noble/hashes/sha2")).sha256(bytes));
}
