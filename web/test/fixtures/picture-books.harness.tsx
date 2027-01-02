import { afterAll, expect, mock, spyOn, test } from "bun:test";
import type { RoleCard, RoleProfile, BookNarrator, BookAction, BookCard, BookDraft, BookPosition, PictureBookIdea } from "@/services/api/picture-books";
import { Window } from "happy-dom";

const dom = new Window({ url: "http://localhost/picture-books/book/read" });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    SVGElement: dom.SVGElement,
    ShadowRoot: dom.ShadowRoot,
    ResizeObserver: dom.ResizeObserver,
    Document: dom.Document,
    DocumentFragment: dom.DocumentFragment,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    Node: dom.Node,
    Event: dom.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    Object.defineProperty(globalThis, key, { writable: true, configurable: true, value });
}
mock.module("@/components/cached-resource-image", () => ({ CachedResourceImage: ({ storageKey }: { storageKey: string }) => <span>{storageKey}</span> }));
const copied: unknown[] = [];
const submitted: BookAction[] = [];
const narrator = { id: "speech:nova", name: "Nova", model: "语音合成" };
let voiceOptions: BookNarrator[] = [narrator];
const audioReads: string[] = [];
let rejectAudio = false;
mock.module("@/services/api/resources", () => ({
    getResourceAccess: async (key: string) => ({ url: "/audio/" + key }),
    resolveResourceAccessURL: (url: string) => url,
    getResourceBlob: async (key: string) => {
        audioReads.push(key);
        if (rejectAudio) throw new Error("unavailable");
        return { arrayBuffer: async () => new ArrayBuffer(1) };
    },
}));
class Source {
    buffer: { length: number } | null = null;
    onended: (() => void) | null = null;
    connect = mock();
    start = mock();
    stop = mock();
    disconnect = mock();
}
const sources: Source[] = [];
let audioTime = 0;
class TestAudioContext {
    get currentTime() {
        return audioTime;
    }
    sampleRate = 8000;
    state = "running";
    createGain() {
        return { connect: mock(), disconnect: mock(), gain: { setValueAtTime: mock(), linearRampToValueAtTime: mock() } };
    }
    resume = mock(async () => {});
    suspend = mock(async () => {});
    close = mock(async () => {});
    createBufferSource() {
        const node = new Source();
        sources.push(node);
        return node;
    }
    async decodeAudioData() {
        return { numberOfChannels: 1, getChannelData: () => new Float32Array(800).fill(0.02) };
    }
    createBuffer(_: number, length: number) {
        return { length, duration: length / this.sampleRate, copyToChannel: mock() };
    }
}
Object.defineProperty(dom, "AudioContext", { value: TestAudioContext, configurable: true });
const quotes: BookAction[] = [];
const repairDraft: BookDraft = {
    id: "repair",
    revision: 12,
    stage: "proof",
    title: "小红伞",
    version: 0,
    dirty: true,
    page: 1,
    spent: 0,
    idea: { story: "雨天", nickname: "", count: 8, original: false, style: "watercolor" },
    pages: Array.from({ length: 9 }, (_, i) => ({
        id: String(i),
        text: "滴答",
        storageKey: "resource:" + i,
        scene: "雨天",
        review: i === 1 ? { issue: "还拿着伞", severity: "major" as const, suggestion: "移除手中的红伞" } : { issue: "", suggestion: "" },
    })),
};
const ready: BookCard = { id: "ready", title: "黄雨靴", version: 2, revision: 15, count: 8, stage: "ready", completed: 9, dirty: false, busy: false, favorite: false, archived: false, family: false, cover: "resource:cover" };
const published: BookDraft = { ...repairDraft, id: "published", stage: "ready", version: 1, dirty: false, pages: repairDraft.pages.map((p) => ({ ...p, review: undefined })) };
const cards: BookCard[] = [
    ready,
    { ...ready, id: "drawing", title: "一起走", version: 0, stage: "drawing", busy: true, completed: 4, work: { action: "finish", done: 3, total: 8, remainingSeconds: 95 } },
    { ...ready, id: "old", title: "旧书", archived: true },
    { ...ready, id: "sample", title: "小红伞", stage: "sample", version: 0, completed: 1 },
];
const account = { user: { id: "owner" }, features: { creditsEnabled: true, imageWorkbenchEnabled: true } };
mock.module("@/stores/use-user-store", () => ({ useUserStore: (select: (state: typeof account) => unknown) => select(account) }));
let ideaStorage: { raw: string } | undefined;
mock.module("@/lib/localforage-storage", () => ({
    localForageStorageForScope: () => ({
        getItem: async () => ideaStorage?.raw ?? null,
        setItem: async (_: string, value: string) => {
            if (ideaStorage) ideaStorage.raw = value;
        },
    }),
}));
const libraryRoles: RoleCard[] = ["圆圆", "栗栗"].map((name, i) => ({
    id: "role" + i,
    profileId: "profile" + i,
    disabled: false,
    characterLink: { id: "role" + i, versionId: "v1" },
    version: i + 1,
    revision: 4,
    spent: 0,
    stage: "ready",
    profile: { name, style: "watercolor", look: "圆耳朵", traits: "", relations: "", storageKey: "" },
}));
const savedRoles: RoleProfile[] = [];
const imported: unknown[] = [];
const generated: unknown[] = [];
const linkChanges: unknown[] = [];
const character = {
    asset: { id: "card", title: "果果", status: "confirmed" },
    character: {
        version: 3,
        versionId: "v3",
        definition: { appearance: "长耳朵", personality: "胆小" },
        representations: [
            { resourceId: "water", role: "primary", mediaType: "image" },
            { resourceId: "water", role: "three_view", mediaType: "image" },
            { resourceId: "clay", role: "outfit:book-clay", mediaType: "image" },
        ],
        voice: { profile: { id: "voice", name: "松果" } },
    },
};
mock.module("@/services/api/projects", () => ({
    listCharacters: async () => ({ characters: [character], hasMore: false }),
    getCharacter: async () => character,
    listVoiceProfiles: async () => ({ profiles: [{ id: "voice", name: "松果", language: "zh-CN" }] }),
}));
mock.module("@/services/api/picture-books", () => ({
    checkBookSpeech: async (id: string, _revision: number, _page: number, line: number) => (id === "lineSample" ? { available: true, text: line === 0 ? "滴" : "另外一句话", issue: line === 0 ? undefined : "可能多读" } : { available: false }),
    listBookNarrators: async () => voiceOptions,
    listRoles: async () => libraryRoles,
    setRoleEnabled: async (r: RoleCard, enabled: boolean) => ({ ...r, disabled: !enabled, revision: r.revision + 1 }),
    saveRole: async (profile: RoleProfile, role?: RoleCard, change?: unknown) => {
        linkChanges.push([role?.id, change]);
        savedRoles.push(profile);
        return { ...(role ?? libraryRoles[0]), id: role?.id ?? "new", profile };
    },
    importRole: async (source: unknown) => {
        imported.push(source);
        return libraryRoles[0];
    },
    quoteRole: async () => ({ amount: 4000000 }),
    generateRole: async (role: RoleCard, action: string, maxCost: number) => {
        generated.push([role.id, action, maxCost]);
        return role;
    },
    copyBook: async (id: string, revision: number, options: unknown) => {
        copied.push([id, revision, options]);
        return { ...repairDraft, id: "copy-new" };
    },
    startBook: async (idea: PictureBookIdea) => {
        created.push(idea);
        return { ...repairDraft, id: "series-new", idea };
    },
    saveBookPosition: async (_: string, position: BookPosition) => {
        positions.push(position);
        return position;
    },
    deleteBook: mock(),
    listBooks: async (published: boolean, _: AbortSignal, family: boolean) =>
        family ? [{ ...ready, family: true, progress: { page: 1, pageId: "one", finished: false, version: 2, readAt: "2026-12-31T12:00:00Z" } }] : published ? cards.filter((b) => b.version) : cards,
    bookRunning: (stage: string) => stage === "drawing",
    getBook: async (id: string) =>
        id === "lineSample"
            ? {
                  ...published,
                  id,
                  roles: [{ name: "圆圆", look: "小熊" }],
                  dialogue: {
                      voices: [narrator.id, "other"],
                      pages: published.pages.map((p, i) =>
                          i === 1
                              ? [
                                    { speaker: 0, end: 1 },
                                    { speaker: 1, end: 2 },
                                ]
                              : [{ speaker: 0, end: i ? p.text.length : published.title.length }],
                      ),
                  },
                  narration: { narrator, clips: {}, parts: { "1": [{ storageKey: "resource:first" }, { storageKey: "resource:second" }] } },
              }
            : id === "audioSample"
              ? { ...published, id, narration: { narrator, clips: { "1": { storageKey: "resource:sample" } } } }
              : id === "published"
                ? published
                : id === "blocked"
                  ? { ...published, id, publishedHold: true }
                  : id === "batch"
                    ? { ...repairDraft, id, stage: "drawing", work: cards[1].work, pages: repairDraft.pages.map((p, i) => ({ ...p, storageKey: i < 4 ? p.storageKey : "" })), page: 4 }
                    : id === "edits"
                      ? {
                            ...repairDraft,
                            id,
                            pages: repairDraft.pages.map((p, i) =>
                                i === 1
                                    ? { ...p, previousStorageKey: "resource:old" }
                                    : i === 2
                                      ? { ...p, review: { severity: "minor", issue: "位置变化", suggestion: "向左" } }
                                      : i === 3
                                        ? { ...p, safetyHold: true, review: { severity: "critical", issue: "危险动作", suggestion: "调整动作" } }
                                        : i === 4
                                          ? { ...p, checkImage: true, review: undefined }
                                          : p,
                            ),
                        }
                      : ["sample", "voicedSample", "wordlessSample", "sampleLine"].includes(id)
                        ? {
                              ...repairDraft,
                              id,
                              stage: "sample",
                              spent: 4100000,
                              speechNotes: id === "sampleLine" ? { "resource:a": { pending: true, other: { storageKey: "resource:retry" } }, "resource:b": { status: "different", issue: "个别字有差异" } } : undefined,
                              dialogue:
                                  id === "sampleLine"
                                      ? {
                                            solo: true,
                                            voices: [narrator.id],
                                            pages: [
                                                [{ speaker: 0, end: 3 }],
                                                [
                                                    { speaker: 0, end: 2 },
                                                    { speaker: 0, end: 3 },
                                                ],
                                            ],
                                        }
                                      : undefined,
                              narration:
                                  id === "sampleLine"
                                      ? { narrator, clips: {}, parts: { "1": [{ storageKey: "resource:a" }, { storageKey: "resource:b" }] } }
                                      : id === "voicedSample"
                                        ? { narrator, clips: { "1": { storageKey: "resource:voice-sample" } } }
                                        : undefined,
                              pages: repairDraft.pages.map((p, i) => ({ ...p, wordless: i === 1 && id === "wordlessSample", text: "故事" + i, storageKey: i === 1 ? p.storageKey : "", review: undefined })),
                          }
                        : { ...repairDraft, imageRoute: "chosen" },
    quoteBook: async (id: string, action: BookAction) => {
        quotes.push(action);
        if (action.action === "voiceSample") return { images: 0, audioPages: 1, audioAmount: 100000, amount: 100000, auditionPage: 1, remaining: 0, speechLines: [{ line: 0, text: "故事1", amount: 100000 }] };
        if (action.action === "narrateBook" || action.action === "narratePage")
            return {
                speechLines: action.action === "narratePage" ? [{ line: action.line ?? 0, text: action.line === 1 ? "答" : "滴答", amount: 100000 }] : undefined,
                amount: action.action === "narrateBook" ? 800000 : 100000,
                audioPages: action.action === "narrateBook" ? 8 : 1,
                images: 0,
                remaining: 0,
            };
        if (action.action === "finish") {
            if (action.coverOnly) return { amount: 4000000, images: 1, remaining: 0 };
            const plan = action.production;
            const audio = plan && plan.mode !== "read" ? (plan.audition ? 1 : id === "voicedSample" ? 8 : 9) : 0;
            const checks = plan?.review ? 9 : 0;
            return { amount: 32000000 + (audio + checks) * 100000, images: 8, remaining: audio === 1 ? 800000 : 0, audioPages: audio, auditionPage: 1, audioAmount: audio * 100000, checks, reviewAmount: checks * 100000 };
        }
        if (action.action === "repair" && action.imageRoute === "chosen") return { amount: 200000, images: 1, checks: 1, remaining: 0, imageRoute: "chosen", imageRoutes: [{ id: "chosen", label: "童画" }], imagePixels: "1024x1024" };
        return { amount: 4100000, images: 1, checks: 1, remaining: 0 };
    },
    updateBook: async (_: string, action: BookAction) => {
        submitted.push(action);
        if (action.action === "select" || action.action === "unselect") return { ...published, revision: action.revision + 1, family: action.action === "select" };
        return { ...repairDraft, stage: "drawing", revision: 13 };
    },
    readBook: async (id: string) => ({
        id,
        progress: id === "resume" ? { pageId: "one", version: 1, page: 1, finished: false } : undefined,
        version: 1,
        title: "黄雨靴",
        pages: [
            { id: "cover", text: "", storageKey: "resource:cover" },
            { id: "one", text: "啪嗒", storageKey: "resource:one" },
            { id: "two", text: "回家啦", storageKey: "resource:two" },
        ],
    }),
}));
const positions: BookPosition[] = [];
const created: PictureBookIdea[] = [];
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, Routes, Route } = await import("react-router");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { BookReader, ReadingView } = await import("@/pages/picture-books/reader");
const { BookEditor } = await import("@/pages/picture-books/editor");
const { SpeechStudio } = await import("@/pages/picture-books/speech-studio");
const { splitDialogue, dialogueFor } = await import("@/pages/picture-books/dialogue");
const { BookRoles } = await import("@/pages/picture-books/roles");
const { SeriesBook } = await import("@/pages/picture-books/series");
const { Inspiration } = await import("@/pages/picture-books/inspiration");
const { default: PictureBooksPage } = await import("@/pages/picture-books");
const { PageNotes, ProofPanel, RewriteTools } = await import("@/pages/picture-books/editorial");
afterAll(async () => {
    await dom.happyDOM.close();
});

