import { Button } from "antd";
import type { BookDraft, BookAudio, TakeAction, SpeechNote } from "@/services/api/picture-books";
import { pageLabel } from "./editorial";
import { splitRepair, speechSegments, type SpeechSegment } from "./speech-review";

function takeLabel(note?: SpeechNote) {
    if (note?.confirmed) return "已确认";
    if (note?.status === "matched") return "台词相符";
    if (note?.status === "adjusted") return "已调整起点，请复听";
    return note?.issue ?? "未校对";
}

type Props = {
    professional: boolean;
    book: BookDraft;
    disabled: boolean;
    choose: (action: TakeAction) => void;
    listen: (segment: SpeechSegment, clip: BookAudio) => void;
    repair?: (job: NonNullable<ReturnType<typeof splitRepair>>) => void;
    redo?: (segment: SpeechSegment) => void;
};

export function TakeReview({ professional, book, disabled, choose, listen, redo, repair }: Props) {
    const notes = book.speechNotes!;
    const entries = speechSegments(book).flatMap((part) => {
        const clip = part.clip;
        if (!clip?.storageKey) return [];
        const note = notes[clip.storageKey];
        if (!note) return [];
        return [{ part, clip, note }];
    });
    const pending = entries.filter(({ note }) => note.pending || (!note.confirmed && (note.status === "different" || note.status === "failed" || note.status === "unavailable")));
    const history = entries.filter((e) => e.note.other && !pending.includes(e));
    if (!entries.length || (!professional && !pending.length)) return null;
    function row({ part, clip, note }: (typeof entries)[number]) {
        const { page, line } = part;
        const split = repair && pending.some((e) => e.clip === clip) ? splitRepair(book, part) : undefined;
        const title = pageLabel(page) + (book.narration?.parts && page ? " · 第 " + (line + 1) + " 段" : "");
        function take(audio: BookAudio, other: boolean) {
            const info = notes[audio.storageKey];
            const name = other ? (note.pending ? "新录音" : "备选录音") : "当前录音";
            return (
                <div className="pb-take">
                    <div className="pb-options">
                        <strong>{name}</strong>
                        <small>
                            {audio.durationMs ? (audio.durationMs / 1000).toFixed(1) + " 秒 · " : ""}
                            {takeLabel(info)}
                        </small>
                        <Button size="small" aria-label={title + "试听" + name} onClick={() => listen(part, audio)}>
                            试听{name}
                        </Button>
                        {(other || note.pending || !note.confirmed) && (
                            <Button size="small" disabled={disabled} onClick={() => choose({ action: other ? "useTake" : "keepTake", page, line })}>
                                {other ? "采用" + name : note.other ? "保留当前" : "复听无误"}
                            </Button>
                        )}
                        {other && note.pending && redo && (
                            <Button size="small" disabled={disabled} aria-label={title + "再录一次，查看报价"} onClick={() => redo(part)}>
                                再录一次 · 查看报价
                            </Button>
                        )}
                    </div>
                    {info?.text && <small>识别　{info.text}</small>}
                </div>
            );
        }
        return (
            <div className="pb-check-row" key={clip.storageKey + ":" + page + ":" + line}>
                <div className="pb-options">
                    <strong>{title}</strong>
                    {repair && split && (
                        <Button size="small" disabled={disabled} onClick={() => repair(split)}>
                            按句修复报价
                        </Button>
                    )}
                    {redo && !note.pending && (
                        <Button size="small" disabled={disabled} onClick={() => redo(part)}>
                            {book.narration?.parts && page ? "单句重做报价" : "本页重做报价"}
                        </Button>
                    )}
                </div>
                <span>原文　{part.words}</span>
                {take(clip, false)}
                {note.other && take(note.other, true)}
            </div>
        );
    }
    return (
        <section className="pb-speech-check" aria-label="自动校对与录音选择">
            <strong>自动校对 · {pending.length ? "待复听 " + pending.length + " 段" : "已处理 " + entries.length + " 段"}</strong>
            {!!pending.length && <small>同音字可能识别有误，请复听后选择。新录音不会自动替换当前录音，切换不扣费。</small>}
            {pending.map(row)}
            {professional && history.length > 0 && (
                <details>
                    <summary>对比与切换已选录音 · {history.length} 段</summary>
                    {history.map(row)}
                </details>
            )}
        </section>
    );
}
