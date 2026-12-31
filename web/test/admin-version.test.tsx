import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ImageUpgradeGuide } from "../src/pages/admin/settings/components/image-upgrade-guide";
import type { AdminVersion } from "../src/services/api/admin-version";

const version: AdminVersion = {
    build: { version: "v1.9.4", commit: "example", buildTime: "unknown", goVersion: "unknown" },
    repository: "benxh1024/self-open-ai-canvas",
    status: "available",
    schema: { ready: true, current: 134, expected: 134, yingceCurrent: 7, yingceExpected: 7 },
    latest: { tag: "v1.10.1.2", publishedAt: "2026-01-01T00:00:00Z", notes: "Never copy release text into a command" },
};

test("upgrade commands pin a four-part GHCR version and separate backups from migration", () => {
    const html = renderToStaticMarkup(<ImageUpgradeGuide data={version} />);
    expect(html).toContain("CANVAS_IMAGE_TAG=1.10.1.2");
    expect(html).not.toContain("Never copy");
    expect(html).toContain("docker compose pull");
    expect(html).toContain("docker compose stop web backend yingce-agent");
    expect(html).toContain("docker compose run --rm migrate up");
    expect(html).toContain("docker compose run --rm migrate verify");
    expect(html).toContain("docker compose up -d --wait");
    expect(html).not.toContain("down -v");
});

test("no commands for stale or unsafe versions and unchecked schemas", () => {
    const hidden: AdminVersion[] = [
        { ...version, status: "ahead" },
        { ...version, status: "current" },
        { ...version, status: "development" },
        { ...version, status: "unconfigured" },
        { ...version, status: "unavailable" },
        { ...version, latest: undefined },
        { ...version, schema: { ...version.schema, ready: false } },
        { ...version, latest: { ...version.latest!, tag: "v1.10.2$(id)" } },
    ];
    for (const data of hidden) expect(renderToStaticMarkup(<ImageUpgradeGuide data={data} />)).toBe("");
});