test("家长按页查看角色、检查结果和改写候选，手动选择是否采纳", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const events: (number | string)[] = [];
    const book: BookDraft = {
        id: "story",
        revision: 4,
        stage: "proof",
        title: "黄雨靴",
        version: 0,
        dirty: true,
        page: 1,
        spent: 0,
        idea: { story: "小恐龙上学", nickname: "豆豆", count: 8, original: false, style: "watercolor" },
        roles: [
            { name: "豆豆", look: "黄雨靴" },
            { name: "妈妈", look: "米色围巾" },
        ],
        pages: Array.from({ length: 9 }, (_, index) => ({ id: String(index), text: index ? "跳水坑" : "", scene: "院子", storageKey: "resource:" + index, cast: ["豆豆"] })),
    };
    const page = book.pages[4];
    book.pages[1].review = { severity: "minor", issue: "左右手", suggestion: "换手" };
    book.pages[3].review = { severity: "major", issue: "道具位置", suggestion: "移动书包" };
    page.props = [{ name: "书包", holder: "妈妈", state: "背着", visible: false }];
    page.review = { severity: "critical", issue: "妈妈提前出现", suggestion: "只画豆豆" };
    const render = async () =>
        act(async () =>
            root.render(
                <>
                    <ProofPanel book={book} disabled={false} select={(index) => events.push(index)} review={() => events.push("review")} />
                    <PageNotes page={page} roles={book.roles} disabled={false} decide={(action) => events.push(action)} />
                    <RewriteTools page={page} disabled={false} suggest={(tone) => events.push(tone)} decide={(action) => events.push(action)} />
                </>,
            ),
        );
    const click = async (label: string) =>
        act(async () => {
            const target = Array.from(host.querySelectorAll("button")).find((el) => el.textContent?.includes(label));
            expect(target).toBeDefined();
            target!.click();
        });
    try {
        await render();
        expect(host.textContent).toContain("妈妈 · 本页不出镜");
        expect(host.textContent).toContain("妈妈提前出现");
        expect(host.querySelector('[aria-label="细节可选"]')?.textContent).toContain("第 1 页");
        expect(host.textContent).toContain("保留免费");
        expect(host.textContent).toContain("只画豆豆");
        expect(host.textContent).toContain("书包 · 不入画 · 妈妈持有 · 背着");
        expect(Array.from(host.querySelectorAll(".pb-proof .pb-ideas button"), (button) => button.textContent)).toEqual(["第 4 页 · 优先处理", "第 3 页 · 影响理解", "第 1 页 · 细节建议"]);
        expect(events).toEqual([]);
        for (const label of ["第 4 页", "检查剩余图文", "再短一点", "更有趣一点", "适合睡前讲", "加一点互动"]) await click(label);
        expect(events).toEqual([4, "review", "short", "playful", "bedtime", "interactive"]);
        page.proposal = "扑通！";
        await render();
        expect(host.textContent).toContain("扑通！");
        expect(host.textContent).not.toContain("再短一点");
        await click("保留原文");
        await click("采纳这句");
        expect(events.slice(-2)).toEqual(["dismiss", "accept"]);
        await click("修复并复查");
        await click("保留原图");
        expect(events.slice(-2)).toEqual(["repair", "keep"]);
        page.review.kept = true;
        await render();
        expect(host.textContent).not.toContain("妈妈提前出现");
        expect(host.textContent).not.toContain("修复并复查");
        expect(host.textContent).toContain("2 页值得再看看");
        await click("重新查看建议");
        expect(events.at(-1)).toBe("reopen");
    } finally {
        await act(async () => root.unmount());
    }
});

