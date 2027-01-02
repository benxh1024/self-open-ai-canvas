import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Button, Select } from "antd";
import { AudioLines, ChevronDown, ChevronUp } from "lucide-react";
import { listBookNarrators, type BookLineStart, type BookDialogue, type TakeAction, type BookDraft, type ReadingStyle } from "@/services/api/picture-books";
import { SpeechCheck } from "./speech-check";
import { ReadingStylePanel } from "./reading-style-panel";
import { naturalStyle, readingStyles, sameReadingStyle } from "./reading-styles";
import { defaultPause } from "./speech-audio";
import { pageLabel } from "./editorial";

import { splitRepair, speechRedo, type SpeechSegment } from "./speech-review";
import { TakeReview } from "./take-review";
import { audioForPage, dialogueFor, soloDialogue, splitNarration } from "./dialogue";
import { Narration, type Audition } from "./narration";

export type SpeechJob = { multi?: boolean } & ({ action: "narratePage"; page: number; line?: number; replacePending?: boolean; splitAt?: number[]; emphasizeEnding?: boolean; narratorId: string } | { action: "narrateBook"; narratorId: string });

function SplitLine({ words, disabled, split }: { words: string; disabled: boolean; split: (at: number) => void }) {
    const chars = Array.from(words);
    const [at, setAt] = useState<number>();
    if (chars.length < 2) return null;
    if (at === undefined)
        return (
            <Button size="small" type="text" disabled={disabled} onClick={() => setAt(Math.floor(chars.length / 2))}>
                拆分
            </Button>
        );
    const first = chars.slice(0, at).join("");
    const second = chars.slice(at).join("");
    return (
        <div className="pb-split-line">
            <p>
                {first}
                <strong> ｜ </strong>
                {second}
            </p>
            <input type="range" aria-label="分段位置" min={1} max={chars.length - 1} value={at} disabled={disabled} onChange={(e) => setAt(Number(e.currentTarget.value))} />
            <div className="pb-options">
                <Button
                    size="small"
                    disabled={disabled || !first.trim() || !second.trim()}
                    onClick={() => {
                        split(at);
                        setAt(undefined);
                    }}
                >
                    从这里分开
                </Button>
                <Button size="small" onClick={() => setAt(undefined)}>
                    取消
                </Button>
            </div>
        </div>
    );
}

function LineStart({ title, duration, saved, disabled, preview, save }: { title: string; duration: number; saved: number; disabled: boolean; preview: (ms: number) => void; save: (ms: number) => void }) {
    const [value, setValue] = useState<number>();
    if (value === undefined)
        return (
            <Button size="small" type="text" aria-label={title + "调整起点"} disabled={disabled} onClick={() => setValue(saved)}>
                {saved ? "起点 " + (saved / 1000).toFixed(2) + " 秒" : "调整起点"}
            </Button>
        );
    return (
        <div className="pb-line-start">
            <label>
                跳过开头 {(value / 1000).toFixed(2)} 秒
                <input type="range" aria-label={title + "跳过开头"} min={0} max={duration - 1} step={10} value={value} disabled={disabled} onChange={(event) => setValue(event.currentTarget.valueAsNumber)} />
            </label>
            <div className="pb-options">
                <Button size="small" onClick={() => preview(value)}>
                    从这里听
                </Button>
                <Button size="small" disabled={disabled || !value} onClick={() => setValue(0)}>
                    恢复从头
                </Button>
                <Button size="small" disabled={disabled || value === saved} onClick={() => save(value)}>
                    保存起点
                </Button>
                <Button size="small" type="text" onClick={() => setValue(undefined)}>
                    取消
                </Button>
            </div>
            <small>先试听，确认没有跳过正文。免费保存，保留原录音。</small>
        </div>
    );
}

