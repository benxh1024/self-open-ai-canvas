import { useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "antd";
import { Mic, BookHeart, BookOpen, PencilLine, Plus } from "lucide-react";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { audioForPage } from "./dialogue";
import { Narration, type Audition } from "./narration";
import type { SpeechSegment } from "./speech-review";
import { TakeReview } from "./take-review";
import type { BookDraft, TakeAction } from "@/services/api/picture-books";
import { pageIssue, pageLabel } from "./editorial";

type PreviewProps = { book: BookDraft; disabled: boolean; edit: (index: number) => void };

export function SamplePreview({
    book,
    disabled,
    edit,
    changeText,
    children,
    voiceSample,
    chooseTake,
    redoLine,
}: PreviewProps & { redoLine: (part: SpeechSegment) => void; voiceSample?: () => void; chooseTake: (action: TakeAction) => void; changeText: (index: number) => void; children: ReactNode }) {
    const page = book.pages[1];
    const player = useRef<Audition>(null);
    const track = book.narration;
    const clips = audioForPage(track, page.id);
    const choosing = clips?.some((c) => book.speechNotes?.[c.storageKey]?.pending);
    const proposal = book.pages.findIndex((p) => p.proposal);
    return (
        <section className="pb-preview pb-sample" aria-label="样张确认">
            <div className="pb-illustration">
                <CachedResourceImage storageKey={page.storageKey} eager alt="第 1 页样张" loadingFallback="正在取出样张…" fallback="样张加载失败" />
            </div>
            <div className="pb-decision">
                <small>第 1 页{page.cast?.length ? " · " + page.cast.join("、") : ""}</small>
                <blockquote>{page.wordless ? "这一页只看图，留给孩子自己讲。" : page.text}</blockquote>
                {voiceSample && !page.wordless && (
                    <div className="pb-sample-voice">
                        {track ? (
                            <>
                                <Narration
                                    ref={player}
                                    key={book.revision}
                                    preview
                                    multi={!!track.parts}
                                    page={1}
                                    text={page.text}
                                    clips={clips}
                                    lines={book.dialogue?.pages[1] ?? undefined}
                                    readingStyle={book.readingStyle}
                                    voiceName={track.narrator.name}
                                    next={() => {}}
                                />
                                {book.speechNotes && <TakeReview professional redo={track.parts || choosing ? redoLine : undefined} book={book} disabled={disabled} choose={chooseTake} listen={(part, clip) => player.current?.playLine(clip, part.line)} />}
                            </>
                        ) : (
                            <small>想听听这个故事？可选单人讲述或多角色演绎，只为第 1 页配音。</small>
                        )}
                        <div className="pb-options">
                            <Button icon={<Mic />} disabled={disabled || choosing} onClick={voiceSample}>
                                {!track ? "制作有声样张" : clips ? "重做样张配音" : "补齐样张配音"}
                            </Button>
                            <small>{track ? "沿用录音做完整本，已录片段不再收费。" : "单独报价，也可直接做完整本。"}</small>
                        </div>
                    </div>
                )}
                <h2>这幅画和角色，像你想的那样吗？</h2>
                <p>满意就保留这一页，接着画封面和其余 {book.idea.count - 1} 页。</p>
                {proposal >= 0 && (
                    <Button disabled={disabled} onClick={() => edit(proposal)}>
                        查看{pageLabel(proposal)}的改写建议
                    </Button>
                )}
                {children}
                <div className="pb-options">
                    <Button disabled={disabled} icon={<PencilLine />} onClick={() => edit(1)}>
                        调整样张
                    </Button>
                    <small>想换画风？点上方「另存为新书」。</small>
                </div>
            </div>
            <details className="pb-story-text">
                <summary>展开全书故事 · {book.idea.count} 页，点选改字</summary>
                {book.pages.slice(1).map((p, i) => (
                    <button key={p.id} disabled={disabled} onClick={() => changeText(i + 1)}>
                        <span>{pageLabel(i + 1)}</span>
                        <span>{p.wordless ? "无字页" : p.text}</span>
                        <PencilLine aria-hidden />
                    </button>
                ))}
            </details>
        </section>
    );
}

export function PublishedPreview({ book, disabled, edit, toggleFamily }: PreviewProps & { toggleFamily: () => void }) {
    const pending = book.pages.findIndex((p) => pageIssue(p) || p.proposal);
    return (
        <section className="pb-preview pb-published" aria-label="成书">
            <div className="pb-illustration">
                <CachedResourceImage storageKey={book.pages[0].storageKey} eager alt={book.title + "封面"} loadingFallback="正在取出封面…" fallback="封面加载失败" />
            </div>
            <div className="pb-decision">
                <small>
                    第 {book.version} 版 · 已保存到<Link to="/picture-books/shelf">绘本书架</Link>
                </small>
                <h2>现在一起读吗？</h2>
                <p>只有当前账号能读。请先看一遍图文，确认适合孩子再选入亲子书架。</p>
                {pending >= 0 && (
                    <Button disabled={disabled} onClick={() => edit(pending)}>
                        查看{pageLabel(pending)}的{pageIssue(book.pages[pending])?.label ?? "改写建议"}
                    </Button>
                )}
                <div className="pb-options">
                    <Link className="pb-read-now" to={"/picture-books/" + book.id + "/read"}>
                        <BookOpen />
                        立即阅读
                    </Link>
                    {!book.archived && (
                        <button className="pb-pick" aria-pressed={!!book.family} disabled={disabled} onClick={toggleFamily}>
                            <BookHeart />
                            {book.family ? "移出亲子书架" : "加入亲子书架"}
                        </button>
                    )}
                </div>
                {(book.archived || book.family) && (
                    <div className="pb-options" role="status">
                        {book.archived ? "已归档，移出归档后可选入亲子书架。" : book.family ? <Link to="/picture-books/shelf?family=1">已选入 · 打开亲子书架</Link> : null}
                    </div>
                )}
                <div className="pb-options">
                    <Button icon={<PencilLine />} disabled={disabled} onClick={() => edit(1)}>
                        编辑图文
                    </Button>
                    <Link to="/picture-books#new-book">
                        <Plus />
                        再做一本
                    </Link>
                </div>
            </div>
        </section>
    );
}
