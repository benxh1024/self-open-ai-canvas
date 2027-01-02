import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Checkbox, Input } from "antd";
import { ArrowLeft, BookOpen, CopyPlus, Eye, ImagePlus, PencilLine, RotateCcw, Sparkles } from "lucide-react";
import { AppModal } from "@/components/ui/product/app-modal";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { bookRunning, getBook, quoteBook, updateBook, type BookAction, type BookDraft, type RewriteTone } from "@/services/api/picture-books";
import { PageNotes, ProofPanel, RewriteTools, tones, pageIssue, pageLabel as label } from "./editorial";

import { PublishedPreview, SamplePreview } from "./book-preview";
import { credits, remainingTime, styles } from "./presentation";
import { ReadingView } from "./reader";
import { CompletionModal } from "./completion-modal";
import { BookRoles } from "./roles";
import { CopyBook } from "./copies";
import { SpeechStudio, type SpeechJob } from "./speech-studio";
import { mustReview, speechRedo } from "./speech-review";
import { SeriesBook } from "./series";
function progressText(book: BookDraft) {
    switch (book.stage) {
        case "narrating":
            return "正在制作" + label(book.page) + "配音…";
        case "writing":
            return "正在写故事…";
        case "binding":
            return "正在保存到绘本书架…";
        case "rewriting":
            return "正在改写" + label(book.page) + "…";
        case "checking":
            return "正在检查" + label(book.page) + "…";
        default:
            return "正在画" + label(book.page) + "…";
    }
}
type Job = SpeechJob | { action: "sample" | "voiceSample" | "finish" | "review" } | { action: "repair"; page: number; imageRoute?: string } | { action: "redraw"; page: number; text?: string } | { action: "rewrite"; page: number; tone: RewriteTone };

function quoteTitle(job: Job | null) {
    switch (job?.action) {
        case "narratePage":
            if (job.splitAt) return label(job.page) + " · 按句修复";
            if (job.line !== undefined) return label(job.page) + " · 第" + (job.line + 1) + "段配音";
            return label(job.page) + (job.multi ? " · 分段配音" : " · AI 旁白");
        case "narrateBook":
            return job.multi ? "完成分段配音" : "完成全书旁白";
        case "sample":
            return "先看一页";
        case "finish":
            return "做完整本";
        case "review":
            return "AI 图文检查";
        case "repair":
            return "修复并复查" + label(job.page);
        case "rewrite":
            return label(job.page) + " · " + tones[job.tone];
        case "redraw":
            return "重画" + label(job.page);
    }
}

