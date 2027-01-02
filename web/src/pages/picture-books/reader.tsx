import { ArrowLeft, ChevronLeft, ChevronRight, LayoutGrid, RotateCcw, Type } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { readBook, saveBookPosition, type BookDialogue, type BookPosition, type ReadingBook } from "@/services/api/picture-books";
import { audioForPage } from "./dialogue";
import { Narration } from "./narration";
import { naturalStyle, presetKeys, presetStyle, readingStyles, sameReadingStyle } from "./reading-styles";

const playbackSpeeds = [0.75, 1, 1.15, 1.25, 1.3, 1.5, 1.75, 2];

function ReaderFrame({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        // 工作台顶栏在路由内容的层叠上下文之外，全屏阅读需要进入浏览器顶层。
        const dialog = ref.current!;
        dialog.showModal();
        return () => dialog.close();
    }, []);
    return (
        <dialog ref={ref} className="pb-reader" aria-label="绘本阅读" onCancel={(event) => event.preventDefault()}>
            {children}
        </dialog>
    );
}

export function BookReader({ user, id, family = false }: { user: string; id: string; family?: boolean }) {
    const shelf = family ? "/picture-books/shelf?family=1" : "/picture-books/shelf";
    const client = useQueryClient();
    const result = useQuery({ queryKey: ["picture-books", user, "read", id, family], queryFn: ({ signal }) => readBook(id, signal, family), retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, gcTime: 0 });
    const save = useMutation({
        scope: { id: "reading/" + user + "/" + id },
        mutationFn: (position: BookPosition) => saveBookPosition(id, position),
        onSuccess: () => {
            void client.invalidateQueries({ queryKey: ["picture-books", user, "list"] });
        },
    });
    if (!result.data)
        return (
            <ReaderFrame>
                <nav className="pb-row">
                    <Link to={shelf}>
                        <ArrowLeft />
                        书架
                    </Link>
                </nav>
                {result.error ? (
                    <p role="alert">
                        {result.error.message} <button onClick={() => void result.refetch()}>重新加载</button>
                    </p>
                ) : (
                    <p role="status">正在打开绘本…</p>
                )}
            </ReaderFrame>
        );
    const book = result.data;
    const mark = book.progress;
    const initial = mark && !mark.finished ? book.pages.findIndex((p) => p.id === mark.pageId) : 0;
    return (
        <ReadingView
            key={user + ":" + book.id + ":" + book.version}
            user={user}
            book={book}
            shelf={shelf}
            initial={initial}
            notice={initial < 0 ? "原来的页已移除，已回到封面" : mark && mark.version !== book.version ? "已更新至第 " + book.version + " 版" : initial > 0 ? "已接着上次的位置打开" : ""}
            saveError={save.error?.message}
            save={(index) => save.mutate({ version: book.version, pageId: book.pages[Math.min(index, book.pages.length - 1)].id, finished: index === book.pages.length })}
        />
    );
}