test("修复在家长确认合并费用后才提交一次", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const click = async (label: string) =>
        act(async () => {
            const button = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.includes(label));
            expect(button).toBeDefined();
            button!.click();
        });
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <BookEditor user="owner" id="repair" />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await Bun.sleep(20);
        });
        await click("修复并复查");
        await act(async () => {
            await Bun.sleep(30);
        });
        expect(quotes).toEqual([{ action: "repair", page: 1, revision: 12, imageRoute: "chosen" }]);
        expect(document.querySelector(".pb-quote")?.textContent).toContain("童画 · 1024×1024");
        expect(document.querySelector(".pb-quote")?.textContent).toContain("本次最多 0.2 积分");
        await act(async () => {
            document.querySelector<HTMLInputElement>(".ant-modal input[type=checkbox]")!.click();
        });
        await act(async () => {
            await Bun.sleep(30);
        });
        expect(quotes.at(-1)?.imageRoute).toBeUndefined();
        expect(submitted).toHaveLength(0);
        expect(document.querySelector(".pb-quote")?.textContent).toContain("本次最多 4.1 积分");
        expect(document.querySelector(".pb-quote")?.textContent).toContain("移除手中的红伞");
        await click("确认修复并复查");
        expect(submitted).toEqual([{ action: "repair", page: 1, revision: 12, maxCost: 4100000, pauseBeforePublish: false }]);
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("选择灵感要先确认，样张显示真实续作费用，书稿可免费总览和跳页", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const chosen: string[] = [];
    const before = submitted.length;
    const click = async (selector: string) =>
        act(async () => {
            const button = document.querySelector<HTMLButtonElement>(selector);
            expect(button).toBeTruthy();
            button!.click();
        });
    const render = async (id: string) => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <BookEditor key={id} user="owner" id={id} />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await Bun.sleep(20);
        });
        await act(async () => {
            await Bun.sleep(20);
        });
    };
    try {
        await act(async () => root.render(<Inspiration filled choose={(v) => chosen.push(v)} />));
        await click(".pb-prompts button");
        expect(document.querySelectorAll(".pb-inspiration > div button")).toHaveLength(8);
        await click(".pb-inspiration > div button:last-child");
        await click(".pb-inspiration section button:first-child");
        expect(chosen).toHaveLength(0);
        expect(document.body.textContent).toContain("替换现有故事");
        await click(".ant-modal-footer .ant-btn-primary");
        expect(chosen[0]).toContain("斑马线");
        await render("sample");
        expect(host.querySelector(".pb-sample")?.textContent).toContain("还需最多 32 积分");
        expect(host.querySelector(".pb-sample")?.textContent).toContain("合计最多 36.1 积分");
        expect(host.querySelectorAll(".pb-story-text button")).toHaveLength(8);
        expect(host.querySelector(".pb-sample .pb-illustration")?.textContent).toBe("resource:1");
        expect(host.querySelector(".pb-sample blockquote")?.textContent).toBe("故事1");
        expect(host.querySelector(".pb-editor")).toBeNull();
        await click(".pb-story-text summary");
        await click(".pb-story-text button:nth-of-type(3)");
        expect(host.querySelector<HTMLTextAreaElement>('[aria-label="修改内容"]')?.value).toBe("故事3");
        await click(".pb-page-copy .pb-options button:nth-last-child(2)");
        await act(async () =>
            Array.from(host.querySelectorAll("button"))
                .find((b) => b.textContent?.includes("回到样张"))!
                .click(),
        );
        expect(quotes.at(-1)).toEqual({ action: "finish", revision: 12 });
        await click(".pb-sample .ant-btn-primary");
        await act(async () => {
            await Bun.sleep(30);
        });
        expect(document.querySelector(".pb-quote")?.textContent).toContain("本次最多 32 积分");
        await click(".pb-completion-options > label input[type=checkbox]");
        await act(async () => {
            await Bun.sleep(35);
        });
        expect(quotes.at(-1)).toEqual({ action: "finish", revision: 12, coverOnly: true });
        expect(document.querySelector(".pb-completion-bill")?.textContent).toContain("本次最多 4 积分");
        await click(".pb-completion-options > label input[type=checkbox]");
        await act(async () => {
            await Bun.sleep(35);
        });
        expect(document.querySelector(".pb-completion-modes [aria-pressed=true]")?.textContent).toContain("亲子共读");
        await click(".pb-completion-modes button:nth-child(2)");
        for (let i = 0; i < 2; i++)
            await act(async () => {
                await Bun.sleep(35);
            });
        expect(quotes.at(-1)?.production).toMatchObject({ mode: "single", audition: true, narratorId: narrator.id, review: false, dialogue: { solo: true, voices: [narrator.id] } });
        expect(document.querySelector(".pb-completion-bill")?.textContent).toContain("本次最多 32.1 积分");
        expect(document.querySelector(".pb-completion-bill")?.textContent).toContain("其余配音预计 0.8 积分");
        await click(".pb-completion fieldset input[type=checkbox]");
        await act(async () => {
            await Bun.sleep(35);
        });
        expect(quotes.at(-1)?.production).toMatchObject({ mode: "single", audition: false });
        expect(document.querySelector(".pb-completion-bill")?.textContent).toContain("本次最多 32.9 积分");
        await click(".pb-completion-modes button:nth-child(3)");
        await act(async () => {
            await Bun.sleep(35);
        });
        expect(quotes.at(-1)?.production).toMatchObject({ mode: "cast", audition: false, dialogue: { voices: [narrator.id] } });
        expect(submitted.length).toBe(before);
        await click(".ant-modal-close");
        await render("proof");
        await act(async () =>
            Array.from(host.querySelectorAll("header button"))
                .find((b) => b.textContent?.includes("试读书稿"))!
                .click(),
        );
        expect(host.querySelector(".pb-reader")?.textContent).toContain("试读");
        await click(".pb-reader nav .pb-options button");
        expect(host.querySelectorAll(".pb-overview button")).toHaveLength(9);
        await click('[aria-label="跳到第 7 页"]');
        expect(host.querySelector(".pb-spread")?.textContent).toContain("resource:7");
        await click(".pb-reader nav > button");
        expect(host.querySelector(".pb-editor")).toBeTruthy();
        expect(submitted.length).toBe(before);
        expect(positions).toHaveLength(0);
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("有声样张单独确认，只听第 1 页，续作跳过原录音并默认手动入库", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const client = new QueryClient();
    const root = createRoot(host);
    const before = submitted.length;
    async function settle() {
        for (let i = 0; i < 2; i++)
            await act(async () => {
                await Bun.sleep(30);
            });
    }
    async function render(id: string) {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <BookEditor key={id} user="owner" id={id} />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await settle();
    }
    async function click(selector: string) {
        await act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
        await settle();
    }
    try {
        await render("sampleLine");
        expect(host.querySelector<HTMLButtonElement>(".pb-sample .ant-btn-primary")?.disabled).toBe(true);
        await click(".pb-sample-voice .pb-check-row > .pb-options button");
        expect(quotes.at(-1)).toMatchObject({ action: "narratePage", page: 1, line: 1, multi: true, narratorId: narrator.id });
        await click(".ant-modal-close");
        expect(submitted.length).toBe(before);
        const retry = '.pb-sample-voice button[aria-label$="再录一次，查看报价"]';
        await click(retry);
        expect(quotes.at(-1)).toMatchObject({ action: "narratePage", page: 1, line: 0, multi: true, narratorId: narrator.id, replacePending: true });
        expect(document.querySelector(".pb-quote")?.textContent).toContain("成功后替换上一次的新录音");
        await click(".ant-modal-close");
        expect(submitted.length).toBe(before);
        await render("wordlessSample");
        expect(host.querySelector(".pb-sample-voice")).toBeNull();
        await render("sample");
        await click(".pb-sample-voice button");
        expect(quotes.at(-1)).toMatchObject({ action: "voiceSample", page: 1, production: { mode: "single", review: false, audition: true, narratorId: narrator.id } });
        expect(document.querySelector(".pb-completion")?.textContent).toContain("旁白 · 故事1");
        expect(document.querySelector(".pb-completion")?.textContent).not.toContain("剩余插画");
        await click(".ant-modal-close");
        expect(submitted.length).toBe(before);
        await click(".pb-sample-voice button");
        await click(".ant-modal-footer .ant-btn-primary");
        expect(submitted.slice(before)).toMatchObject([{ action: "voiceSample", page: 1, maxCost: 100000 }]);
        await render("voicedSample");
        await click(".pb-sample-voice .pb-listen button");
        expect(audioReads.at(-1)).toBe("resource:voice-sample");
        await click(".pb-sample .ant-btn-primary");
        expect(document.querySelector(".pb-completion-bill")?.textContent).toContain("剩余配音 · 8 页");
        await click(".ant-modal-footer .ant-btn-primary");
        expect(submitted.at(-1)).toMatchObject({ action: "finish", maxCost: 32800000, pauseBeforePublish: true, production: { mode: "single", narratorId: narrator.id, audition: false } });
        await render("sampleLine");
        await click(retry);
        await click(".ant-modal-footer .ant-btn-primary");
        expect(submitted.at(-1)).toMatchObject({ action: "narratePage", page: 1, line: 0, maxCost: 100000, replacePending: true });
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("绘本导航在工作台、角色和书架间切换，当前标签与页面一致", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const active = () => host.querySelector('header a[aria-current="page"]')?.textContent;
    const visit = async (path: string) => {
        await act(async () => host.querySelector<HTMLAnchorElement>(`header a[href="${path}"]`)!.click());
        await act(async () => {
            await Bun.sleep(20);
        });
    };
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter initialEntries={["/picture-books"]}>
                        <Routes>
                            <Route path="/picture-books">
                                <Route index element={<PictureBooksPage />} />
                                <Route path="roles" element={<PictureBooksPage roles />} />
                                <Route path="shelf" element={<PictureBooksPage shelf />} />
                                <Route path=":id" element={<PictureBooksPage />} />
                            </Route>
                        </Routes>
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        expect(active()).toBe("绘本工作台");
        expect(Array.from(host.querySelectorAll("header nav a"), (a) => a.textContent)).toEqual(["我的角色", "绘本书架"]);
        expect(host.querySelector("header nav [aria-current]")).toBeNull();
        await visit("/picture-books/roles");
        expect(active()).toBe("我的角色");
        expect(host.querySelector(".pb-roles")?.textContent).toContain("圆圆");
        await visit("/picture-books/shelf");
        expect(active()).toBe("绘本书架");
        expect(host.querySelector(".pb-roles")).toBeNull();
        expect(host.querySelector(".pb-cards h3")?.textContent).toBe("黄雨靴");
        expect(host.querySelector('a[href="/assets"]')).toBeNull();
        expect(host.querySelector('.pb-library a[href="/picture-books"]')?.textContent).toBe("做绘本");
        await act(async () => host.querySelector<HTMLAnchorElement>('.pb-curate a[href="/picture-books/shelf?family=1"]')!.click());
        expect(host.querySelector('.pb-library[aria-label="亲子书架"]')).toBeTruthy();
        await visit("/picture-books/shelf");
        expect(active()).toBe("绘本书架");
        await visit("/picture-books/roles");
        expect(active()).toBe("我的角色");
        await visit("/picture-books");
        expect(active()).toBe("绘本工作台");
        expect(host.querySelector(".pb-composer")).toBeTruthy();
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("工作台展示制作进度、待确认样张和旧想法，书架只读已发布版本", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const render = async (shelf: boolean) => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter key={String(shelf)} initialEntries={[shelf ? "/picture-books/shelf" : "/picture-books?from=repair"]}>
                        <PictureBooksPage shelf={shelf} />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await Bun.sleep(20);
        });
    };
    const filter = async (name: string) =>
        act(async () => {
            Array.from(host.querySelectorAll<HTMLButtonElement>(".pb-filters button"))
                .find((el) => el.textContent?.startsWith(name))!
                .click();
        });
    try {
        await render(false);
        expect(host.querySelector(".pb-resume")?.getAttribute("href")).toBe("/picture-books/drawing");
        expect(host.textContent).toContain("插画 4 / 9");
        expect(host.querySelector(".pb-resume")?.textContent).toContain("预计还需约 2 分钟");
        expect(host.querySelector<HTMLDetailsElement>(".pb-settings")?.open).toBe(false);
        expect(host.querySelector(".pb-roster")?.textContent).toContain("创建角色");
        expect(host.querySelector<HTMLButtonElement>('[aria-label="归档 一起走"]')?.disabled).toBe(true);
        expect(host.querySelector("textarea")?.value).toBe("");
        expect(document.querySelector(".pb-origin")?.textContent).toBe("雨天");
        await act(async () => {
            document.querySelector<HTMLButtonElement>(".ant-modal-footer .ant-btn-primary")!.click();
        });
        expect(host.querySelector("textarea")?.value).toBe("雨天");
        await filter("待确认");
        expect(host.querySelectorAll("article")).toHaveLength(1);
        expect(host.querySelector("article h3")?.textContent).toBe("小红伞");
        const setList = async (shelf: boolean, books: BookCard[]) =>
            act(async () => {
                client.setQueryData(["picture-books", "owner", "list", shelf, false], books);
                await Bun.sleep(20);
            });
        await setList(false, [
            { ...ready, id: "drawing", revision: 16 },
            { ...ready, stage: "checking", busy: true },
        ]);
        expect(host.querySelector('[role="status"] a')?.getAttribute("href")).toBe("/picture-books/drawing/read");
        await setList(false, [{ ...ready, revision: 17 }]);
        expect(host.querySelector('[role="status"] a')?.getAttribute("href")).toBe("/picture-books/ready");
        expect(host.querySelector('[role="status"]')?.textContent).toContain("图文检查完成");
        await render(true);
        expect(host.querySelectorAll("article")).toHaveLength(1);
        expect(host.querySelector("article a")?.getAttribute("href")).toBe("/picture-books/ready/read");
        await filter("收藏");
        expect(host.textContent).toContain("「收藏」里还没有绘本");
        await filter("已归档");
        expect(host.querySelector("article h3")?.textContent).toBe("旧书");
        expect(host.querySelector('[aria-label="移出归档 旧书"]')).toBeTruthy();
        await filter("全部");
        await setList(true, [{ ...ready, publishedHold: true }]);
        expect(host.querySelector("article .pb-pick")).toBeNull();
        expect(host.querySelector("article a")?.getAttribute("href")).toBe("/picture-books/ready");
        expect(host.textContent).toContain("查看适龄提示");
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("立即阅读在浏览器顶层打开，总览可跳页、继续读并返回书架", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const open = spyOn(dom.HTMLDialogElement.prototype, "showModal");
    const settle = async () =>
        act(async () => {
            await Bun.sleep(30);
        });
    const click = async (selector: string) => {
        const el = host.querySelector<HTMLElement>(selector);
        expect(el, selector).toBeTruthy();
        await act(async () => el!.click());
        await settle();
    };
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter initialEntries={["/picture-books/published"]}>
                        <Routes>
                            <Route path="/picture-books/:id" element={<PictureBooksPage />} />
                            <Route path="/picture-books/:id/read" element={<PictureBooksPage read />} />
                            <Route path="/picture-books/shelf" element={<PictureBooksPage shelf />} />
                        </Routes>
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await settle();
        await click(".pb-read-now");
        expect(open).toHaveBeenCalled();
        const dialog = host.querySelector<HTMLDialogElement>("dialog.pb-reader[open]");
        expect(dialog).toBeTruthy();
        await click(".pb-reader nav .pb-options button");
        expect(host.querySelectorAll(".pb-overview button")).toHaveLength(3);
        await click('[aria-label="跳到第 2 页"]');
        expect(host.querySelector(".pb-prose")?.textContent).toBe("回家啦");
        await click(".pb-reader nav .pb-options button");
        await click(".pb-reader nav .pb-options button");
        expect(host.querySelector(".pb-prose")?.textContent).toBe("回家啦");
        await click(".pb-reader nav a");
        expect(dialog!.open).toBe(false);
        expect(host.querySelector('.pb-library[aria-label="绘本书架"]')).toBeTruthy();
    } finally {
        open.mockRestore();
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("共读使用成书清单，支持键盘和触控按钮", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const client = new QueryClient();
    const click = async (label: string) =>
        act(async () => {
            const target = Array.from(host.querySelectorAll("button")).find((el) => el.textContent === label);
            expect(target).toBeDefined();
            target!.click();
        });
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter initialEntries={["/picture-books/book/read"]}>
                        <Routes>
                            <Route path="/picture-books/:id/read" element={<BookReader id="book" user="parent" />} />
                        </Routes>
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await Bun.sleep(10);
        });
        expect(host.textContent).toContain("resource:cover");
        await click("下一页");
        expect(host.textContent).toContain("啪嗒");
        await click("大字");
        expect(host.querySelector(".pb-prose")?.getAttribute("data-large")).toBe("true");
        await act(async () => {
            dom.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowRight" }));
        });
        expect(host.textContent).toContain("回家啦");
        await click("读完");
        expect(host.textContent).toContain("故事讲完啦");
        expect(positions.at(-1)).toEqual({ version: 1, pageId: "two", finished: true });
        await click("再读一遍");
        expect(positions.at(-1)).toEqual({ version: 1, pageId: "cover", finished: false });
        expect(host.textContent).toContain("resource:cover");
    } finally {
        await act(async () => root.unmount());
        client.clear();
    }
});

