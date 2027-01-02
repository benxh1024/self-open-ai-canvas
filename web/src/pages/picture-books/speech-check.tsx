import { useEffect, useRef, useState } from "react";
import { Button } from "antd";
import { AudioLines, Headphones } from "lucide-react";
import { checkBookSpeech, quoteBook, type BookDraft, type BookAudio, type BookLineStart } from "@/services/api/picture-books";
import { pageLabel } from "./editorial";
import { credits } from "./presentation";
import { SilentRecordingError } from "./speech-audio";
import { decodeRecording } from "./narration";
import { splitRepair, inspectSpeech, speechRedo, qualityRows, recordingKey, speechSegments, type SpeechSegment, type SpeechReport } from "./speech-review";

type Row = ReturnType<typeof qualityRows>[number];
type Props = {
    professional: boolean;
    saveStarts: (starts: BookLineStart[], onSuccess: () => void) => void;
    book: BookDraft;
    disabled: boolean;
    listen: (part: SpeechSegment, clip?: BookAudio) => Promise<boolean>;
    stop: () => void;
    repair?: (job: NonNullable<ReturnType<typeof splitRepair>>) => void;
    requote?: (part: SpeechSegment) => void;
    saveStart: (page: number, line: number, ms: number) => void;
};

export function SpeechCheck({ book, disabled, listen, stop, requote, repair, saveStart, saveStarts, professional }: Props) {
    const controller = useRef<AbortController | null>(null);
    const [reports, setReports] = useState<Map<string, SpeechReport>>(new Map());
    const [running, setRunning] = useState(false);
    const [message, setMessage] = useState("");
    const [partial, setPartial] = useState(false);
    const [playing, setPlaying] = useState<{ key: string; label: string }>();
    const [heard, setHeard] = useState<string[]>([]);
    const [estimate, setEstimate] = useState("");
    const [pricing, setPricing] = useState(false);
    useEffect(() => {
        setEstimate("");
        setHeard([]);
        return () => controller.current?.abort();
    }, [book.revision]);
    const segments = speechSegments(book);
    const recorded = segments.filter((s) => s.clip?.storageKey);
    const missing = recorded.filter((s) => !reports.has(recordingKey(s)));
    const rows = qualityRows(
        book,
        recorded.flatMap((s) => reports.get(recordingKey(s)) ?? []),
    );
    const urgent = rows.filter((r) => r.status === "review" && !r.minor);
    const minor = rows.filter((r) => r.minor);
    const fixes = rows.filter((r) => r.status === "fix");
    const clear = rows.filter((r) => r.status === "clear");
    const unchecked = rows.filter((r) => r.status === "unchecked");
    const problems = [...urgent, ...minor].filter((r) => !r.unreadable);
    const ready = !running && missing.length === 0;
    const heardAll = fixes.length > 0 && fixes.every((r) => heard.includes(recordingKey(r)));
    const pending = (s: SpeechSegment) => book.speechNotes?.[s.clip!.storageKey]?.pending;
    const paid = urgent.filter((s) => !pending(s) && !s.unreadable && s.transcript !== undefined);
    const busy = disabled || running || pricing;
    const started = running || !!reports.size || !!message;
    const label = (s: SpeechSegment) => pageLabel(s.page) + (s.page && (book.dialogue?.pages[s.page]?.length ?? 0) > 1 ? " · 第 " + (s.line + 1) + " 段" : "");
    async function run(parts: SpeechSegment[], reset = false, optimize = false) {
        const abort = new AbortController();
        controller.current = abort;
        setRunning(true);
        if (reset) setReports(new Map());
        setMessage("");
        setEstimate("");
        setHeard([]);
        setPartial(false);
        let transcribe = true;
        const checked: SpeechReport[] = [];
        let current = "";
        let ctx: AudioContext | undefined;
        try {
            ctx = new window.AudioContext();
            for (const part of parts) {
                current = label(part);
                const { signal } = abort;
                if (signal.aborted) break;
                const report: SpeechReport = { ...part, notes: [], balanced: [] };
                try {
                    const samples = await decodeRecording(ctx, part.clip!);
                    Object.assign(report, inspectSpeech(samples, ctx.sampleRate, part, !!book.narration?.parts));
                } catch (e) {
                    report.unreadable = true;
                    report.notes.push(e instanceof SilentRecordingError ? e.message : "无法读取或解码录音", "台词未核对");
                }
                if (signal.aborted) break;
                if (transcribe && !report.unreadable) {
                    try {
                        const result = await checkBookSpeech(book.id, book.revision, part.page, part.line, signal);
                        if (!result.available) {
                            transcribe = false;
                            setPartial(true);
                        } else {
                            report.transcript = result.text;
                            report.issue = result.issue;
                            report.minor = result.minor;
                        }
                    } catch (e) {
                        if (signal.aborted) break;
                        report.notes.push("台词未核对");
                        setReports((prev) => new Map(prev).set(recordingKey(part), report));
                        throw e;
                    }
                }
                if (signal.aborted) break;
                checked.push(report);
                setReports((prev) => new Map(prev).set(recordingKey(part), report));
            }
        } catch (e) {
            if (!abort.signal.aborted) setMessage(current + "检查中断，后续录音尚未检查。" + (e instanceof Error ? e.message : "请稍后再试"));
        } finally {
            if (abort.signal.aborted) setMessage("已停止，未检查的片段需另行核对。");
            setRunning(false);
            await ctx?.close();
        }
        if (optimize && !abort.signal.aborted && checked.length === parts.length) {
            const candidates = qualityRows(book, checked).filter((r) => r.status === "fix");
            if (candidates.length) await play(candidates, true);
        }
    }
    async function play(list: Row[], preview = false) {
        if (preview) {
            setMessage("");
            setHeard((prev) => prev.filter((key) => !list.some((r) => recordingKey(r) === key)));
        }
        for (const [i, r] of list.entries()) {
            setPlaying({ key: recordingKey(r), label: (preview ? "优化试听" : "复听") + " " + (i + 1) + " / " + list.length + " · " + label(r) });
            if (!(await listen(r, preview ? { ...r.clip!, startMs: r.startMs } : r.clip))) {
                if (preview) setMessage("试听中断，未保存。请听完优化效果再确认。");
                break;
            }
            if (preview) {
                const key = recordingKey(r);
                setHeard((prev) => (prev.includes(key) ? prev : [...prev, key]));
            }
        }
        setPlaying(undefined);
    }
    function applyOptimizations() {
        const starts = fixes.map(({ page, line, startMs }) => ({ page, line, startMs: startMs! }));
        saveStarts(starts, () => setMessage("已免费优化 " + starts.length + " 段，仅保存到书稿。请补查改动的录音。"));
    }
    async function price() {
        const abort = new AbortController();
        controller.current = abort;
        setPricing(true);
        setEstimate("");
        try {
            let total = 0;
            for (const r of paid) {
                const quote = await quoteBook(book.id, { ...speechRedo(book, r), revision: book.revision }, abort.signal);
                total += quote.amount;
            }
            setEstimate(paid.length + " 段重录上限合计 " + credits(total) + "，逐段确认后才制作。");
        } catch (e) {
            if (!abort.signal.aborted) setEstimate(e instanceof Error ? "估算失败，" + e.message : "无法取得重录报价");
        } finally {
            setPricing(false);
        }
    }
    function row(r: Row) {
        const key = recordingKey(r);
        const start = r.startMs;
        const split = repair && r.status === "review" ? splitRepair(book, r) : undefined;
        return (
            <div className="pb-check-row" key={key} data-quality={r.status}>
                <div className="pb-options">
                    <strong>{label(r)}</strong>
                    <span>{r.notes.join(" · ")}</span>
                </div>
                <div>原文　{r.words}</div>
                {r.transcript && <div>识别　{r.transcript}</div>}
                {r.balanced.length > 0 && <small>{r.balanced.join(" · ")}，播放时自动平衡响度和缩短静音。</small>}
                <div className="pb-options">
                    {playing?.key === key ? (
                        <Button size="small" onClick={stop}>
                            停止本段
                        </Button>
                    ) : (
                        !r.unreadable && (
                            <Button size="small" disabled={disabled || !!playing} aria-label={label(r) + "复听"} onClick={() => play([r])}>
                                复听
                            </Button>
                        )
                    )}
                    {start !== undefined && (
                        <>
                            <Button size="small" disabled={disabled || !!playing} onClick={() => play([r], true)}>
                                试听优化 · 从 {(start / 1000).toFixed(2)} 秒开始
                            </Button>
                            <Button size="small" disabled={busy || !!playing || !heard.includes(key)} onClick={() => saveStart(r.page, r.line, start)}>
                                免费应用起点
                            </Button>
                        </>
                    )}
                    {repair && split && (
                        <Button size="small" disabled={busy || !!playing} onClick={() => repair(split)}>
                            按句修复报价
                        </Button>
                    )}
                    {requote && !pending(r) && (
                        <Button size="small" disabled={busy || !!playing} aria-label={label(r) + "重做报价"} onClick={() => requote(r)}>
                            重做报价
                        </Button>
                    )}
                </div>
                {start !== undefined && <small>听完优化效果，确认没有跳过正文再应用。{r.status === "review" && "调整起点无法补回漏读或改正台词。"}</small>}
            </div>
        );
    }
    return (
        <section aria-label="录音检查" className="pb-speech-check pb-quality">
            <div className="pb-row">
                <div className="pb-options">
                    <AudioLines size={18} />
                    <strong>{started ? "配音质量报告" : "全书配音检查"}</strong>
                    <small>
                        {new Set(segments.map((s) => s.page)).size} 页 · {recorded.length} / {segments.length} 段已录
                    </small>
                </div>
                <div className="pb-options">
                    {running ? (
                        <Button onClick={() => controller.current?.abort()}>停止检查</Button>
                    ) : (
                        <>
                            {reports.size > 0 && missing.length > 0 && (
                                <Button disabled={busy || !!playing} onClick={() => run(missing)}>
                                    补查 {missing.length} 段
                                </Button>
                            )}
                            <Button disabled={busy || !!playing || !recorded.length} onClick={() => run(recorded, true)}>
                                检查全书配音
                            </Button>
                            {!ready && (
                                <Button type="primary" disabled={busy || !!playing || !recorded.length} onClick={() => run(recorded, true, true)}>
                                    一键优化全书
                                </Button>
                            )}
                        </>
                    )}
                </div>
            </div>
            {!started && <small>一键优化会自动检查并试听建议的起点。听完再确认，保留原音，费用为 0 积分。</small>}
            {started && (
                <>
                    <div className="pb-quality-summary">
                        <span data-quality="review">
                            待复听 <b>{urgent.length + minor.length}</b>
                        </span>
                        <span data-quality="fix">
                            免费优化 <b>{fixes.length}</b>
                        </span>
                        <span data-quality="clear">
                            未见异常 <b>{clear.length}</b>
                        </span>
                        <span>
                            未核对 <b>{segments.length - rows.length + unchecked.length}</b>
                        </span>
                    </div>
                    <small role="status">
                        已检查 {rows.length} / {recorded.length} 段 · 优先复听 {urgent.length} 段{playing && " · " + playing.label}
                    </small>
                    {ready && (
                        <div className="pb-quality-advice">
                            <strong>
                                {urgent.length
                                    ? "先复听 " + urgent.length + " 段，检查有无漏读或错读"
                                    : fixes.length
                                      ? "有 " + fixes.length + " 段建议跳过开头的短音"
                                      : minor.length
                                        ? "有 " + minor.length + " 段识别文字略有不同，请复听"
                                        : unchecked.length
                                          ? "已检查声音，台词仍需复听"
                                          : "已录片段未发现异常"}
                            </strong>
                            {urgent.length > 0 && fixes.length > 0 && <small>另有 {fixes.length} 段可免费优化起音。</small>}
                            <small>检查和调整起点均为 0 积分。{paid.length && requote ? "如需重录，可先估算费用，确认制作后才扣费。" : minor.length ? "人名和同音字可能识别有误。" : ""}</small>
                        </div>
                    )}
                </>
            )}
            {segments.length > recorded.length && <small>还缺 {segments.length - recorded.length} 段录音，检查时跳过。</small>}
            {message && <div aria-live="polite">{message}</div>}
            {partial ? <strong>未配置本机语音识别，仅检查音频，台词尚未核对。</strong> : professional && <small>检查起音、尾音、音量、停顿、语速和台词。识别结果仅供参考。</small>}
            <div className="pb-options pb-quality-actions">
                {playing ? (
                    <Button onClick={stop}>停止复听</Button>
                ) : (
                    <>
                        {problems.length > 1 && (
                            <Button icon={<Headphones size={15} />} disabled={busy} onClick={() => play(problems)}>
                                连续复听问题句
                            </Button>
                        )}
                        {ready && !!fixes.length && (
                            <Button disabled={busy} onClick={() => play(fixes, true)}>
                                预览免费优化
                            </Button>
                        )}
                        {ready && !!fixes.length && (
                            <Button type="primary" disabled={busy || !heardAll} onClick={applyOptimizations}>
                                确认免费应用 {fixes.length} 段
                            </Button>
                        )}
                        {ready && requote && paid.length > 0 && (
                            <Button disabled={busy} loading={pricing} onClick={price}>
                                估算优先复听的 {paid.length} 段重录费用
                            </Button>
                        )}
                    </>
                )}
            </div>
            {ready && !!fixes.length && (
                <small>
                    仅调整{fixes.map(label).join("、")}。{heardAll ? "确认首字完整后保存到书稿，书架保持不变。" : "请完整试听以上片段。"}
                    {!professional && "可在专业模式逐段选择。"}
                </small>
            )}
            {estimate && <strong>{estimate}</strong>}
            {urgent.map(row)}
            {professional && fixes.map(row)}
            {minor.length > 0 && (
                <details>
                    <summary>个别字有差异 · {minor.length} 段</summary>
                    {minor.map(row)}
                </details>
            )}
            {unchecked.length > 0 && (
                <details>
                    <summary>仅检查声音 · {unchecked.length} 段</summary>
                    {unchecked.map(row)}
                </details>
            )}
            {professional && clear.length > 0 && (
                <details>
                    <summary>未见异常 · {clear.length} 段</summary>
                    {clear.map(row)}
                </details>
            )}
        </section>
    );
}