export function SpeechStudio({
    book,
    user,
    disabled,
    quote,
    save,
    saveStyle,
    saveStarts,
    saveStart,
    selectTake,
}: {
    selectTake: (value: TakeAction) => void;
    saveStarts: (starts: BookLineStart[], onSuccess: () => void) => void;
    saveStart: (page: number, line: number, ms: number) => void;
    saveStyle: (style: ReadingStyle) => void;
    book: BookDraft;
    user: string;
    disabled: boolean;
    quote: (job: SpeechJob) => void;
    save: (script: BookDialogue) => void;
}) {
    const track = book.narration;
    const savedStyle = book.readingStyle ?? naturalStyle;
    const [style, setStyle] = useState<ReadingStyle>();
    const readingStyle = style ?? savedStyle;
    const audition = useRef<Audition>(null);
    const [open, setOpen] = useState(!disabled && book.stage === "proof" && !!(book.narration || book.plannedNarrator));
    const [professional, setProfessional] = useState(false);
    const [selection, select] = useState<string>();
    const [chosen, choose] = useState<number>();
    const [mode, setMode] = useState<"page" | "solo" | "cast">();
    const [draft, edit] = useState<{ revision: number; script: BookDialogue }>();
    const selectedMode = mode ?? ((track ? track.parts : book.dialogue) ? (book.dialogue?.solo ? "solo" : "cast") : "page");
    const multi = selectedMode !== "page";
    const solo = selectedMode === "solo";
    const voices = useQuery({ queryKey: ["picture-books", user, "narrators"], queryFn: ({ signal }) => listBookNarrators(signal), enabled: open, retry: false });
    const catalog = voices.data ?? [];
    const options = catalog.map((v) => ({ value: v.id, label: v.name + " · " + v.model }));
    const pages = book.pages.flatMap((p, i) => (p.wordless ? [] : [i]));
    const completed = pages.filter((i) => audioForPage(track, book.pages[i].id));
    const partial = pages.filter((i) => !completed.includes(i) && track?.parts?.[book.pages[i].id]?.some((p) => p.storageKey));
    const page = chosen !== undefined && pages.includes(chosen) ? chosen : (partial.find((i) => i > 0) ?? completed.find((i) => i > 0) ?? pages.find((i) => i > 0) ?? 0);
    const title = page === 0 ? book.title : book.pages[page].text;
    const clip = audioForPage(track, book.pages[page].id);
    const lead = selection ?? track?.narrator.id ?? book.plannedNarrator ?? catalog.find((v) => !v.managed)?.id ?? "";
    const script = draft?.revision === book.revision ? draft.script : solo ? soloDialogue(book, lead) : dialogueFor(book, catalog);
    const names = ["旁白", ...(book.roles ?? []).map((r) => r.name)];
    const speakerOptions = names.map((label, value) => ({ value, label }));
    const lines = script.pages[page] ?? [];
    const text = Array.from(title);
    const suggested = solo && page > 0 ? splitNarration(title) : [];
    const pending = pages.filter((i) => script.pages[i]?.some((l) => l.speaker < 0));
    const missing = script.voices.some((id, i) => !catalog.some((v) => v.id === id) && (id !== "" || script.pages.some((ls) => ls?.some((l) => l.speaker === i))));
    const changed = multi && (draft?.revision === book.revision || !book.dialogue || !!book.dialogue.solo !== solo || pages.some((i) => !book.dialogue?.pages[i]?.length));
    const voice = multi ? catalog.find((v) => v.id === script.voices[0]) : (catalog.find((v) => v.id === (selection ?? track?.narrator.id ?? book.plannedNarrator)) ?? catalog.find((v) => !v.managed));
    const sharedNarrator = multi && voice && script.voices.slice(1).some((id) => id === voice.id || (voice.profileId && catalog.find((v) => v.id === id)?.profileId === voice.profileId));
    const same = !!track && multi === !!track.parts && voice?.id === track.narrator.id;
    const savedLines = book.dialogue?.pages[page];
    const parts = track?.parts?.[book.pages[page].id];
    const matches =
        multi && same && !!savedLines && lines.length === savedLines.length && lines.every((line, i) => line.end === savedLines[i].end && line.speaker === savedLines[i].speaker && script.voices[line.speaker] === book.dialogue?.voices[line.speaker]);
    const remaining = pages.length - completed.length;
    const pendingStyle = !sameReadingStyle(readingStyle, savedStyle);
    const speakers = selectedMode === "cast" ? names : names.slice(0, 1);
    const previews = speakers.map((_, speaker) => {
        if (!same || changed || !track) return;
        // 优先试听当前页，未出场的角色跳到有录音的第一句。
        for (const i of [page, ...pages.filter((i) => i !== page)]) {
            const id = book.pages[i].id;
            const index = multi ? script.pages[i]?.findIndex((line, j) => line.speaker === speaker && track.parts?.[id]?.[j]?.storageKey) : 0;
            if (index === undefined || index < 0) continue;
            const recording = multi ? track.parts?.[id]?.[index] : track.clips[id];
            if (recording?.storageKey)
                return () => {
                    if (page !== i) flushSync(() => choose(i));
                    audition.current?.playLine(recording, index);
                };
        }
    });
    function listen(part: SpeechSegment, recording = part.clip) {
        if (!recording) return Promise.resolve(false);
        flushSync(() => choose(part.page));
        return audition.current?.playLine(recording, part.line) ?? Promise.resolve(false);
    }
    const requote =
        track && same && !changed && !pendingStyle && (!multi || !missing)
            ? (part: SpeechSegment) => {
                  choose(part.page);
                  quote(speechRedo(book, part));
              }
            : undefined;
    const repair = requote ? quote : undefined;
    const hasPending = (key?: string) => !!key && !!book.speechNotes?.[key]?.pending;
    function assign(next: BookDialogue) {
        edit({ revision: book.revision, script: next });
    }
    function replaceLines(next: typeof lines) {
        assign({ ...script, pages: script.pages.map((ls, i) => (i === page ? next : ls)) });
    }
    return (
        <section className="pb-speech" aria-label="AI 旁白与分角色配音">
            <button className="pb-speech-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
                <AudioLines size={20} />
                <strong>AI 旁白与分角色配音</strong>
                <small>
                    {readingStyles[readingStyle.preset].name} · {track ? (track.parts ? (book.dialogue?.solo ? "分句旁白" : "分角色") : track.narrator.name) + " · " + completed.length + " / " + pages.length + " 页" : "先听一页，再决定是否制作整本"}
                </small>
                {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            </button>
            {book.plannedNarrator && !track && !disabled && <small>已保留讲述设置。请先核对图文，再为本页配音。继续制作需重新确认报价。</small>}
            {track && remaining > 0 && <small>还差 {remaining} 页。未配齐时发布，阅读器会使用设备朗读。</small>}
            {track && !remaining && book.dirty && <small>配音已齐。请先试读书稿，再保存到书架。</small>}
            {open && (
                <div className="pb-speech-body">
                    <div className="pb-row">
                        <div className="pb-options" role="group" aria-label="配音操作模式">
                            <Button aria-pressed={!professional} onClick={() => setProfessional(false)}>
                                简单模式
                            </Button>
                            <Button aria-pressed={professional} onClick={() => setProfessional(true)}>
                                专业模式
                            </Button>
                        </div>
                        <small>{professional ? "按句设置声音、语速和停顿" : "专业模式可分角色、分句和微调语速"}</small>
                    </div>
                    {professional && (
                        <div className="pb-options" role="group" aria-label="朗读方式">
                            {(["page", "solo", "cast"] as const).map((m) => (
                                <Button
                                    key={m}
                                    disabled={disabled}
                                    aria-pressed={m === selectedMode}
                                    onClick={() => {
                                        if (m === selectedMode) return;
                                        setMode(m);
                                        if (m === "solo" && !book.dialogue?.solo) assign(soloDialogue(book, lead, page));
                                        else edit(undefined);
                                    }}
                                >
                                    {m === "page" ? "单旁白" : m === "solo" ? "分句旁白" : "分角色配音"}
                                </Button>
                            ))}
                        </div>
                    )}
                    {professional && solo && <small>同一个旁白按标点分句，短句会合并。已有整页录音只拆当前页，其他已录页面保留。每段单独报价，拆分可能增加费用。</small>}
                    <ReadingStylePanel
                        professional={professional}
                        speakers={speakers}
                        previews={previews}
                        value={readingStyle}
                        saved={savedStyle}
                        disabled={disabled}
                        pendingDialogue={draft?.revision === book.revision}
                        change={setStyle}
                        save={saveStyle}
                    />
                    {voices.error ? (
                        <p role="alert">
                            {voices.error.message} <Button onClick={() => void voices.refetch()}>重新加载</Button>
                        </p>
                    ) : voices.isPending ? (
                        <small>正在读取可用声音…</small>
                    ) : !catalog.length ? (
                        <p>暂无可用的旁白音色。请在模型管理中启用语音合成模型并配置价格。仍可使用设备朗读。</p>
                    ) : null}
                    {!multi && (
                        <div className="pb-voice-cast">
                            <label>
                                <strong>旁白音色</strong>
                                <Select aria-label="旁白音色" disabled={disabled || !catalog.length} loading={voices.isFetching} value={voice?.id} placeholder="选择旁白音色" onChange={select} options={options} />
                            </label>
                        </div>
                    )}
                    {multi && catalog.length > 0 && (
                        <>
                            <div className="pb-voice-cast">
                                {speakers.map((name, i) => {
                                    const found = catalog.find((v) => v.id === script.voices[i]);
                                    const pref = i ? book.profiles?.find((p) => p.name === name) : undefined;
                                    return (
                                        <label key={i}>
                                            <strong>{i === 0 ? "旁白 · 全书讲述" : name}</strong>
                                            <Select
                                                aria-label={name + "的配音"}
                                                value={found?.id}
                                                allowClear={i > 0}
                                                placeholder="选择音色"
                                                disabled={disabled}
                                                options={options}
                                                onChange={(value) => assign({ ...script, voices: script.voices.map((v, j) => (j === i ? (value ?? "") : v)) })}
                                            />
                                            {found && found.profileId && found.profileId === pref?.voiceProfileId && <small>沿用角色声音</small>}
                                            {!found && (script.voices[i] || pref?.voiceProfileId || pref?.speechVoiceId) && <small>此声音暂不能直接配音，请为本书选择音色。</small>}
                                        </label>
                                    );
                                })}
                            </div>
                            {professional && !solo && <small>旁白读书名、场景和动作，角色读对白。建议给旁白选一种稳定、与角色不同的声音。换旁白只清除书稿中的旁白录音，已配好的角色对白保留。</small>}
                            {sharedNarrator && <small role="status">旁白与角色正在使用同一种音色，听起来可能不易区分。</small>}
                            {professional && !solo && <small>已按引号和说话提示初分台词，请逐页核对。没有引号的句子也能指定角色。</small>}
                        </>
                    )}
                    {track && book.speechNotes && <TakeReview professional={professional} repair={repair} book={book} disabled={disabled || changed || pendingStyle} choose={selectTake} listen={listen} redo={requote} />}
                    {track && (completed.length > 0 || partial.length > 0) && (
                        <SpeechCheck
                            professional={professional}
                            saveStarts={saveStarts}
                            repair={repair}
                            book={book}
                            disabled={disabled || changed || pendingStyle}
                            listen={listen}
                            stop={() => audition.current?.stop()}
                            requote={requote}
                            saveStart={saveStart}
                        />
                    )}
                    <div className="pb-options">
                        <Select
                            aria-label="试听页面"
                            disabled={disabled}
                            value={page}
                            onChange={choose}
                            options={pages.map((i) => ({ value: i, label: pageLabel(i) + (multi && pending.includes(i) ? " · 待指认" : completed.includes(i) ? " · 已配音" : partial.includes(i) ? " · 部分已配音" : "") }))}
                        />
                        <Button disabled={disabled || page === pages[0]} onClick={() => choose(pages[pages.indexOf(page) - 1])}>
                            上一页
                        </Button>
                        <Button disabled={disabled || page === pages.at(-1)} onClick={() => choose(pages[pages.indexOf(page) + 1])}>
                            下一页
                        </Button>
                    </div>
                    {professional && solo && page > 0 && (
                        <div className="pb-options">
                            <Button size="small" disabled={disabled || (lines.length === suggested.length && lines.every((l, i) => l.end === suggested[i].end))} onClick={() => replaceLines(suggested)}>
                                本页智能分句
                            </Button>
                            {book.pageTakes?.[book.pages[page].id] && (
                                <Button size="small" disabled={disabled || changed || pendingStyle} onClick={() => selectTake({ action: "swapPageTake", page })}>
                                    切回上一版分句与录音
                                </Button>
                            )}
                        </div>
                    )}
                    {professional && multi && page > 0 && catalog.length > 0 ? (
                        <div className="pb-dialogue">
                            {lines.map((line, j) => {
                                const start = j === 0 ? 0 : lines[j - 1].end;
                                const words = text.slice(start, line.end).join("");
                                const part = matches ? parts?.[j] : undefined;
                                const retrySplit = repair && part && !part.storageKey ? splitRepair(book, { page, line: j, words, clip: part }) : undefined;
                                const rowTitle = pageLabel(page) + "第" + (j + 1) + "段";
                                return (
                                    <div className="pb-utterance" key={j}>
                                        {solo ? (
                                            <span>第 {j + 1} 段 · 旁白</span>
                                        ) : (
                                            <Select
                                                aria-label={pageLabel(page) + "第" + (j + 1) + "段说话人"}
                                                status={line.speaker < 0 ? "warning" : undefined}
                                                disabled={disabled}
                                                placeholder="谁在说话？"
                                                value={line.speaker < 0 ? undefined : line.speaker}
                                                options={speakerOptions}
                                                onChange={(speaker) => replaceLines(lines.map((l, k) => (k === j ? { ...l, speaker } : l)))}
                                            />
                                        )}
                                        <blockquote>{words}</blockquote>
                                        <div className="pb-options pb-line-audio">
                                            {j > 0 && (
                                                <label>
                                                    段前停顿
                                                    <Select
                                                        size="small"
                                                        aria-label={rowTitle + "段前停顿"}
                                                        disabled={disabled}
                                                        value={line.pauseMs ?? 0}
                                                        options={[{ value: 0, label: "自动 · " + defaultPause(lines, j, title, readingStyle) / 1000 + " 秒" }, ...[200, 400, 600, 1000, 1500, 2000].map((ms) => ({ value: ms, label: ms / 1000 + " 秒" }))]}
                                                        onChange={(value) => replaceLines(lines.map((l, k) => (k === j ? { ...l, pauseMs: value || undefined } : l)))}
                                                    />
                                                </label>
                                            )}
                                            {part?.storageKey && (
                                                <Button size="small" aria-label={rowTitle + "试听本句"} onClick={() => audition.current?.playLine(part, j)}>
                                                    试听本句
                                                </Button>
                                            )}
                                            {!changed && !missing && voice && (!track || same) && (
                                                <Button
                                                    size="small"
                                                    disabled={disabled || pendingStyle}
                                                    aria-label={rowTitle + (part?.storageKey ? "重做本句报价" : "制作本句报价")}
                                                    onClick={() => quote(track ? speechRedo(book, { page, line: j, words, clip: part }) : { action: "narratePage", page, narratorId: voice.id, multi: true, line: j })}
                                                >
                                                    {part?.storageKey ? "重做本句报价" : "制作本句报价"}
                                                </Button>
                                            )}
                                            {repair && retrySplit && (
                                                <Button size="small" disabled={disabled} onClick={() => repair(retrySplit)}>
                                                    拆短补录报价
                                                </Button>
                                            )}
                                            {part?.durationMs && !changed ? (
                                                <LineStart
                                                    key={part.storageKey + ":" + (part.startMs ?? 0)}
                                                    title={rowTitle}
                                                    duration={part.durationMs}
                                                    saved={part.startMs ?? 0}
                                                    disabled={disabled || pendingStyle}
                                                    preview={(startMs) => audition.current?.playLine({ ...part, startMs }, j)}
                                                    save={(ms) => saveStart(page, j, ms)}
                                                />
                                            ) : null}
                                            {part?.durationMs ? (
                                                <small>
                                                    原音 {(part.durationMs / 1000).toFixed(1)} 秒 · 合成 {part.synthesisRate ?? 100}%
                                                </small>
                                            ) : null}
                                        </div>
                                        <div className="pb-options">
                                            {lines.length < 24 && (
                                                <SplitLine
                                                    key={page + ":" + start + ":" + words}
                                                    disabled={disabled}
                                                    words={words}
                                                    split={(at) => replaceLines([...lines.slice(0, j), { ...line, end: start + at }, { end: line.end, speaker: solo ? 0 : -1 }, ...lines.slice(j + 1)])}
                                                />
                                            )}
                                            {j > 0 && (
                                                <Button type="text" size="small" disabled={disabled} onClick={() => replaceLines([...lines.slice(0, j - 1), { ...lines[j - 1], end: line.end }, ...lines.slice(j + 1)])}>
                                                    并入上段
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                            <small>每段单独合成。调停顿后可直接试听，保存分工不扣费。改动分段或音色后，请先保存再制作。</small>
                        </div>
                    ) : (
                        <blockquote>{title}</blockquote>
                    )}
                    {track && (clip || parts?.some((p) => p.storageKey)) && (
                        <>
                            <small>
                                {clip ? "已保存" : "尚未配齐"} · {pageLabel(page)} · 重听免费{professional && "，播放时自动平衡音量和缩短静音。"}
                            </small>
                            {professional && (!track.parts || page === 0) && clip?.[0]?.durationMs ? (
                                <div className="pb-options">
                                    <LineStart
                                        key={clip[0].storageKey + ":" + (clip[0].startMs ?? 0)}
                                        title={pageLabel(page)}
                                        duration={clip[0].durationMs}
                                        saved={clip[0].startMs ?? 0}
                                        disabled={disabled || pendingStyle || changed}
                                        preview={(startMs) => audition.current?.playLine({ ...clip[0], startMs }, 0)}
                                        save={(ms) => saveStart(page, 0, ms)}
                                    />
                                </div>
                            ) : null}
                            <Narration
                                ref={audition}
                                readingStyle={readingStyle}
                                key={book.revision + ":" + page}
                                preview
                                multi={!!track.parts}
                                page={page}
                                clips={clip}
                                lines={matches ? lines : (savedLines ?? undefined)}
                                text={title}
                                voiceName={track.narrator.name}
                                next={() => {}}
                            />
                        </>
                    )}
                    {catalog.length > 0 &&
                        (changed || (multi && missing) ? (
                            <>
                                {pending.length > 0 && (
                                    <div className="pb-options">
                                        <span>还有 {pending.length} 页需要指认说话人</span>
                                        <Button
                                            onClick={() => {
                                                setProfessional(true);
                                                choose(pending[0]);
                                            }}
                                        >
                                            前往{pageLabel(pending[0])}
                                        </Button>
                                    </div>
                                )}
                                {missing && <small role="alert">请为所有出声的角色选择可用音色。</small>}
                                <div className="pb-options">
                                    <Button disabled={disabled || !!pending.length || missing} type="primary" onClick={() => save(script)}>
                                        {solo ? "保存旁白分句" : "保存配音分工"}
                                    </Button>
                                    {draft?.revision === book.revision && (
                                        <Button disabled={disabled} onClick={() => edit(undefined)}>
                                            撤销更改
                                        </Button>
                                    )}
                                </div>
                                <small>
                                    免费保存。分工修改后请先保存再离开。
                                    {solo && track && track.narrator.id === voice?.id && (!track.parts || book.dialogue?.solo)
                                        ? "调整分句会保留上一版分句与录音。新拆出的句子需要制作。"
                                        : track?.parts
                                          ? "保存会清除书稿中受影响的音频，书架版本不变。"
                                          : "保存后可以查询试听费用。"}
                                </small>
                            </>
                        ) : (
                            voice &&
                            (professional || !same || !clip || remaining > 0) && (
                                <>
                                    <div className="pb-options">
                                        {(professional || !clip || !same) && (
                                            <Button disabled={disabled || pendingStyle || (same && clip?.some((c) => hasPending(c.storageKey)))} onClick={() => quote({ action: "narratePage", page, narratorId: voice.id, multi })}>
                                                {clip && same ? "重做本页报价" : "本页试听报价"}
                                            </Button>
                                        )}
                                        {same && completed.length > 0 && remaining > 0 && (
                                            <Button type="primary" disabled={disabled || pendingStyle} onClick={() => quote({ action: "narrateBook", narratorId: voice.id, multi })}>
                                                制作剩余 {remaining} 页
                                            </Button>
                                        )}
                                    </div>
                                    <small>
                                        {pendingStyle
                                            ? "请先保存或撤销朗读风格，再查询配音报价。"
                                            : track && !same
                                              ? "更换模式或旁白音色后，首次生成成功将替换书稿中的整套配音。已发布版本不变。"
                                              : multi
                                                ? "分工已保存。按台词段报价，未完成页只补缺少的片段。重听不扣积分。"
                                                : "封面读书名，无字页不配音。试听生成需确认费用，整书制作复用已完成的页面，重听不扣积分。"}
                                    </small>
                                </>
                            )
                        ))}
                </div>
            )}
        </section>
    );
}