test("亲子书架仅有选书，打开时按页续读，朗读只用本机中文语音并取消过期回调", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const client = new QueryClient();
    const said: SpeechSynthesisUtterance[] = [];
    const engine = Object.assign(new dom.EventTarget(), {
        getVoices: () => [
            { lang: "zh-CN", localService: false },
            { lang: "zh-CN", localService: true },
        ],
        speak: (speech: SpeechSynthesisUtterance) => said.push(speech),
        cancel: mock(),
        pause: mock(),
        resume: mock(),
    });
    Object.defineProperty(dom, "speechSynthesis", { value: engine, configurable: true });
    Object.defineProperty(dom, "SpeechSynthesisUtterance", {
        value: class {
            constructor(public text: string) {}
        },
        configurable: true,
    });
    const click = async (label: string) =>
        act(async () => {
            Array.from(host.querySelectorAll("button"))
                .find((b) => b.textContent === label)!
                .click();
        });
    const render = async (path: string) => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter key={path} initialEntries={[path]}>
                        <Routes>
                            <Route path="/picture-books/shelf" element={<PictureBooksPage shelf />} />
                            <Route path="/picture-books/:id/read" element={<PictureBooksPage read />} />
                        </Routes>
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await Bun.sleep(25);
        });
    };
    try {
        await render("/picture-books/shelf?family=1");
        expect(host.querySelector("header nav")).toBeNull();
        expect(host.querySelector("header a")?.textContent).toBe("家长选书");
        expect(host.querySelectorAll("article")).toHaveLength(1);
        expect(host.querySelector(".pb-resume")?.getAttribute("href")).toBe("/picture-books/ready/read?family=1");
        expect(host.querySelector(".pb-tools")).toBeNull();
        const before = positions.length;
        await render("/picture-books/resume/read?family=1");
        expect(host.querySelector("nav a")?.getAttribute("href")).toBe("/picture-books/shelf?family=1");
        expect(host.textContent).toContain("啪嗒");
        expect(positions).toHaveLength(before);
        const picker = host.querySelector<HTMLSelectElement>('[aria-label="本次朗读风格"]')!;
        await act(async () => {
            picker.value = "bedtime";
            picker.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await click("听故事");
        expect(said[0].rate).toBeCloseTo(0.9);
        expect(said[0].volume).toBeLessThan(1);
        expect(said[0].voice?.localService).toBe(true);
        expect(said[0].text).toBe("啪嗒");
        await click("暂停");
        await click("继续听");
        expect(engine.pause).toHaveBeenCalledTimes(1);
        expect(engine.resume).toHaveBeenCalledTimes(1);
        await click("重听");
        await act(async () => {
            said[0].onend!(new Event("end") as SpeechSynthesisEvent);
        });
        expect(host.textContent).toContain("啪嗒");
        await act(async () => {
            said[1].onend!(new Event("end") as SpeechSynthesisEvent);
        });
        expect(said[2].text).toBe("回家啦");
        expect(said[2].rate).toBeCloseTo(0.9);
        expect(positions.at(-1)?.pageId).toBe("two");
        await click("上一页");
        await act(async () => {
            said[2].onend!(new Event("end") as SpeechSynthesisEvent);
        });
        expect(host.textContent).toContain("啪嗒");
        expect(engine.cancel).toHaveBeenCalledTimes(2);
        await click("自动翻页开");
        await click("听故事");
        await act(async () => {
            said[3].onend!(new Event("end") as SpeechSynthesisEvent);
        });
        expect(positions.at(-1)?.pageId).toBe("one");
        expect(host.textContent).toContain("听故事");
        await act(async () => host.querySelector<HTMLAnchorElement>(".pb-reader nav a")!.click());
        expect(host.querySelector('.pb-library[aria-label="亲子书架"]')).toBeTruthy();
    } finally {
        await act(async () => root.unmount());
        client.clear();
        Reflect.deleteProperty(dom, "speechSynthesis");
        Reflect.deleteProperty(dom, "SpeechSynthesisUtterance");
    }
});