export function BookEditor({ user, id }: { user: string; id: string }) {
    const client = useQueryClient();
    const key = ["picture-books", user, "draft", id];
    const [params, setParams] = useSearchParams();
    const [job, setJob] = useState<Job | null>(params.has("sample") ? { action: "sample" } : null);
    const [selection, select] = useState<number | null>(null);
    const editor = useRef<HTMLElement>(null);
    const [editing, setEditing] = useState<"sample" | "ready" | null>(null);
    const [preview, setPreview] = useState(false);
    const [dialog, setDialog] = useState<"compare" | "wordless" | null>(null);
    const [input, setInput] = useState<{ mode: "edit" | "redraw"; value: string } | null>(null);
    const result = useQuery({ queryKey: key, queryFn: ({ signal }) => getBook(id, signal), refetchInterval: (q) => (bookRunning(q.state.data?.stage) ? 2500 : false), retry: false, refetchOnWindowFocus: false });
    const book = result.data;
    const running = bookRunning(book?.stage);
    const configuring = job?.action === "finish" || job?.action === "voiceSample";
    const quote = useQuery({
        queryKey: ["picture-books", user, "quote", id, book?.revision, job],
        queryFn: () => quoteBook(id, { ...job!, revision: book!.revision }),
        enabled: !!job && !configuring && !!book && !running,
        retry: false,
        staleTime: Infinity,
    });
    const sampleReady = (book?.stage === "sample" || book?.stage === "failed") && !book.version && !!book.pages[1]?.storageKey && book.pages.filter((p) => p.storageKey).length === 1;
    const remaining = useQuery({
        queryKey: ["picture-books", user, "quote", id, book?.revision, { action: "finish" }],
        queryFn: () => quoteBook(id, { revision: book!.revision, action: "finish" }),
        enabled: !!book && !running && !!book.pages[1]?.storageKey && book.pages.some((p) => !p.storageKey) && (!job || job.action === "finish") && !mustReview(book).length,
        staleTime: 60_000,
        retry: false,
    });
    const update = useMutation({
        mutationFn: (action: BookAction) => updateBook(id, action),
        onSuccess: (value: BookDraft, action) => {
            if (action.action === "publish" || action.action === "finish" || action.action === "voiceSample" || action.action === "review") setEditing(null);
            client.setQueryData(key, value);
            void client.invalidateQueries({ queryKey: ["picture-books", user, "list"] });
            setDialog(null);
            setJob(null);
            setInput(null);
        },
        onError: () => {
            void result.refetch();
        },
    });
    useEffect(() => {
        if (params.has("sample")) setParams({}, { replace: true });
    }, [params, setParams]);
    useEffect(() => {
        if (book && !bookRunning(book.stage)) {
            void client.invalidateQueries({ queryKey: ["picture-books", user, "list"] });
            void client.invalidateQueries({ queryKey: ["picture-books", user, "read", id] });
        }
    }, [book?.stage, book?.version, id, user, client]);
    const back = (
        <Link to="/picture-books">
            <ArrowLeft />
            我的绘本
        </Link>
    );
    if (!book)
        return (
            <>
                {back}
                {result.error ? (
                    <p role="alert">
                        {result.error.message} <Button onClick={() => void result.refetch()}>重新加载</Button>
                    </p>
                ) : (
                    <p>正在取出书稿…</p>
                )}
            </>
        );
    const { pages, revision, stage } = book;
    const toReview = mustReview(book).length;
    const selected = selection ?? (book.error && pages[book.page] ? book.page : 1);
    const done = pages.filter((p) => p.storageKey).length;
    const complete = done === book.idea.count + 1;
    if (preview && complete) return <ReadingView book={book} exitPreview={() => setPreview(false)} />;
    const checked = pages.filter((p) => p.review).length;
    const page = pages[selected];
    const affected = pages.flatMap((p, i) => (Math.abs(i - selected) <= 1 && p.storageKey ? [label(i)] : []));
    const held = pages.some((p) => p.safetyHold);
    const published = complete && stage === "ready" && book.version > 0 && !book.dirty && !held && !book.publishedHold && !book.error;
    const decision = sampleReady ? "sample" : published ? "ready" : null;
    const previewing = decision !== null && editing !== decision;
    const text = selected === 0 ? book.title : page?.text;
    const disabled = running || update.isPending;
    function openJob(value: Job) {
        update.reset();
        setJob(value);
    }
    const styleName = styles.find(([style]) => style === book.idea.style)?.[1];
    function choosePage(i: number) {
        select(i);
        setEditing(decision);
        if (previewing || window.matchMedia("(max-width: 820px)").matches) window.requestAnimationFrame(() => editor.current?.scrollIntoView({ block: "start" }));
    }
    const action = !pages.length ? { action: "sample" as const } : !pages[1].storageKey ? { action: "redraw" as const, page: 1 } : { action: "finish" as const };
    return (
        <>
            <header className="pb-row">
                {back}
                <div className="pb-options">
                    {!running && <CopyBook book={book} user={user} disabled={!!input || disabled} />}
                    {complete && !running && book.dirty && (
                        <Button icon={<Eye />} disabled={!!input || disabled} onClick={() => setPreview(true)}>
                            试读书稿
                        </Button>
                    )}
                    {book.version > 0 && !published && !book.publishedHold && (
                        <Link to={"/picture-books/" + id + "/read"}>
                            <BookOpen />
                            读第 {book.version} 版
                        </Link>
                    )}
                    {!running &&
                        !sampleReady &&
                        (!complete ? (
                            <Button type="primary" icon={<Sparkles />} disabled={disabled || !!input} onClick={() => openJob(action)}>
                                {!pages.length ? "先看一页" : !pages[1].storageKey ? "生成样张" : done === 1 ? "做完整本" : "继续制作"}
                            </Button>
                        ) : book.dirty ? (
                            <Button type="primary" loading={update.isPending} disabled={!!input || held || !!toReview} onClick={() => update.mutate({ revision, action: "publish" })}>
                                {book.version ? "更新这本书" : "保存到绘本书架"}
                            </Button>
                        ) : null)}
                </div>
            </header>
            <div className="pb-row pb-heading">
                <h1>{book.title}</h1>
                <small>
                    {styleName} · 正文 {book.idea.count} 页 · 已用 {credits(book.spent)}
                </small>
            </div>

            {book.idea.series && (
                <p className="pb-series-note">
                    系列故事 · {book.idea.series.role} · 样张将参考原书第 {book.idea.series.version} 版的角色插画。
                </p>
            )}
            {book.publishedHold && !held && <p role="alert">书架上的版本有适龄风险，无法加入亲子书架。请复查并更新版本。</p>}
            {held && <p role="alert">图文检查标出了适龄风险，请在下方处理并复查。已发布版本如被标记，将无法加入亲子书架。</p>}
            {book.dirty && !!book.version && <p className="pb-series-note">更新版本后，如需在亲子书架展示，请重新选入。</p>}
            {!running && !sampleReady && toReview > 0 && (
                <p role="status" className="pb-series-note">
                    还有 {toReview} 段录音待确认。请展开下方配音区复听，确认后再保存到书架。
                </p>
            )}
            {complete && !held && !book.publishedHold && !book.work?.combined && (
                <SpeechStudio
                    key={id}
                    saveStyle={(readingStyle) => update.mutate({ action: "saveReadingStyle", revision, readingStyle })}
                    selectTake={(action) => update.mutate({ ...action, revision })}
                    saveStarts={(starts, onSuccess) => update.mutate({ action: "setLineStarts", revision, starts }, { onSuccess })}
                    saveStart={(page, line, startMs) => update.mutate({ action: "setLineStart", revision, page, line, startMs })}
                    save={(dialogue) => update.mutate({ action: "saveDialogue", revision, dialogue })}
                    user={user}
                    book={book}
                    disabled={disabled || !!input}
                    quote={openJob}
                />
            )}
            {previewing && published && <PublishedPreview book={book} disabled={disabled} edit={choosePage} toggleFamily={() => update.mutate({ revision, action: book.family ? "unselect" : "select" })} />}
            {previewing && sampleReady && (
                <SamplePreview
                    book={book}
                    voiceSample={held || book.publishedHold ? undefined : () => openJob({ action: "voiceSample" })}
                    redoLine={(part) => openJob(speechRedo(book, part))}
                    chooseTake={(action) => update.mutate({ ...action, revision })}
                    disabled={disabled}
                    edit={choosePage}
                    changeText={(i) => {
                        choosePage(i);
                        setInput({ mode: "edit", value: pages[i].text });
                    }}
                >
                    {toReview > 0 ? (
                        <p role="status">请先复听并确认上方 {toReview} 段录音，再做完整本。</p>
                    ) : remaining.error ? (
                        <p role="alert">
                            {remaining.error.message} <Button onClick={() => void remaining.refetch()}>重新询价</Button>
                        </p>
                    ) : remaining.data ? (
                        <p>
                            按默认渠道仅制作插画还需最多 <b>{credits(remaining.data.amount)}</b> · 含已用合计最多 {credits(remaining.data.amount + book.spent)}
                        </p>
                    ) : (
                        <p>正在核对剩余费用…</p>
                    )}
                    <Button type="primary" disabled={!!input || disabled || toReview > 0 || !remaining.data || remaining.isError || remaining.isFetching} onClick={() => openJob({ action: "finish" })}>
                        做完整本
                    </Button>
                </SamplePreview>
            )}
            {running ? (
                <div className="pb-progress" role="status">
                    <strong>{book.error || progressText(book)}</strong>
                    {book.error && <Link to="/tasks">查看任务</Link>}
                    {book.work && (
                        <p>
                            {book.work.combined ? (
                                "整本制作 · 已完成 " + book.work.done + " / " + book.work.total + " 项"
                            ) : (
                                <>
                                    本轮还剩 {book.work.total - book.work.done} {stage === "narrating" ? "段" : "张"}
                                </>
                            )}
                            {book.work.remainingSeconds ? " · " + remainingTime(book.work) : !book.work.done && book.work.total > 1 ? " · 首项完成后估算时间" : ""}
                        </p>
                    )}
                    {!book.error && <p>可以关闭页面，后台会继续。回到「我的绘本」查看进度和结果。</p>}
                    {book.work?.combined && <progress aria-label="整本制作进度" max={book.work.total} value={book.work.done} />}
                    {stage === "narrating" ? (
                        <>
                            {book.work && !book.work.combined && <progress max={book.work.total} value={book.work.done} />}
                            {book.work?.remainingBudget !== undefined && book.work.budget !== undefined && (
                                <p>
                                    本轮上限 {credits(book.work.budget)} · 已结算 {credits(book.work.budget - book.work.remainingBudget)} · 未结算额度 {credits(book.work.remainingBudget)}（含当前预留）
                                </p>
                            )}
                            <p>{done === 1 ? "只制作第 1 页配音，完成后回到样张试听。" : "已生成的页面会保留，全部配齐后可试读并更新版本。"}</p>
                        </>
                    ) : stage === "writing" ? (
                        <p>正在安排角色、场景和故事顺序，完成后会画出第 1 页。</p>
                    ) : stage === "drawing" && pages[book.page]?.storageKey ? (
                        <p>原图会保留，完成后可切换。</p>
                    ) : stage === "checking" ? (
                        <>
                            {!book.work?.combined && <progress max={pages.length} value={checked} />}
                            <p>
                                已检查 {checked} / {pages.length} 张，不会自动重画。
                            </p>
                        </>
                    ) : stage === "rewriting" ? (
                        <p>原文已保留，稍后可回来选择。</p>
                    ) : (
                        <>
                            {!book.work?.combined && <progress max={book.idea.count + 1} value={done} />}
                            <p>
                                已完成 {done} / {book.idea.count + 1} 张插画。
                            </p>
                        </>
                    )}
                    {!!pages.length && (stage === "drawing" || stage === "checking") && (
                        <div className="pb-steps" aria-label="逐页进度">
                            {pages.map((p, i) => (
                                <button
                                    key={p.id}
                                    aria-current={i === book.page ? "step" : undefined}
                                    data-ready={stage === "checking" ? !!p.review : !!p.storageKey}
                                    onClick={() => choosePage(i)}
                                    aria-label={label(i) + (i === book.page ? "制作中" : (stage === "checking" ? !!p.review : !!p.storageKey) ? "已完成" : "等待中")}
                                >
                                    {i || "封"}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            ) : book.error ? (
                <p role="alert">
                    {book.error} {pages.length > 0 && " · " + label(book.page)} <Link to="/tasks">查看任务</Link>
                </p>
            ) : book.version > 0 && book.dirty ? (
                <p>草稿已保存，书架仍保留第 {book.version} 版。</p>
            ) : null}
            {result.error && (
                <p role="alert">
                    {result.error.message} <Button onClick={() => void result.refetch()}>刷新进度</Button>
                </p>
            )}
            {update.error && !job && <p role="alert">{update.error.message}</p>}
            {complete && !running && (
                <ProofPanel key={revision} keepSelected={(pages) => update.mutate({ revision, action: "keepSelected", pages })} book={book} disabled={disabled || !!input} select={choosePage} review={() => openJob({ action: "review" })} />
            )}
            {!previewing && decision && (
                <Button
                    disabled={!!input || disabled}
                    icon={<ArrowLeft />}
                    onClick={() => {
                        setEditing(null);
                        select(null);
                    }}
                >
                    {sampleReady ? "回到样张" : "回到成书"}
                </Button>
            )}
            {!previewing &&
                (page ? (
                    <section className="pb-editor" ref={editor}>
                        <div className="pb-page" key={page.id}>
                            <div className="pb-illustration">
                                {page.storageKey ? (
                                    <CachedResourceImage storageKey={page.storageKey} eager alt={label(selected)} loadingFallback="正在取出插画…" fallback="插画加载失败" />
                                ) : (
                                    <div className="pb-empty">
                                        <ImagePlus />
                                        <p>{page.scene}</p>
                                    </div>
                                )}
                            </div>
                            <div className="pb-page-copy">
                                <small>
                                    {label(selected)}
                                    {page.wordless && " · 无字页"}
                                </small>
                                {input ? (
                                    <>
                                        <h3>{input.mode === "edit" ? "修改" + (selected ? "正文" : "书名") : "想怎样调整这幅画？"}</h3>
                                        <Input.TextArea
                                            aria-label="修改内容"
                                            autoFocus
                                            autoSize={{ minRows: 3, maxRows: 10 }}
                                            maxLength={input.mode === "edit" && !selected ? 60 : 600}
                                            value={input.value}
                                            onChange={(e) => setInput({ ...input, value: e.target.value })}
                                            placeholder="例如，让小恐龙穿回黄色雨靴"
                                        />
                                        {input.mode === "edit" && !!affected.length && <small>保存后请核对{affected.join("、")}的插画。旧检查结果会清除，不会自动重画。</small>}
                                        {input.mode === "edit" && book.narration?.clips[page.id] && <small>修改文字后会清除本页配音。</small>}
                                        {input.mode === "edit" && selected > 0 && book.narration?.parts?.[page.id] && (
                                            <small>只删一整段且能明确识别、其余段都已录好时，可保留其余录音。删掉末段时，上一段末尾的中文逗号可改为句号。其他改字会清除本页配音。</small>
                                        )}
                                        <div className="pb-options">
                                            {input.mode === "edit" && selected > 0 && !page.wordless && (
                                                <Button disabled={disabled} onClick={() => setDialog("wordless")}>
                                                    设为无字页
                                                </Button>
                                            )}
                                            <Button disabled={disabled} onClick={() => setInput(null)}>
                                                取消
                                            </Button>
                                            <Button
                                                loading={update.isPending}
                                                type="primary"
                                                disabled={disabled || !input.value.trim() || (input.mode === "edit" && input.value.trim() === text.trim())}
                                                onClick={() => (input.mode === "edit" ? update.mutate({ action: "edit", revision, page: selected, text: input.value }) : openJob({ action: "redraw", page: selected, text: input.value }))}
                                            >
                                                {input.mode === "edit" ? "保存文字" : "查看报价"}
                                            </Button>
                                        </div>
                                    </>
                                ) : (
                                    <>
                                        <p>{page.wordless ? "这一页只看图，留给孩子自己讲。" : text}</p>
                                        <PageNotes
                                            page={page}
                                            roles={book.roles}
                                            disabled={disabled}
                                            decide={(action) => (action === "repair" ? openJob({ action, page: selected, imageRoute: book.imageRoute }) : update.mutate({ revision, action, page: selected }))}
                                        />
                                        {!running && (
                                            <div className="pb-options">
                                                <Button disabled={disabled} icon={<PencilLine />} onClick={() => setInput({ mode: "edit", value: text })}>
                                                    {selected ? "改文字" : "改书名"}
                                                </Button>
                                                {page.storageKey && (
                                                    <Button disabled={disabled} icon={<ImagePlus />} onClick={() => setInput({ mode: "redraw", value: page.review?.kept ? "" : (page.review?.suggestion ?? "") })}>
                                                        换张画
                                                    </Button>
                                                )}
                                                {page.previousStorageKey && (
                                                    <Button disabled={disabled} icon={<RotateCcw />} onClick={() => setDialog("compare")}>
                                                        对比插画
                                                    </Button>
                                                )}
                                            </div>
                                        )}
                                        {!running && selected > 0 && !page.wordless && (
                                            <RewriteTools page={page} disabled={disabled} suggest={(tone) => openJob({ action: "rewrite", tone, page: selected })} decide={(action) => update.mutate({ action, revision, page: selected })} />
                                        )}
                                    </>
                                )}
                            </div>
                        </div>
                        <aside>
                            <h2>全书故事</h2>
                            {pages.map((p, i) => {
                                const issue = pageIssue(p);
                                return (
                                    <button key={p.id} aria-pressed={selected === i} disabled={!!input || update.isPending} onClick={() => choosePage(i)}>
                                        <span>{p.storageKey ? <CachedResourceImage variant="thumbnail" storageKey={p.storageKey} alt="" fallback={label(i)} /> : i || "封面"}</span>
                                        <div>
                                            <small>
                                                {label(i)}
                                                {p.proposal && " · 有新句子"}
                                                {issue && " · " + issue.label}
                                            </small>
                                            <p>{p.wordless ? "无字页" : i ? p.text : book.title}</p>
                                        </div>
                                    </button>
                                );
                            })}
                        </aside>
                    </section>
                ) : (
                    <div className="pb-empty">
                        <BookOpen />
                        <p>{book.idea.story}</p>
                        {!running && <Link to="/picture-books">换一个故事</Link>}
                    </div>
                ))}
            <BookRoles book={book} user={user} />
            {!running && !input && !!book.version && <SeriesBook book={book} user={user} />}
            {!running && !input && (
                <Link className="pb-copy" to={"/picture-books?from=" + encodeURIComponent(id)}>
                    <CopyPlus />
                    用原来的想法再做一本
                </Link>
            )}
            {dialog && page && (
                <AppModal
                    open
                    centered
                    width={dialog === "compare" ? 860 : 480}
                    title={label(selected) + (dialog === "compare" ? " · 对比插画" : " · 设为无字页")}
                    cancelText={dialog === "compare" ? "保留当前插画" : "取消"}
                    okText={dialog === "compare" ? "用上一张" : "清空正文并设为无字页"}
                    confirmLoading={update.isPending}
                    onCancel={() => {
                        if (!update.isPending) setDialog(null);
                    }}
                    onOk={() => update.mutate({ action: dialog === "compare" ? "restore" : "wordless", revision, page: selected })}
                >
                    {dialog === "compare" && page.previousStorageKey ? (
                        <>
                            <div className="pb-compare">
                                {[page.previousStorageKey, page.storageKey].map((storageKey, i) => (
                                    <figure key={i}>
                                        <CachedResourceImage eager storageKey={storageKey} alt={i ? "当前插画" : "上一张插画"} loadingFallback="正在取出插画…" fallback="插画加载失败" />
                                        <figcaption>{i ? "当前插画" : "上一张插画"}</figcaption>
                                    </figure>
                                ))}
                            </div>
                            <p>切换免费，换回后仍可再次对比。请对照正文核对插画。</p>
                            <p>{text}</p>
                        </>
                    ) : (
                        <p>将移除本页文字和改写候选，保留分镜及插画。阅读时只展示插画，朗读会停下等你翻页。以后可点「改文字」重新填写。</p>
                    )}
                    {update.error && <p role="alert">{update.error.message}</p>}
                </AppModal>
            )}
            {configuring && !running && (
                <CompletionModal
                    key={revision + job.action}
                    sampleOnly={job.action === "voiceSample"}
                    imageOptions={remaining.data?.imageRoutes}
                    book={book}
                    user={user}
                    pending={update.isPending}
                    error={update.error}
                    close={() => {
                        setJob(null);
                        update.reset();
                    }}
                    submit={(action) => update.mutate(action)}
                />
            )}
            <AppModal
                title={job?.action === "redraw" && !pages[job.page].storageKey ? "生成样张" : quoteTitle(job)}
                open={!!job && !configuring && !running}
                centered
                cancelText="取消"
                okText={job?.action === "narratePage" && job.splitAt ? "确认分句并制作" : job?.action === "repair" ? "确认修复并复查" : job?.action === "review" ? "确认检查" : job?.action === "rewrite" ? "生成候选句" : "确认制作"}
                confirmLoading={update.isPending}
                okButtonProps={{ disabled: !quote.data || quote.isFetching || quote.isError }}
                onCancel={() => {
                    if (!update.isPending) {
                        setJob(null);
                        update.reset();
                    }
                }}
                onOk={() => {
                    if (job && !configuring && quote.data) update.mutate({ ...job, revision, maxCost: quote.data.amount, pauseBeforePublish: false });
                }}
            >
                {job?.action === "narratePage" && job.line !== undefined && !job.splitAt && (job.emphasizeEnding || quote.data?.speechLines?.[0]?.text.endsWith("。")) && (
                    <Checkbox disabled={update.isPending} checked={!!job.emphasizeEnding} onChange={(e) => openJob({ ...job, emphasizeEnding: e.target.checked || undefined })}>
                        用感叹号朗读句末，只改本次配音
                    </Checkbox>
                )}
                {job?.action === "repair" && book.imageRoute && (
                    <Checkbox disabled={update.isPending} checked={!!job.imageRoute} onChange={(e) => openJob({ ...job, imageRoute: e.target.checked ? book.imageRoute : undefined })}>
                        沿用本书的插画渠道（取消后自动选择并重新报价）
                    </Checkbox>
                )}
                {quote.error ? (
                    <p role="alert">
                        {quote.error.message} <Button onClick={() => void quote.refetch()}>重新报价</Button>
                    </p>
                ) : quote.data ? (
                    <div className="pb-quote">
                        {job?.action === "narratePage" && (
                            <>
                                {job.splitAt ? (
                                    <>
                                        <p>
                                            把这段文字拆成 {quote.data.audioSegments} 句，沿用{book.narration?.narrator.name}。只制作下面的句子，其他录音保持不变。
                                        </p>
                                        <p>确认后保存分句和录音到书稿。可以切回上一版分句及其备选，书架不变。</p>
                                        {book.pageTakes?.[pages[job.page].id] && book.narration?.parts?.[pages[job.page].id]?.[job.line!]?.storageKey && <p role="alert">仅保留上一版分句。本次将用当前分句覆盖更早的分句备份。</p>}
                                    </>
                                ) : job.replacePending ? (
                                    <p>只重录这一段。成功后替换上一次的新录音，当前录音保留，试听后再选择。取消或制作失败，两条录音都保留。</p>
                                ) : (
                                    <p>
                                        {job.line !== undefined ? "只制作选中的一段。" : "只制作" + label(job.page) + "的配音。"}
                                        {job.line !== undefined && "已有录音会保留，复听后再选择。"}
                                    </p>
                                )}
                                <strong>实际发送给语音模型的文字</strong>
                                {quote.data.speechLines?.map(({ line, text, amount }) => {
                                    const speaker = job.multi ? book.dialogue?.pages[job.page]?.[line]?.speaker : 0;
                                    return (
                                        <div key={line} className="pb-speech-quote">
                                            <div className="pb-row">
                                                <small>
                                                    第 {line + 1} 段 · {speaker ? book.roles?.[speaker - 1].name : "旁白"}
                                                </small>
                                                <small>最多 {credits(amount)}</small>
                                            </div>
                                            <blockquote>{text}</blockquote>
                                        </div>
                                    );
                                })}
                                <small>合成时整理空白、独立对白的外层引号，段尾的冒号或逗号改为句号。书中原文不变。</small>
                            </>
                        )}
                        {job?.action === "narratePage" && job.line === undefined && !job.replacePending && (
                            <>
                                {book.narration &&
                                    (job.narratorId !== book.narration.narrator.id || !!job.multi !== !!book.narration.parts ? (
                                        <p role="alert">更换模式或旁白音色，首次生成成功会替换书稿中的整套配音，已发布版本保留。</p>
                                    ) : (
                                        (book.narration.clips[pages[job.page].id] || book.narration.parts?.[pages[job.page].id]?.every((c) => c.storageKey)) && <p>保留当前录音，新录音完成后可逐段试听并选择。</p>
                                    ))}
                            </>
                        )}
                        {job?.action === "narrateBook" && (
                            <p>
                                {job.multi ? "按已保存分工" : "用 " + book.narration?.narrator.name} 制作剩余 {quote.data.audioPages} 页{job.multi && "，共 " + quote.data.audioSegments + " 段"}
                                ，向语音模型发送对应文字。已完成的片段和无字页不计费。中断后可继续补齐。
                            </p>
                        )}
                        {job?.action === "sample" && (
                            <>
                                <strong>
                                    {styleName} · {book.idea.count} 页正文 + 封面
                                </strong>
                                <p>{book.idea.original ? "保留原文，按页安排画面" : "生成全书故事和角色设定"}，先画第 1 页。看完样张再决定是否继续。可选第 1 页配音，单独报价。</p>
                            </>
                        )}
                        {job?.action === "redraw" && <p>{pages[job.page].storageKey ? "只修改这一页，保留原图供切换。" : "沿用现有文字和分镜，以" + styleName + "生成第 1 页样张。封面和其余插画之后单独报价。"}</p>}
                        {job?.action === "repair" && (
                            <>
                                {quote.data.imageRoutes && (
                                    <p>
                                        插画渠道 · {quote.data.imageRoutes.find((route) => route.id === quote.data.imageRoute)?.label}
                                        {quote.data.imagePixels && " · " + quote.data.imagePixels.replace("x", "×")}
                                    </p>
                                )}
                                <p>{pages[job.page].review?.suggestion}</p>
                                <p>重画这 1 张插画，再检查新图 1 次。原图可恢复，正文和书架版本保持不变。若复查仍有问题，由你决定是否再改。</p>
                            </>
                        )}
                        {job?.action === "rewrite" && <p>结合前后文给这一页写一个候选句。你可以保留原文，插画不会变化。</p>}
                        {job?.action === "review" && <p>对照全书分镜和前后文，逐张检查 {quote.data.checks} 张插画，核对适龄性、人物、道具交接和故事衔接。不会自动重画。发现适龄风险时会暂停入库，涉及当前成书时会从亲子书架移出。</p>}
                        {(job?.action === "narratePage" || job?.action === "narrateBook") && <p>生成后自动在本机校对。每段保留当前与最近一条备选，重录成功会更新备选。</p>}
                        <h3>本次最多 {credits(quote.data.amount)}</h3>
                        {job?.action === "narrateBook" && <p>本轮共用总预算。按段预留，之前节省的额度可用于后续录音。剩余额度不足以预留下一段时，保留已完成的录音，等待重新报价。实际费用超出剩余额度时暂停核对。</p>}
                        {job?.action === "narratePage" && <p>每段单独设定费用上限，超出时暂停核对。</p>}
                        {(job?.action === "narratePage" || job?.action === "narrateBook") && <p>按秒计费时，每段至少预留 10 秒，按原始录音逐段向上取整到秒结算。未用预留会退回，播放倍速不影响计费。</p>}
                        {(job?.action === "sample" || (job?.action === "redraw" && !pages[job.page].storageKey)) && <p>含本次在内，整本图文预计 {credits(quote.data.amount + quote.data.remaining)}。另选的图文检查、改写和重画单独报价。</p>}
                        {job?.action === "repair" && (
                            <p>
                                含本次合计最多 {credits(book.spent + quote.data.amount)}。{!pages[job.page].safetyHold && "也可取消报价，免费保留原图。"}
                            </p>
                        )}
                        {job?.action !== "narratePage" && job?.action !== "narrateBook" && <p>故事与必要的参考图会发送至配置的模型服务，请勿提供孩子的真实身份信息。</p>}
                        {update.error && (
                            <p role="alert">
                                {update.error.message} <Button onClick={() => void quote.refetch()}>重新报价</Button>
                            </p>
                        )}
                    </div>
                ) : (
                    <p>正在核对模型和费用…</p>
                )}
            </AppModal>
        </>
    );
}