export function ReadingView({
    user,
    book,
    exitPreview,
    shelf = "/picture-books/shelf",
    initial = 0,
    notice,
    saveError,
    save,
}: {
    user?: string;
    book: Pick<ReadingBook, "title" | "pages" | "narration" | "readingStyle"> & { dialogue?: BookDialogue };
    exitPreview?: () => void;
    shelf?: string;
    initial?: number;
    notice?: string;
    saveError?: string;
    save?: (index: number) => void;
}) {
    const [overview, setOverview] = useState(false);
    const [index, setIndex] = useState(Math.max(0, initial));
    const previous = useRef(index);
    const [hint, setHint] = useState(notice);
    const [large, setLarge] = useState(false);
    const speedKey = user ? "picture-books:reader-speed:" + user : undefined;
    const [speed, setSpeed] = useState(() => {
        const value = speedKey ? Number(window.localStorage.getItem(speedKey)) : 1;
        return playbackSpeeds.includes(value) ? value : 1;
    });
    const savedStyle = book.readingStyle ?? naturalStyle;
    const custom = !sameReadingStyle(savedStyle, presetStyle(savedStyle.preset));
    const [override, setOverride] = useState<ReadingBook["readingStyle"]>();
    const start = useRef<{ x: number; y: number } | null>(null);
    const swiped = useRef(false);
    const content = useRef<HTMLDivElement>(null);
    const total = book.pages.length;
    const current = book.pages[index];
    const track = book.narration;
    const narrated = track && book.pages.every((p) => p.wordless || audioForPage(track, p.id));
    const partialPreview = !!exitPreview && !!track && !narrated;
    const pageClips = current && (narrated || partialPreview) ? audioForPage(track, current.id) : undefined;
    function turn(delta: number) {
        setIndex((i) => Math.max(0, Math.min(total, i + delta)));
    }
    useEffect(() => {
        function key(event: KeyboardEvent) {
            if (event.altKey || event.metaKey || event.ctrlKey || (event.target as HTMLElement)?.tagName === "SELECT") return;
            if (event.key === "Escape") {
                if (overview) setOverview(false);
                else exitPreview?.();
                return;
            }
            if (overview) return;
            if (event.key === "ArrowRight") turn(1);
            if (event.key === "ArrowLeft") turn(-1);
        }
        window.addEventListener("keydown", key);
        return () => window.removeEventListener("keydown", key);
    }, [total, overview, exitPreview]);
    useEffect(() => {
        content.current?.scrollTo(0, 0);
    }, [index]);
    useEffect(() => {
        if (previous.current !== index) {
            previous.current = index;
            setHint("");
            save?.(index);
        }
    }, [index, save]);
    return (
        <ReaderFrame>
            <nav className="pb-row">
                {exitPreview ? (
                    <button onClick={exitPreview}>
                        <ArrowLeft />
                        回到编辑
                    </button>
                ) : (
                    <Link to={shelf}>
                        <ArrowLeft />
                        书架
                    </Link>
                )}
                <strong>
                    {exitPreview && "试读 · "}
                    {book.title}
                </strong>
                <div className="pb-options">
                    <button aria-pressed={overview} onClick={() => setOverview(!overview)}>
                        <LayoutGrid />
                        {overview ? "继续读" : "总览"}
                    </button>
                    <button aria-label="放大文字" aria-pressed={large} disabled={overview || !current || current.wordless} onClick={() => setLarge((v) => !v)}>
                        <Type />
                        大字
                    </button>
                </div>
            </nav>
            {overview ? (
                <section className="pb-overview" aria-label="全书总览">
                    {book.pages.map((page, i) => (
                        <button
                            key={page.id}
                            aria-label={i ? "跳到第 " + i + " 页" : "跳到封面"}
                            aria-current={index === i ? "page" : undefined}
                            onClick={() => {
                                setIndex(i);
                                setOverview(false);
                            }}
                        >
                            <div className="pb-illustration">
                                <CachedResourceImage variant="thumbnail" storageKey={page.storageKey} alt="" fallback="插画加载失败" />
                            </div>
                            <strong>{i ? "第 " + i + " 页" : "封面"}</strong>
                            <p>{page.wordless ? "无字页" : i ? page.text : book.title}</p>
                        </button>
                    ))}
                </section>
            ) : current ? (
                <div
                    ref={content}
                    className="pb-reading-area"
                    onTouchStart={(e) => {
                        swiped.current = false;
                        const p = e.touches[0];
                        start.current = e.touches.length === 1 ? { x: p.clientX, y: p.clientY } : null;
                    }}
                    onTouchEnd={(e) => {
                        const p = start.current;
                        start.current = null;
                        if (!p) return;
                        const dx = e.changedTouches[0].clientX - p.x;
                        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(e.changedTouches[0].clientY - p.y) * 1.5) {
                            swiped.current = true;
                            turn(dx < 0 ? 1 : -1);
                        }
                    }}
                >
                    <article
                        className="pb-spread"
                        key={current.id}
                        data-wordless={current.wordless}
                        onPointerDown={() => {
                            swiped.current = false;
                        }}
                        onClick={(event) => {
                            if (swiped.current || window.getSelection()?.toString()) return;
                            const { left, width } = event.currentTarget.getBoundingClientRect();
                            const x = (event.clientX - left) / width;
                            if (x < 0.3) turn(-1);
                            else if (x > 0.7) turn(1);
                        }}
                    >
                        <div className="pb-illustration">
                            <CachedResourceImage eager storageKey={current.storageKey} alt={index ? "第 " + index + " 页插画" : "封面"} loadingFallback="正在加载…" fallback="插画加载失败" />
                        </div>
                        {!current.wordless && (
                            <div className="pb-prose" data-large={large}>
                                {index === 0 ? (
                                    <>
                                        <small>亲子共读</small>
                                        <h1>{book.title}</h1>
                                    </>
                                ) : (
                                    <p>{current.text}</p>
                                )}
                            </div>
                        )}
                    </article>
                </div>
            ) : (
                <div className="pb-end">
                    <h1>故事讲完啦</h1>
                    <button onClick={() => setIndex(0)}>
                        <RotateCcw />
                        再读一遍
                    </button>
                    {exitPreview ? <button onClick={exitPreview}>回到编辑</button> : <Link to={shelf}>回到书架</Link>}
                </div>
            )}
            {!overview && (
                <footer>
                    {current && !current.wordless && (
                        <div className="pb-reader-style">
                            <label>
                                朗读风格
                                <select
                                    aria-label="本次朗读风格"
                                    value={override?.preset ?? (custom ? "saved" : savedStyle.preset)}
                                    onChange={(event) => {
                                        const value = presetKeys.find((key) => key === event.target.value);
                                        setOverride(value ? presetStyle(value) : undefined);
                                    }}
                                >
                                    {custom && <option value="saved">{readingStyles[savedStyle.preset].name} · 书中语速</option>}
                                    {presetKeys.map((key) => (
                                        <option key={key} value={key}>
                                            {readingStyles[key].name}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                倍速
                                <select
                                    aria-label="阅读倍速"
                                    value={speed}
                                    onChange={(event) => {
                                        const next = Number(event.target.value);
                                        setSpeed(next);
                                        if (speedKey) window.localStorage.setItem(speedKey, String(next));
                                    }}
                                >
                                    {playbackSpeeds.map((value) => (
                                        <option key={value} value={value}>
                                            {value}×
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <small>{speedKey ? "风格仅本次 · 倍速本机记忆" : "仅本次试读"}</small>
                        </div>
                    )}
                    {partialPreview && current && !current.wordless && !pageClips && <small role="status">本页配音还没录齐，可回到编辑逐句试听。</small>}
                    {saveError ? (
                        <small role="alert">
                            进度未同步 · {saveError} <button onClick={() => save?.(index)}>重试</button>
                        </small>
                    ) : (
                        hint && <small role="status">{hint}</small>
                    )}
                    <div className="pb-row">
                        <button disabled={!index} onClick={() => turn(-1)}>
                            <ChevronLeft />
                            上一页
                        </button>
                        {current?.wordless && !narrated ? (
                            <small>一起看图，手动翻页</small>
                        ) : (
                            current && (
                                <Narration
                                    speed={speed}
                                    readingStyle={override ?? savedStyle}
                                    page={index}
                                    text={index ? current.text : book.title}
                                    key={partialPreview ? index : "book"}
                                    preview={partialPreview && !!pageClips}
                                    voiceName={narrated || pageClips ? track?.narrator.name : undefined}
                                    multi={!!track?.parts && !!pageClips}
                                    clips={pageClips}
                                    nextClips={narrated && book.pages[index + 1] ? audioForPage(track, book.pages[index + 1].id) : undefined}
                                    lines={current.lines ?? book.dialogue?.pages[index] ?? undefined}
                                    wordless={current.wordless}
                                    next={() => turn(1)}
                                />
                            )
                        )}
                        <span aria-live="polite">{index === total ? "读完了" : index === 0 ? "封面" : index + " / " + (total - 1)}</span>
                        <button disabled={index === total} onClick={() => turn(1)}>
                            {index === total - 1 ? "读完" : "下一页"}
                            <ChevronRight />
                        </button>
                    </div>
                </footer>
            )}
        </ReaderFrame>
    );
}