test("AI 旁白先看试听报价，整书仅确认剩余页，未配置时仍可读书", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const client = new QueryClient();
    const root = createRoot(host);
    const settle = async () =>
        act(async () => {
            await Bun.sleep(35);
        });
    const render = async (id: string) => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter key={id} initialEntries={["/picture-books/" + id]}>
                        <Routes>
                            <Route path="/picture-books/:id" element={<PictureBooksPage />} />
                        </Routes>
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await settle();
    };
    const click = async (text: string) => {
        const button = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.replaceAll(" ", "").includes(text));
        expect(button, text).toBeTruthy();
        await act(async () => button!.click());
        await settle();
    };
    const before = submitted.length;
    try {
        voiceOptions = [];
        await render("published");
        await click("AI旁白");
        expect(host.textContent).toContain("暂无可用的旁白音色");
        expect(host.textContent).toContain("立即阅读");
        voiceOptions = [narrator];
        await act(async () => {
            await client.invalidateQueries({ queryKey: ["picture-books", "owner", "narrators"] });
        });
        await settle();
        await click("本页试听报价");
        expect(quotes.at(-1)).toMatchObject({ action: "narratePage", page: 1, narratorId: narrator.id });
        expect(document.querySelector(".pb-quote")?.textContent).toContain("0.1 积分");
        await click("取消");
        expect(submitted.length).toBe(before);
        await render("audioSample");
        await click("AI旁白");
        await settle();
        await click("试听本页");
        expect(audioReads.at(-1)).toBe("resource:sample");
        await click("停止");
        await click("检查全书配音");
        await settle();
        expect(host.querySelector(".pb-speech-check")?.textContent).toContain("台词尚未核对");
        rejectAudio = true;
        await click("检查全书配音");
        await settle();
        expect(host.querySelector(".pb-check-row")?.textContent).toContain("无法读取或解码录音");
        expect(host.querySelector(".pb-check-row")?.textContent).toContain("台词未核对");
        rejectAudio = false;
        await click("制作剩余8页");
        expect(document.querySelector(".pb-quote")?.textContent).toContain("0.8 积分");
        expect(submitted.length).toBe(before);
        await click("确认制作");
        expect(submitted.at(-1)).toMatchObject({ revision: 12, action: "narrateBook", narratorId: narrator.id, maxCost: 800000 });
        voiceOptions = [narrator, { ...narrator, id: "other", name: "Echo" }];
        await render("lineSample");
        await click("AI旁白");
        await settle();
        await click("检查全书配音");
        await settle();
        expect(host.querySelector(".pb-check-row")?.textContent).toContain("原文　答");
        expect(host.querySelector(".pb-check-row")?.textContent).toContain("另外一句话");
        await click("估算优先复听的1段重录费用");
        expect(host.textContent).toContain("重录上限合计 0.1 积分");
        expect(submitted.length).toBe(before + 1);
        await click("复听");
        expect(audioReads.at(-1)).toBe("resource:second");
        await act(async () => host.querySelector<HTMLButtonElement>('.pb-check-row button[aria-label$="重做报价"]')!.click());
        await settle();
        expect(document.querySelector(".pb-quote blockquote")?.textContent).toBe("答");
        expect(document.querySelector(".pb-quote")?.textContent).toContain("圆圆");
        expect(submitted.length).toBe(before + 1);
        await click("确认制作");
        expect(submitted.at(-1)).toMatchObject({ revision: 12, action: "narratePage", page: 1, line: 1, multi: true, maxCost: 100000 });
    } finally {
        voiceOptions = [narrator];
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("分角色配音按码点切分，明确的对白自动选人，遇到未知说话人等待确认", () => {
    const names = ["熊", "小熊"];
    expect(splitDialogue("团团把种子埋进土里，轻声说：“晚安！”", ["团团"])[1].speaker).toBe(1);
    expect(splitDialogue("妈妈蹲下来抱住圆圆，轻声说：“别怕。”", ["圆圆", "熊妈妈"])[1].speaker).toBe(2);
    expect(splitDialogue("桃桃把伞递给咚咚：“你拿着吧！”", ["咚咚", "桃桃"])[1].speaker).toBe(2);
    expect(splitDialogue("海浪“哗啦啦”翻了个跟头。", names)).toHaveLength(1);
    expect(splitDialogue("“圆圆，你看！”", ["圆圆", "栗栗"])[0].speaker).toBe(2);
    expect(splitDialogue("小熊说：“好呀！”", names)).toEqual([
        { end: 4, speaker: 0 },
        { end: 9, speaker: 2 },
    ]);
    expect(splitDialogue("「好呀！」小熊答道。", names)[0].speaker).toBe(2);
    expect(splitDialogue("🌱开花了。“咦？”", names)).toEqual([
        { end: 5, speaker: 0 },
        { end: 9, speaker: -1 },
    ]);
    expect(splitDialogue("叶子绿了。雨停了。", names)).toHaveLength(1);
    const book = {
        ...published,
        roles: libraryRoles.map((r) => r.profile),
        profiles: [
            { ...libraryRoles[0].profile, speechVoiceId: "echo" },
            { ...libraryRoles[1].profile, voiceProfileId: "sample" },
        ],
    };
    expect(dialogueFor(book, [narrator, { ...narrator, id: "echo" }]).voices).toEqual([narrator.id, "echo", ""]);
    const fresh = { ...book, profiles: [{ ...libraryRoles[0].profile, voiceProfileId: "shared" }, libraryRoles[1].profile] };
    const options = [{ ...narrator, id: "private", managed: true, profileId: "mine" }, narrator, { ...narrator, id: "new-route", profileId: "shared" }];
    expect(dialogueFor(fresh, options).voices.slice(0, 2)).toEqual([narrator.id, "new-route"]);
    const assigned = { voices: [narrator.id, "other", "private"], pages: [] };
    expect(dialogueFor({ ...fresh, dialogue: assigned }, options).voices).toEqual(assigned.voices);
});

test("相同档案合并模型，已入库试听只用于预览，保留私人音色与样本分组", async () => {
    const { characterVoiceChoices } = await import("@/components/character-voice-picker");
    const sample = { id: "file", name: "松果", provider: "sample", sampleResourceId: "audio", voiceKey: "file", language: "", timbre: "", compatibleModels: [], status: "active" };
    const choices = characterVoiceChoices(
        [sample],
        [
            { ...narrator, profileId: "same" },
            { ...narrator, profileId: "same", id: "other", model: "第二个模型", previewTitle: "原书", previewStorageKey: "resource:one" },
            { ...narrator, id: "personal", profileId: "mine", managed: true },
        ],
    );
    expect(choices).toHaveLength(3);
    expect(choices[0]).toMatchObject({ id: "same", sample: "one", previewTitle: "原书", models: [narrator.model, "第二个模型"] });
    expect(choices[1].group).toBe("我的声音");
    expect(choices[2]).toMatchObject({ group: "声音样本", sample: "audio", models: [] });
});
test("分角色分段、合并、免费保存后才能发起多段试听报价", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const save = mock((script: NonNullable<BookDraft["dialogue"]>) => script);
    const saveStyle = mock(() => {});
    const chooseTake = mock(() => {});
    const saveStart = mock(() => {});
    const saveStarts = mock((_starts: NonNullable<BookAction["starts"]>, _done: () => void) => {});
    const quote = mock(() => {});
    const book = { ...published, roles: libraryRoles.map((r) => r.profile), pages: published.pages.map((p, i) => (i === 1 ? { ...p, text: "圆圆说：“好呀！”" } : p)) };
    const render = async (value: BookDraft) => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <SpeechStudio selectTake={chooseTake} book={value} user="owner" disabled={false} save={save} saveStyle={saveStyle} saveStart={saveStart} saveStarts={saveStarts} quote={quote} />
                </QueryClientProvider>,
            ),
        );
    };
    const button = (title: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.replaceAll(" ", "") === title)!;
    const click = async (label: string) => act(async () => button(label).click());
    try {
        voiceOptions = [
            { ...narrator, profileId: "shared" },
            { ...narrator, id: "other", name: "Echo" },
            { ...narrator, id: "second", profileId: "shared" },
        ];
        await render(book);
        await act(async () => host.querySelector<HTMLButtonElement>(".pb-speech-toggle")!.click());
        await act(async () => {
            await Bun.sleep(40);
        });
        expect(button("简单模式").getAttribute("aria-pressed")).toBe("true");
        expect(button("分角色配音")).toBeUndefined();
        expect(host.querySelector('[aria-label="旁白语速"]')).toBeNull();
        await click("专业模式");
        await click("分角色配音");
        expect(host.querySelectorAll(".pb-utterance")).toHaveLength(2);
        expect(host.querySelectorAll(".pb-utterance")[1].textContent).toContain("圆圆");
        await click("拆分");
        await click("从这里分开");
        expect(button("保存配音分工").disabled).toBe(true);
        await click("活泼有趣");
        expect(button("保存朗读风格").disabled).toBe(true);
        await click("撤销风格调整");
        expect(host.textContent).toContain("需要指认说话人");
        await click("并入上段");
        await click("保存配音分工");
        const script = save.mock.calls[0][0];
        expect(script.pages[1]).toEqual([
            { end: 4, speaker: 0 },
            { end: 9, speaker: 1 },
        ]);
        expect(quote).toHaveBeenCalledTimes(0);
        await render({ ...book, dialogue: { ...script, voices: [narrator.id, "second", "other"] }, revision: book.revision + 1 });
        expect(host.textContent).toContain("旁白与角色正在使用同一种音色");
        await render({ ...book, dialogue: script, revision: book.revision + 1 });
        await click("本页试听报价");
        expect(quote).toHaveBeenCalledWith({ action: "narratePage", narratorId: narrator.id, page: 1, multi: true });
        await render({ ...book, dialogue: script, revision: book.revision + 2, narration: { narrator, clips: {}, parts: { "1": [{ storageKey: "resource:first", durationMs: 100 }, { storageKey: "resource:second" }] } } });
        await click("沉浸式故事");
        await click("舒缓");
        const slider = host.querySelector<HTMLInputElement>('[aria-label="圆圆语速"]')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(slider, "145");
            slider.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(button("重做本句报价").disabled).toBe(true);
        await click("保存朗读风格");
        expect(saveStyle).toHaveBeenCalledWith({ preset: "immersive", narratorRate: 120, characterRate: 120, roleRates: [145, 120], pause: "long" });
        await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="试听圆圆"]')!.click());
        expect(audioReads.at(-1)).toBe("resource:second");
        await click("试听本句");
        expect(audioReads.at(-1)).toBe("resource:first");
        const first = sources.at(-1)!;
        await act(async () => host.querySelectorAll<HTMLButtonElement>('button[aria-label$="试听本句"]')[1].click());
        expect(first.stop).toHaveBeenCalled();
        expect(first.buffer!.length).toBe(Math.round(800 / 1.2));
        expect(sources.at(-1)!.buffer!.length).toBe(Math.round(800 / 1.45));
        expect(audioReads.at(-1)).toBe("resource:second");
        expect(quote).toHaveBeenCalledTimes(1);
        await click("撤销风格调整");
        await click("调整起点");
        const offset = host.querySelector<HTMLInputElement>('[aria-label$="跳过开头"]')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(offset, "40");
            offset.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await click("从这里听");
        expect(sources.at(-1)!.buffer!.length).toBe(480);
        await click("保存起点");
        expect(saveStart).toHaveBeenCalledWith(1, 0, 40);
        expect(quote).toHaveBeenCalledTimes(1);
        await click("恢复从头");
        expect(button("保存起点").disabled).toBe(true);
        await click("取消");
        await click("重做本句报价");
        expect(quote).toHaveBeenLastCalledWith({ action: "narratePage", narratorId: narrator.id, page: 1, multi: true, line: 0 });
        expect(host.textContent).toContain("段前停顿");
        const sampled = {
            ...book,
            revision: book.revision + 3,
            pages: book.pages.map((p, i) => (i === 1 ? { ...p, text: "小车到了山谷。小熊举起提灯。" } : p)),
            narration: { narrator, clips: { "1": { storageKey: "resource:original" }, "2": { storageKey: "resource:keep" } } },
        };
        await render(sampled);
        await click("分句旁白");
        await click("保存旁白分句");
        const solo = save.mock.calls.at(-1)![0];
        expect(solo.solo).toBe(true);
        expect(solo.voices).toEqual([narrator.id]);
        expect(solo.pages[1]).toEqual([
            { speaker: 0, end: 7 },
            { speaker: 0, end: 14 },
        ]);
        expect(solo.pages[2]).toHaveLength(1);
        const track = { narrator, clips: {}, parts: { "1": [{ storageKey: "resource:first" }, { storageKey: "resource:second" }] } };
        await render({
            ...sampled,
            revision: book.revision + 4,
            dialogue: solo,
            narration: track,
            speechNotes: { "resource:second": { pending: true, other: { storageKey: "resource:new" } }, "resource:new": { status: "different", issue: "可能漏读", text: "小熊" } },
        });
        expect(host.textContent).toContain("待复听 1 段");
        await click("简单模式");
        expect(host.textContent).toContain("待复听 1 段");
        expect(button("试听新录音")).toBeTruthy();
        await click("再录一次·查看报价");
        const repeat = { action: "narratePage", page: 1, line: 1, multi: true, narratorId: narrator.id, replacePending: true };
        expect(quote).toHaveBeenLastCalledWith(repeat);
        await click("专业模式");
        expect(button("重做本页报价").disabled).toBe(true);
        await act(async () => host.querySelectorAll<HTMLButtonElement>(".pb-utterance")[1].querySelector<HTMLButtonElement>('button[aria-label$="重做本句报价"]')!.click());
        expect(quote).toHaveBeenLastCalledWith(repeat);
        await click("试听当前录音");
        expect(audioReads.at(-1)).toBe("resource:second");
        await click("试听新录音");
        expect(audioReads.at(-1)).toBe("resource:new");
        expect(chooseTake).not.toHaveBeenCalled();
        await click("采用新录音");
        expect(chooseTake).toHaveBeenCalledWith({ action: "useTake", page: 1, line: 1 });
        await click("保留当前");
        expect(chooseTake).toHaveBeenCalledWith({ action: "keepTake", page: 1, line: 1 });
        await render({ ...sampled, revision: book.revision + 5, dialogue: solo, narration: track, speechNotes: { "resource:second": { status: "different", issue: "可能漏读", text: "小熊" } } });
        await click("单句重做报价");
        expect(quote).toHaveBeenLastCalledWith({ action: "narratePage", page: 1, line: 1, multi: true, narratorId: narrator.id });
        await click("复听无误");
        expect(chooseTake).toHaveBeenCalledTimes(3);
        await render({ ...sampled, revision: book.revision + 6, speechNotes: { "resource:original": { pending: true, other: { storageKey: "resource:failed" } } } });
        await click("单旁白");
        await click("再录一次·查看报价");
        expect(quote).toHaveBeenLastCalledWith({ action: "narratePage", page: 1, multi: false, narratorId: narrator.id, replacePending: true });
        await click("按句修复报价");
        expect(quote).toHaveBeenLastCalledWith({ action: "narratePage", narratorId: narrator.id, page: 1, line: 0, multi: true, splitAt: [7] });
        expect(chooseTake).toHaveBeenCalledTimes(3);
        await render({ ...sampled, revision: book.revision + 7, dialogue: solo, narration: track });
        await click("分句旁白");
        const decoder = spyOn(TestAudioContext.prototype, "decodeAudioData").mockImplementation(async () => ({
            numberOfChannels: 1,
            getChannelData: () => new Float32Array(24000).fill(0.02, 160, 880).fill(0.12, 8000, 16000),
        }));
        try {
            const checkBook = { ...sampled, revision: book.revision + 6, dialogue: solo, narration: track };
            await render(checkBook);
            await click("简单模式");
            expect(host.querySelector(".pb-utterance")).toBeNull();
            await click("一键优化全书");
            expect(host.querySelector(".pb-quality-summary")?.textContent).toContain("免费优化 2");
            expect(host.textContent).toContain("配音质量报告");
            expect(button("免费应用起点")).toBeUndefined();
            await click("停止复听");
            expect(button("确认免费应用2段").disabled).toBe(true);
            expect(saveStarts).not.toHaveBeenCalled();
            await click("专业模式");
            expect(button("免费应用起点").disabled).toBe(true);
            await click("预览免费优化");
            await act(async () => sources.at(-1)!.onended!());
            expect(audioReads.at(-1)).toBe("resource:second");
            await act(async () => sources.at(-1)!.onended!());
            expect(button("免费应用起点").disabled).toBe(false);
            await click("确认免费应用2段");
            expect(saveStarts).toHaveBeenCalledTimes(1);
            expect(saveStarts.mock.calls[0][0]).toEqual([
                { page: 1, line: 0, startMs: 820 },
                { page: 1, line: 1, startMs: 820 },
            ]);
            await act(async () => saveStarts.mock.calls[0][1]());
            expect(host.textContent).toContain("已免费优化 2 段");
            await click("免费应用起点");
            expect(saveStart).toHaveBeenLastCalledWith(1, 0, 820);
            const parts = { "1": [{ ...track.parts[1][0], startMs: 820 }, track.parts[1][1]] };
            await render({ ...checkBook, revision: checkBook.revision + 1, narration: { ...track, parts } });
            expect(button("补查1段")).toBeTruthy();
            const reads = audioReads.length;
            await click("补查1段");
            expect(audioReads.slice(reads)).toEqual(["resource:first"]);
            expect(host.querySelector(".pb-quality-summary")?.textContent).toContain("免费优化 1");
        } finally {
            decoder.mockRestore();
        }
    } finally {
        voiceOptions = [narrator];
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("已保存的旁白按页播放，暂停、重听、切页、加载失败不触发生成", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    sources.length = 0;
    const pages = published.pages.slice(0, 3);
    const clips = Object.fromEntries(pages.map((p) => [p.id, { storageKey: "resource:audio" + p.id }]));
    const click = async (text: string) =>
        act(async () => {
            Array.from(host.querySelectorAll("button"))
                .find((b) => b.textContent === text)!
                .click();
        });
    const before = [quotes.length, submitted.length];
    try {
        await act(async () =>
            root.render(
                <MemoryRouter>
                    <ReadingView book={{ title: "小熊", pages, narration: { narrator, clips } }} />
                </MemoryRouter>,
            ),
        );
        await click("听故事");
        expect(audioReads.at(-1)).toBe("resource:audio0");
        await click("暂停");
        await click("继续听");
        expect(sources[0].start).toHaveBeenCalledTimes(1);
        const old = sources[0].onended!;
        await click("重听");
        expect(sources[0].stop).toHaveBeenCalledWith(0.012);
        await act(async () => old());
        expect(sources).toHaveLength(2);
        await act(async () => sources[1].onended!());
        expect(audioReads.at(-1)).toBe("resource:audio1");
        expect(sources[2].start.mock.calls[0][0]).toBeCloseTo(0.95, 5);
        await click("下一页");
        expect(sources[2].stop).toHaveBeenCalled();
        expect(sources[2].onended).toBeNull();
        rejectAudio = true;
        await click("听故事");
        rejectAudio = false;
        expect(host.textContent).toContain("旁白无法播放");
        const parts = Object.fromEntries(pages.map((p) => [p.id, [clips[p.id]]]));
        parts[pages[1].id].push({ storageKey: "resource:answer" });
        await act(async () =>
            root.render(
                <MemoryRouter key="multi">
                    <ReadingView book={{ title: "小熊", pages, narration: { narrator, clips: {}, parts } }} />
                </MemoryRouter>,
            ),
        );
        await click("听故事");
        await act(async () => sources[4].onended!());
        expect(audioReads.slice(-2)).toEqual(["resource:audio1", "resource:answer"]);
        expect(sources[5].buffer?.length).toBe(800 + 2800 + 800);
        audioTime = 1.72;
        await act(async () => sources[5].onended!());
        expect(audioReads.at(-1)).toBe("resource:audio2");
        expect(sources[6].start.mock.calls[0][0]).toBeCloseTo(0.95 + 0.55 + 0.62, 5);
        audioTime = 0;
        const unfinished = { ...parts, [pages[1].id]: [clips[pages[1].id], { storageKey: "" }] };
        await act(async () =>
            root.render(
                <MemoryRouter key="draft">
                    <ReadingView exitPreview={() => {}} book={{ title: "小熊", pages, narration: { narrator, clips: {}, parts: unfinished } }} />
                </MemoryRouter>,
            ),
        );
        await click("试听本页");
        expect(audioReads.at(-1)).toBe("resource:audio0");
        await act(async () => sources.at(-1)!.onended!());
        expect(host.textContent).toContain("试听本页");
        await click("下一页");
        expect(host.textContent).toContain("本页配音还没录齐");
        expect(host.textContent).not.toContain("试听本页");
        await click("下一页");
        await click("试听本页");
        expect(audioReads.at(-1)).toBe("resource:audio2");
        expect([quotes.length, submitted.length]).toEqual(before);
    } finally {
        await act(async () => root.unmount());
        rejectAudio = false;
    }
});

