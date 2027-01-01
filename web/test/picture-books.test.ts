import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("绘本编辑建议、成书检查和共读交互", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/picture-books.harness.tsx"], { cwd: resolve(import.meta.dir, ".."), timeout: 30000 });
    expect(result.exitCode, new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr)).toBe(0);
}, 30000);