test("自动朗读只预取下一页，切到末页复用预取音频，预取失败可手动重听", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const pages = published.pages.slice(0, 3);
    const clips = Object.fromEntries(pages.map((p) => [p.id, { storageKey: "resource:pre" + p.id }]));
    const button = (name: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === name)!;
    const at = audioReads.length;
    try {
        await act(async () =>
            root.render(
                <MemoryRouter>
                    <ReadingView book={{ title: "预取", pages, narration: { narrator, clips } }} />
                </MemoryRouter>,
            ),
        );
        await act(async () => button("听故事").click());
        await act(async () => {
            await Bun.sleep(430);
        });
        expect(audioReads.slice(at)).toEqual(["resource:pre0", "resource:pre1"]);
        await act(async () => sources.at(-1)!.onended!());
        expect(audioReads.length - at).toBe(2);
        rejectAudio = true;
        await act(async () => {
            await Bun.sleep(430);
        });
        rejectAudio = false;
        expect(audioReads.at(-1)).toBe("resource:pre2");
        expect(host.textContent).not.toContain("无法播放");
        await act(async () => sources.at(-1)!.onended!());
        expect(host.textContent).toContain("无法播放");
        expect(audioReads.length - at).toBe(3);
        await act(async () => button("听故事").click());
        expect(audioReads.length - at).toBe(4);
        expect(button("暂停")).toBeDefined();
    } finally {
        rejectAudio = false;
        await act(async () => root.unmount());
    }
});

test("阅读倍速实时保留进度与暂停状态，跨页沿用且按用户记忆", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const pages = published.pages.slice(0, 3);
    const clips = Object.fromEntries(pages.map((p) => [p.id, { storageKey: "resource:" + p.id }]));
    const render = (user: string) =>
        act(async () =>
            root.render(
                <MemoryRouter key={user}>
                    <ReadingView user={user} book={{ title: "画册", pages, narration: { narrator, clips } }} />
                </MemoryRouter>,
            ),
        );
    const button = (name: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === name)!;
    const picker = () => host.querySelector<HTMLSelectElement>('[aria-label="阅读倍速"]')!;
    const rate = (v: string) =>
        act(async () => {
            picker().value = v;
            picker().dispatchEvent(new Event("change", { bubbles: true }));
        });
    try {
        await render("test-a");
        await act(async () => button("听故事").click());
        const before = audioReads.length;
        const old = sources.at(-1)!;
        audioTime = 0.05;
        await rate("1.25");
        expect(old.stop).toHaveBeenCalled();
        expect(old.onended).toBeNull();
        expect(sources.at(-1)!.start).toHaveBeenCalledWith(0, 0.04);
        await act(async () => button("暂停").click());
        await rate("2");
        expect(sources.at(-1)!.buffer?.length).toBe(400);
        expect(button("继续听")).toBeDefined();
        expect(audioReads).toHaveLength(before);
        await act(async () => button("继续听").click());
        await act(async () => sources.at(-1)!.onended!());
        expect(audioReads).toHaveLength(before + 1);
        expect(sources.at(-1)!.buffer?.length).toBe(400);
        const scheduled = sources.at(-1)!.start.mock.calls[0][0];
        expect(scheduled).toBeCloseTo(0.025 + 0.05 + 0.85 / 2, 5);
        await rate("1.5");
        expect(sources.at(-1)!.start).toHaveBeenCalledWith(scheduled, 0);
        await rate("2");
        await render("test-b");
        expect(picker().value).toBe("1");
        await render("test-a");
        expect(picker().value).toBe("2");
    } finally {
        audioTime = 0;
        await act(async () => root.unmount());
    }
});

test("另存、换画风、对比、无字和批量核对不发起付费请求", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const before = quotes.length;
    const editor = async (key: string) => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter key={key}>
                        <BookEditor id="edits" user="owner" />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await Bun.sleep(30);
        });
    };
    const click = async (label: string, selector = "button") =>
        act(async () => {
            const target = Array.from(document.querySelectorAll<HTMLButtonElement>(selector)).find((b) => b.textContent?.replaceAll(" ", "").includes(label));
            expect(target).toBeDefined();
            target!.click();
        });
    try {
        await editor("restyle");
        await click("另存为新书");
        await click("修改故事要求");
        expect(document.querySelector<HTMLTextAreaElement>('[aria-label="故事要求"]')!.value).toBe("雨天");
        await click("换整本画风");
        await click("立体黏土");
        await click("免费保存草稿");
        expect(copied.at(-1)).toEqual(["edits", 12, { mode: "restyle", style: "clay" }]);
        await editor("compare");
        await click("对比插画");
        expect(document.querySelector(".pb-compare")?.textContent).toContain("resource:old");
        expect(document.querySelector(".pb-compare")?.textContent).toContain("resource:1");
        await click("用上一张");
        expect(submitted.at(-1)).toEqual({ action: "restore", revision: 12, page: 1 });
        await editor("wordless");
        await click("改文字");
        expect(host.textContent).toContain("封面、第 1 页、第 2 页");
        await click("设为无字页");
        await click("清空正文并设为无字页");
        expect(submitted.at(-1)).toEqual({ action: "wordless", revision: 12, page: 1 });
        await editor("batch");
        expect(host.querySelector<HTMLButtonElement>("header .ant-btn-primary")?.disabled).toBe(true);
        await click("适龄风险", ".pb-proof button");
        expect(host.querySelector(".pb-page")?.textContent).not.toContain("保留原图");
        await click("批量保留原图");
        const boxes = document.querySelectorAll<HTMLInputElement>(".ant-modal input[type=checkbox]");
        expect(boxes).toHaveLength(2);
        await act(async () => boxes[1].click());
        await click("保留选中的1张");
        expect(submitted.at(-1)).toEqual({ action: "keepSelected", revision: 12, pages: [2] });
        await editor("check");
        await click("核对插画", ".pb-proof button");
        await click("已核对插画");
        expect(submitted.at(-1)).toEqual({ action: "checked", revision: 12, page: 4 });
        expect(quotes.length).toBe(before);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        client.clear();
    }
});

test("共读左右点按，遇到无字页只展示插画", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const pages = repairDraft.pages.map((p, i) => (i === 1 ? { ...p, wordless: true, text: "" } : p));
    const tap = async (x: number) =>
        act(async () => {
            const el = host.querySelector<HTMLElement>(".pb-spread")!;
            el.getBoundingClientRect = () => new dom.DOMRect(0, 0, 300, 320) as unknown as DOMRect;
            el.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, clientX: x }) as unknown as Event);
        });
    try {
        await act(async () =>
            root.render(
                <MemoryRouter>
                    <ReadingView book={{ title: "春天", pages }} />
                </MemoryRouter>,
            ),
        );
        await tap(280);
        expect(host.querySelector(".pb-prose")).toBeNull();
        expect(host.textContent).toContain("一起看图");
        await tap(150);
        expect(host.textContent).toContain("resource:1");
        await tap(10);
        expect(host.querySelector(".pb-prose")?.textContent).toContain("春天");
    } finally {
        await act(async () => root.unmount());
    }
});

test("系列新书只提交角色和版本，保留原来的书稿", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const book: BookDraft = {
        ...repairDraft,
        stage: "ready",
        version: 2,
        roles: [
            { name: "小兔", look: "长耳朵" },
            { name: "小熊", look: "圆耳朵" },
        ],
        pages: repairDraft.pages.map((p) => ({ ...p, cast: ["小兔", "小熊"] })),
    };
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <SeriesBook user="owner" book={book} />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => host.querySelector("button")!.click());
        await act(async () => document.querySelectorAll<HTMLButtonElement>('[aria-label="选择主角"] button')[1].click());
        const input = document.querySelector<HTMLTextAreaElement>('[aria-label="新故事"]')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")!.set!.call(input, "去海边看星星");
            input.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
        });
        await act(async () => document.querySelector<HTMLButtonElement>(".ant-modal-footer .ant-btn-primary")!.click());
        expect(created).toEqual([{ story: "去海边看星星", nickname: "小熊", count: 8, original: false, style: "watercolor", series: { bookId: "repair", version: 2, role: "小熊" } }]);
        expect(book.idea.story).toBe("雨天");
    } finally {
        await act(async () => root.unmount());
        host.remove();
        client.clear();
    }
});

test("角色库、成书保存、多角色选角及报价确认", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const render = async (node: React.ReactNode) => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>{node}</MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await Bun.sleep(35);
        });
    };
    const click = async (selector: string) =>
        act(async () => {
            const b = document.querySelector<HTMLButtonElement>(selector);
            expect(b, selector).toBeTruthy();
            b!.click();
        });
    const cmd = async (title: string) =>
        act(async () => {
            const b = [...host.querySelectorAll("button")].find((x) => x.textContent?.trim() === title);
            expect(b, title).toBeTruthy();
            b!.click();
        });
    const ok = () => click(".ant-modal-footer .ant-btn-primary");
    try {
        await render(<BookRoles book={{ ...repairDraft, version: 2, roles: [libraryRoles[0].profile], pages: repairDraft.pages.map((p) => ({ ...p, cast: ["圆圆"] })) }} user="owner" />);
        await click('[aria-label="保存到角色库 圆圆"]');
        expect(imported).toEqual([{ bookId: "repair", version: 2, role: "圆圆" }]);
        await render(<PictureBooksPage roles />);
        expect(host.querySelectorAll(".pb-roles article")).toHaveLength(2);
        await cmd("生成画像");
        await act(async () => {
            await Bun.sleep(35);
        });
        expect(document.querySelector(".ant-modal")?.textContent).toContain("4 积分");
        expect(generated).toHaveLength(0);
        await ok();
        expect(generated).toEqual([["role0", "portrait", 4000000]]);
        await cmd("编辑");
        await ok();
        expect(savedRoles[0].name).toBe("圆圆");
        await render(<PictureBooksPage />);
        await cmd("从角色库选择");
        await click(".pb-role-picker .pb-options button");
        await click(".pb-role-picker .pb-options button:nth-child(2)");
        await ok();
        await click('[aria-label="栗栗 · 配角"]');
        await click(".pb-roster input[type=checkbox]");
        const input = host.querySelector<HTMLTextAreaElement>('[aria-label="故事内容"]')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")!.set!.call(input, "一起看雪");
            input.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
        });
        await cmd("先看一页");
        expect(created.at(-1)).toMatchObject({
            nickname: "栗栗",
            characters: [
                { id: "role1", version: 2 },
                { id: "role0", version: 1 },
            ],
            onlySelected: true,
        });
    } finally {
        await act(async () => root.unmount());
        host.remove();
        client.clear();
    }
});

test("本机未提交的旧选角恢复为主体 ID 并保持角色版本和故事", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const idea = { ...repairDraft.idea, nickname: "圆圆", characters: [{ id: "profile0", version: 1 }] };
    ideaStorage = { raw: JSON.stringify(idea) };
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter initialEntries={["/picture-books"]}>
                        <PictureBooksPage />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await Bun.sleep(35);
        });
        expect(host.querySelector('[aria-label="圆圆 · 主角"]')).toBeTruthy();
        expect(JSON.parse(ideaStorage.raw)).toEqual({ ...idea, characters: [{ id: "role0", version: 1 }] });
    } finally {
        ideaStorage = undefined;
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("多角色选角可取消、单独移除和清空，移除主角后由下一位接替", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const click = async (selector: string) => {
        const button = document.querySelector<HTMLButtonElement>(selector);
        expect(button, selector).toBeTruthy();
        await act(async () => button!.click());
    };
    const open = () => click('.pb-roster [aria-label="从角色库选择"]');
    const pick = (n: number) => click(`.pb-role-picker .pb-options button:nth-child(${n})`);
    const confirm = () => click(".ant-modal-footer .ant-btn-primary");
    const lead = () => host.querySelector('.pb-roster [aria-pressed="true"]')?.getAttribute("aria-label");
    const nickname = () => host.querySelector<HTMLInputElement>(".pb-settings input")!;
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <PictureBooksPage />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await Bun.sleep(40);
        });
        await open();
        await pick(1);
        await pick(2);
        await click(".ant-modal-close");
        expect(lead()).toBeUndefined();
        await open();
        await pick(1);
        await pick(2);
        await confirm();
        await click(".pb-roster input[type=checkbox]");
        await open();
        await pick(1);
        await click(".ant-modal-footer .ant-btn-default");
        expect(lead()).toBe("圆圆 · 主角");
        await click('[aria-label="移除栗栗"]');
        expect(lead()).toBe("圆圆 · 主角");
        expect(host.querySelector('[aria-label="栗栗 · 配角"]')).toBeNull();
        await open();
        await pick(2);
        await confirm();
        await click('[aria-label="移除圆圆"]');
        expect(lead()).toBe("栗栗 · 主角");
        expect(nickname().value).toBe("栗栗");
        expect(host.querySelector<HTMLInputElement>(".pb-roster input")?.checked).toBe(false);
        await click('[aria-label="移除栗栗"]');
        expect(nickname().value).toBe("");
        expect(nickname().disabled).toBe(false);
        await open();
        await pick(1);
        await pick(2);
        await confirm();
        expect(host.querySelector<HTMLInputElement>(".pb-roster input")?.checked).toBe(true);
        await open();
        await pick(1);
        await confirm();
        expect(lead()).toBe("栗栗 · 主角");
        await open();
        await pick(1);
        await confirm();
        await click('[aria-label="清空选择"]');
        expect(lead()).toBeUndefined();
        expect(host.querySelector(".pb-roster input")).toBeNull();
        expect(host.querySelector(".pb-roster")?.textContent).toContain("不选择时由 AI 设计");
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("从素材库直达我的角色，缺少外貌时提示补填并沿用同一身份", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const appearance = character.character.definition.appearance;
    character.character.definition.appearance = "";
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter initialEntries={["/picture-books/roles?character=card"]}>
                        <Routes>
                            <Route path="/picture-books" element={<PictureBooksPage />} />
                            <Route path="/picture-books/roles" element={<PictureBooksPage roles />} />
                            <Route path="/picture-books/:id" element={<PictureBooksPage />} />
                        </Routes>
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await Bun.sleep(25);
        });
        await act(async () => {
            await Bun.sleep(25);
        });
        expect(host.querySelector('header nav a[aria-current="page"]')?.textContent).toBe("我的角色");
        expect(document.querySelector(".pb-source-card strong")?.textContent).toBe("果果");
        expect(document.querySelector('[aria-label="搜索通用角色"]')).toBeNull();
        await act(async () => document.querySelector<HTMLButtonElement>(".pb-source-card button")!.click());
        const submit = () => document.querySelector<HTMLButtonElement>(".ant-modal-footer .ant-btn-primary")!;
        expect(submit().disabled).toBe(true);
        expect(document.querySelector(".pb-role-form")?.textContent).toContain("请先补充角色外貌");
        const input = document.querySelector<HTMLTextAreaElement>(".pb-role-form textarea")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")!.set!.call(input, "一只长耳朵的灰兔");
            input.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
        });
        expect(document.querySelector(".pb-role-form")?.textContent).not.toContain("请先补充角色外貌");
        expect(submit().disabled).toBe(false);
        await act(async () => submit().click());
        expect(savedRoles.at(-1)?.look).toBe("一只长耳朵的灰兔");
        expect(linkChanges.at(-1)).toEqual([undefined, { characterLink: { id: "card", versionId: "v3" } }]);
    } finally {
        character.character.definition.appearance = appearance;
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});

test("角色沿用基础身份、形象和声音，核对设定和恢复均不创建新角色", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const before = [submitted.length, quotes.length, generated.length];
    const settle = async () =>
        act(async () => {
            await Bun.sleep(40);
        });
    const render = async (roles: boolean) => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <PictureBooksPage roles={roles} />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await settle();
    };
    const click = async (label: string, selector = "button") => {
        const button = Array.from(document.querySelectorAll<HTMLElement>(selector)).find((b) => b.textContent?.replaceAll(" ", "").startsWith(label));
        expect(button, label).toBeTruthy();
        await act(async () => button!.click());
        await settle();
    };
    const link = { characterLink: { id: "card", versionId: "v3" } };
    const original = libraryRoles[0];
    try {
        await render(false);
        await click("从角色库选择");
        await click("从素材库选择通用角色");
        await click("用于绘本");
        expect(document.querySelectorAll(".pb-source-images button")).toHaveLength(2);
        expect(document.querySelector(".pb-role-voice")?.textContent).toContain("松果");
        await click("更换声音");
        expect(document.querySelectorAll(".pb-role-voice .ant-select")).toHaveLength(1);
        expect(document.querySelector(".pb-role-voice")?.textContent).not.toContain("绘本配音 · 默认音色");
        expect(document.querySelector(".pb-role-voice .ant-select")?.textContent).toContain("松果");
        await click("立体黏土", ".pb-role-form button");
        expect(document.querySelector(".pb-profile-top .pb-portrait")?.textContent).toBe("resource:clay");
        await click("保存并使用");
        expect(savedRoles.at(-1)).toMatchObject({ name: "果果", look: "长耳朵", traits: "胆小", voiceProfileId: "voice", style: "clay", storageKey: "resource:clay", variants: { watercolor: { storageKey: "resource:water" } } });
        expect(linkChanges.at(-1)).toEqual([undefined, link]);
        libraryRoles[0] = { ...original, id: "card", characterLink: { id: "card", versionId: "v2" } };
        await render(true);
        await click("核对基础档案");
        expect(document.querySelector(".pb-source-card")?.textContent).toContain("基础档案已更新");
        await click("核对设定");
        await click("移除声音");
        await click("保存绘本设定");
        expect(savedRoles.at(-1)).toMatchObject({ name: "果果", look: "长耳朵" });
        expect(savedRoles.at(-1)?.voiceProfileId).toBeUndefined();
        expect(savedRoles.at(-1)?.speechVoiceId).toBeUndefined();
        expect(linkChanges.at(-1)).toEqual(["card", link]);
        await click("编辑");
        expect(document.querySelector(".pb-role-form")?.textContent).toContain("只更新绘本设定");
        await click("保存角色");
        expect(linkChanges.at(-1)).toEqual(["card", undefined]);
        await click("移出");
        await click("移出", ".ant-popconfirm .ant-btn-primary");
        expect(host.querySelectorAll(".pb-roles article")).toHaveLength(1);
        await click("已移出");
        await click("恢复到我的角色");
        expect(host.querySelectorAll(".pb-roles article")).toHaveLength(2);
        expect(host.querySelector('.pb-roles a[href="/picture-books?role=card"]')).toBeTruthy();
        expect([submitted.length, quotes.length, generated.length]).toEqual(before);
    } finally {
        libraryRoles[0] = original;
        await act(async () => root.unmount());
        host.remove();
        client.clear();
    }
});

test("本轮进度、成书阅读与选书，已标记风险的版本不提供选书入口", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const before = quotes.length;
    const settle = async () =>
        act(async () => {
            await Bun.sleep(35);
        });
    const render = async (id: string) => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <BookEditor key={id} user="owner" id={id} />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await settle();
    };
    try {
        await render("batch");
        expect(host.querySelector(".pb-progress")?.textContent).toContain("本轮还剩 5 张 · 预计还需约 2 分钟");
        await render("blocked");
        expect(host.querySelector(".pb-published")).toBeNull();
        expect(host.textContent).toContain("无法加入亲子书架");
        await render("published");
        expect(host.querySelector(".pb-published .pb-illustration")?.textContent).toBe("resource:0");
        expect(host.querySelector(".pb-read-now")?.getAttribute("href")).toBe("/picture-books/published/read");
        for (const [i, action] of ["select", "unselect"].entries()) {
            await act(async () => host.querySelector<HTMLButtonElement>(".pb-published .pb-pick")!.click());
            await settle();
            expect(submitted.at(-1)).toEqual({ action, revision: 12 + i });
            expect(host.querySelector(".pb-pick")?.getAttribute("aria-pressed")).toBe(String(i === 0));
            expect(!!host.querySelector('a[href="/picture-books/shelf?family=1"]')).toBe(i === 0);
        }
        await act(async () =>
            Array.from(host.querySelectorAll("button"))
                .find((b) => b.textContent?.includes("编辑图文"))!
                .click(),
        );
        expect(host.querySelector(".pb-editor")).toBeTruthy();
        expect(quotes.length).toBe(before);
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
    }
});
