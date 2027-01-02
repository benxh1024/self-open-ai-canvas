import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Checkbox, Select } from "antd";
import { BookOpen, Mic, UsersRound } from "lucide-react";
import { AppModal } from "@/components/ui/product/app-modal";
import { VoicePreview } from "@/components/character-voice-picker";
import { listBookNarrators, quoteBook, type BookQuote, type BookDraft, type BookProduction, type BookAction, type BookDialogue, type ReadingStyle } from "@/services/api/picture-books";
import { dialogueFor, soloDialogue } from "./dialogue";
import { credits } from "./presentation";
import { presetKeys, presetStyle, readingStyles } from "./reading-styles";
import { pageLabel } from "./editorial";

const modes = [
    ["read", "亲子共读", BookOpen],
    ["single", "单人讲述", Mic],
    ["cast", "多角色演绎", UsersRound],
] as const;

function recommendCast(script: BookDialogue) {
    const actors = new Set<number>();
    let spoken = 0,
        total = 0;
    for (const lines of script.pages.slice(1)) {
        let start = 0;
        for (const line of lines ?? []) {
            if (line.speaker > 0) {
                actors.add(line.speaker);
                spoken += line.end - start;
            }
            total += line.end - start;
            start = line.end;
        }
    }
    return actors.size >= 2 && spoken >= total / 5;
}

type Props = { imageOptions?: BookQuote["imageRoutes"]; sampleOnly: boolean; user: string; book: BookDraft; pending: boolean; error: Error | null; close: () => void; submit: (request: BookAction) => void };

export function CompletionModal({ imageOptions, sampleOnly, user, book, pending, error, close, submit }: Props) {
    const [imageRoute, setImageRoute] = useState(book.imageRoute);
    const [coverOnly, setCoverOnly] = useState(false);
    const reuse = !sampleOnly && !!book.narration;
    const recordedMode = book.dialogue && !book.dialogue.solo ? "cast" : "single";
    const [mode, setMode] = useState<BookProduction["mode"]>(book.narration ? recordedMode : sampleOnly ? "single" : "read");
    const [split, setSplit] = useState(!book.narration || !!book.narration.parts);
    const [review, setReview] = useState(false);
    const [pause, setPause] = useState(reuse);
    const [audition, setAudition] = useState(!reuse);
    const [style, setStyle] = useState<ReadingStyle>(book.readingStyle ?? presetStyle("warm"));
    const [changes, setChanges] = useState<BookDialogue>();
    const [listen, setListen] = useState(0);
    const audio = !coverOnly && mode !== "read";
    const cast = mode === "cast";
    const routes = useQuery({ queryKey: ["picture-books", user, "narrators", "previews"], queryFn: ({ signal }) => listBookNarrators(signal, true), enabled: audio, retry: false });
    const catalog = routes.data ?? [];
    const initial = dialogueFor(book, catalog);
    const script = changes ?? initial;
    const visiblePages = script.pages.slice(1, sampleOnly ? 2 : undefined);
    const locked = new Set(reuse ? [0, ...(script.pages[1] ?? []).map((line) => line.speaker)] : []);
    const recommended = recommendCast(initial) ? "cast" : "single";
    const names = ["旁白", ...(book.roles ?? []).map((r) => r.name)];
    const used = new Set(visiblePages.flatMap((page) => page?.map((l) => l.speaker) ?? []));
    const unknown = cast && used.has(-1);
    const voiceUnavailable = reuse && !catalog.some((v) => v.id === book.narration!.narrator.id);
    const missing = voiceUnavailable || names.some((_, i) => (i === 0 || (cast && used.has(i))) && !catalog.some((v) => v.id === script.voices[i]));
    const options = catalog.map((v) => ({ value: v.id, label: v.name + " · " + v.model }));
    const preview = catalog.find((v) => v.id === script.voices[listen]);
    const narratorId = reuse ? book.narration!.narrator.id : script.voices[0];
    const dialogue = cast ? script : split ? { ...soloDialogue(book, narratorId), voices: [narratorId] } : undefined;
    const production: BookProduction = mode === "read" ? { mode, review } : { mode, review, narratorId, audition, style, dialogue: sampleOnly && dialogue ? { ...dialogue, pages: dialogue.pages.map((page, i) => (i > 1 ? null : page)) } : dialogue };
    const optionsForQuote = sampleOnly ? { action: "voiceSample" as const, page: 1, production } : { action: "finish" as const, ...(imageRoute ? { imageRoute } : {}), ...(coverOnly ? { coverOnly: true } : audio || review ? { production } : {}) };
    const action: BookAction = { ...optionsForQuote, revision: book.revision };
    const valid = !audio || (!routes.isError && !missing && !unknown);
    const quote = useQuery({
        queryKey: ["picture-books", user, "quote", book.id, book.revision, optionsForQuote],
        queryFn: () => quoteBook(book.id, action),
        enabled: valid,
        staleTime: 60000,
        retry: false,
        refetchOnWindowFocus: false,
    });
    const q = valid ? quote.data : undefined;
    const ready = q && !quote.isFetching && !quote.isError;
    const previewOnly = audio && audition;
    const channels = imageOptions ?? q?.imageRoutes ?? [];
    const currentChannel = channels.find((option) => option.id === q?.imageRoute);
    function changeSpeaker(i: number, j: number, speaker: number) {
        setChanges({ ...script, pages: script.pages.map((lines, index) => (index !== i ? lines : lines!.map((line, n) => (n === j ? { ...line, speaker } : line)))) });
    }
    return (
        <AppModal
            title={sampleOnly ? "第 1 页有声样张" : "做完整本"}
            open
            centered
            width={610}
            cancelText="取消"
            okText={ready ? "确认制作 · 最多 " + credits(q.amount) : "确认制作"}
            confirmLoading={pending}
            okButtonProps={{ disabled: !ready }}
            onCancel={() => {
                if (!pending) close();
            }}
            onOk={() => {
                if (ready && !pending) submit({ ...action, pauseBeforePublish: pause && !previewOnly && !coverOnly, maxCost: q.amount });
            }}
        >
            <div className="pb-completion pb-quote">
                <div className="pb-completion-options">
                    {!sampleOnly && (
                        <>
                            {channels.length > 0 && (
                                <label>
                                    插画渠道
                                    <Select
                                        aria-label="插画渠道"
                                        disabled={pending}
                                        value={imageRoute ?? ""}
                                        onChange={(v) => setImageRoute(v || undefined)}
                                        options={[
                                            { value: "", label: "自动选择" + (!imageRoute && currentChannel ? " · " + currentChannel.label : "") },
                                            ...channels.map((option, i) => ({ value: option.id, label: [option.label, option.priceLabel, "渠道 " + (i + 1)].filter(Boolean).join(" · ") })),
                                        ]}
                                    />
                                </label>
                            )}
                            {!book.pages[0]?.storageKey && (
                                <Checkbox disabled={pending} checked={coverOnly} onChange={(e) => setCoverOnly(e.target.checked)}>
                                    只做封面，看过效果再继续
                                </Checkbox>
                            )}
                        </>
                    )}
                    {coverOnly ? (
                        <small>仅将本书设定、封面分镜和必要参考图发送给所选插画渠道。完成后停在书稿，不检查、不配音、不入库。</small>
                    ) : (
                        <>
                            <fieldset disabled={pending}>
                                <legend>希望怎么讲《{book.title}》？</legend>
                                <div className="pb-completion-modes">
                                    {modes
                                        .filter(([key]) => (sampleOnly ? key !== "read" : !reuse || key === "read" || key === recordedMode))
                                        .map(([key, title, Icon]) => (
                                            <button
                                                key={key}
                                                type="button"
                                                aria-pressed={mode === key}
                                                onClick={() => {
                                                    setMode(key);
                                                    setListen(0);
                                                }}
                                            >
                                                <Icon size={20} aria-hidden />
                                                <strong>{title}</strong>
                                                <small>{key === "read" ? "只制作图文" : reuse ? "沿用样张配音" : key === recommended ? "适合这个故事" : key === "single" ? "一个声音讲故事" : "旁白和角色对话"}</small>
                                            </button>
                                        ))}
                                </div>
                                {!audio ? (
                                    <small>家长自己讲，也可以用设备朗读。无需语音积分，之后随时可以添加配音。{reuse && "样张录音保留在书稿，图文版不含配音。"}</small>
                                ) : routes.error ? (
                                    <div role="alert">
                                        {routes.error.message}{" "}
                                        <Button size="small" onClick={() => void routes.refetch()}>
                                            重试
                                        </Button>
                                    </div>
                                ) : routes.isPending ? (
                                    <small>正在读取可用声音…</small>
                                ) : !catalog.length ? (
                                    <div role="alert">暂无可用音色，请配置已定价的语音模型。</div>
                                ) : (
                                    <>
                                        <small>
                                            {sampleOnly
                                                ? "只制作第 1 页。请先核对本页文字和声音，完成后回到样张试听。"
                                                : reuse
                                                  ? "沿用第 1 页已录片段，只补齐缺少的配音。要更换样张声音或分工，请返回重做样张配音。"
                                                  : cast
                                                    ? "优先沿用角色声音。请核对说话人，换声只影响本书。无字页不配音。"
                                                    : "旁白读书名和全部正文，包括角色对白。无需为角色单独选声。无字页不配音。"}
                                        </small>
                                        <div className="pb-voice-cast">
                                            {names.map((name, i) => {
                                                if (i && !cast) return null;
                                                const found = catalog.find((v) => v.id === (i === 0 ? narratorId : script.voices[i]));
                                                const profile = book.profiles?.find((p) => p.name === name);
                                                return (
                                                    <label key={i}>
                                                        {name}
                                                        {!!i && (used.has(i) ? (found?.profileId && profile?.voiceProfileId === found.profileId ? " · 沿用角色声音" : "") : " · 暂无台词")}
                                                        <Select
                                                            aria-label={name + "音色"}
                                                            disabled={pending || locked.has(i)}
                                                            value={found?.id}
                                                            placeholder="选择音色"
                                                            options={options}
                                                            onFocus={() => setListen(i)}
                                                            onChange={(id) => {
                                                                setChanges({ ...script, voices: script.voices.map((v, n) => (i === n ? id : v)) });
                                                                setListen(i);
                                                            }}
                                                        />
                                                    </label>
                                                );
                                            })}
                                        </div>
                                        {preview?.previewStorageKey && (
                                            <div className="pb-completion-listen">
                                                <strong>{preview.name}</strong>
                                                <VoicePreview user={user} storageKey={preview.previewStorageKey} title={preview.previewTitle} />
                                            </div>
                                        )}
                                        <div className="pb-voice-cast">
                                            <label>
                                                朗读风格
                                                <Select aria-label="朗读风格" disabled={pending} options={presetKeys.map((value) => ({ value, label: readingStyles[value].name }))} value={style.preset} onChange={(v) => setStyle(presetStyle(v))} />
                                            </label>
                                            <label>
                                                语速
                                                <Select
                                                    aria-label="朗读语速"
                                                    disabled={pending}
                                                    options={[...new Set([80, 90, 100, 115, 120, 130, 140, 150, style.narratorRate])].sort((a, b) => a - b).map((value) => ({ value, label: value / 100 + " 倍" }))}
                                                    value={style.narratorRate}
                                                    onChange={(rate) => setStyle({ ...style, narratorRate: rate, characterRate: rate, roleRates: undefined })}
                                                />
                                            </label>
                                        </div>
                                        {cast && (
                                            <>
                                                <details key={unknown ? "unassigned" : "assigned"} open={unknown || undefined}>
                                                    <summary>核对台词分工{unknown ? " · 有台词需要指定说话人" : !Array.from(used).some((i) => i > 0) ? " · 目前全部由旁白讲述" : ""}</summary>
                                                    {visiblePages.map((lines, k) =>
                                                        lines?.map((line, j) => (
                                                            <div className="pb-completion-line" key={k + "-" + j}>
                                                                <span>
                                                                    第 {k + 1} 页 ·{" "}
                                                                    {Array.from(book.pages[k + 1].text)
                                                                        .slice(lines[j - 1]?.end ?? 0, line.end)
                                                                        .join("")}
                                                                </span>
                                                                <Select
                                                                    aria-label={`第${k + 1}页第${j + 1}段说话人`}
                                                                    disabled={pending || (reuse && k === 0)}
                                                                    value={line.speaker < 0 ? undefined : line.speaker}
                                                                    placeholder="指定说话人"
                                                                    options={names.map((label, value) => ({ label, value }))}
                                                                    onChange={(v) => changeSpeaker(k + 1, j, v)}
                                                                />
                                                            </div>
                                                        )),
                                                    )}
                                                </details>
                                                {missing && !voiceUnavailable && <small role="alert">请给旁白和有台词的角色选择可用音色。</small>}
                                            </>
                                        )}
                                        {voiceUnavailable && <small role="alert">样张旁白已不可用，请返回重做样张配音或选择亲子共读。</small>}
                                        {!sampleOnly && !reuse && (
                                            <Checkbox checked={audition} onChange={(e) => setAudition(e.target.checked)}>
                                                插画完成后先制作一页配音，听过再决定是否继续
                                            </Checkbox>
                                        )}
                                        {!cast && (
                                            <>
                                                <Checkbox disabled={reuse} checked={split} onChange={(e) => setSplit(e.target.checked)}>
                                                    智能分句 · 只用旁白，之后可以单句重录
                                                </Checkbox>
                                                {!sampleOnly && production.mode === "single" && production.dialogue && (
                                                    <details>
                                                        <summary>查看旁白分句与段数</summary>
                                                        <small>按段报价，拆分可能增加预留和实际费用。{!reuse && "可取消分句，按整页制作。"}</small>
                                                        {production.dialogue.pages.slice(1).map((ls, i) =>
                                                            ls?.map((line, j) => (
                                                                <p key={i + "-" + j}>
                                                                    {pageLabel(i + 1)} · 第 {j + 1} 段　
                                                                    {Array.from(book.pages[i + 1].text)
                                                                        .slice(ls[j - 1]?.end ?? 0, line.end)
                                                                        .join("")}
                                                                </p>
                                                            )),
                                                        )}
                                                    </details>
                                                )}
                                            </>
                                        )}
                                    </>
                                )}
                                {!sampleOnly && (
                                    <Checkbox checked={review} onChange={(e) => setReview(e.target.checked)}>
                                        插画完成后进行 AI 图文检查（另计积分）
                                    </Checkbox>
                                )}
                                {!previewOnly && (
                                    <Checkbox checked={pause} onChange={(e) => setPause(e.target.checked)}>
                                        制作完成后先让我检查，再手动入库
                                    </Checkbox>
                                )}
                            </fieldset>
                            {sampleOnly ? (
                                <>
                                    {ready && (
                                        <section aria-label="本页合成内容">
                                            <strong>发送给语音模型的文字</strong>
                                            {q.speechLines?.map(({ line, text, amount }) => (
                                                <p key={line}>
                                                    {names[dialogue?.pages[1]?.[line]?.speaker ?? 0]} · {text}　最多 {credits(amount)}
                                                </p>
                                            ))}
                                        </section>
                                    )}
                                    <small>逐段按实结算，生成后在本机校对。不会继续画图或入库。{book.narration && "同一声音和分工可对比新旧录音。换声、换模式或调整分工后，首段成功会替换原样张配音。"}</small>
                                </>
                            ) : (
                                <small>
                                    插画模型会收到故事和必要参考图。{review && "检查时会将各页插画和分镜发给图文模型。"}
                                    {audio && "有待核对的图文提示时先暂停配音。每段生成后免费在本机校对，台词有差异或无法核对时暂停自动入库。"}
                                    {previewOnly
                                        ? "只发送试听页文字给语音模型，完成后停在书稿。"
                                        : (audio ? (reuse ? "只将缺少配音的文字发送给语音模型。" : "将书名和正文发送给语音模型。") : "") + (pause ? "由你确认后入库。" : "无待处理提示时自动存入个人书架。")}
                                </small>
                            )}
                        </>
                    )}
                </div>
                {!coverOnly && unknown && <small role="alert">请在台词分工中指定说话人，再查看配音报价。</small>}
                {valid &&
                    (quote.error ? (
                        <div role="alert">
                            {quote.error.message}{" "}
                            <Button size="small" onClick={() => void quote.refetch()}>
                                重新报价
                            </Button>
                        </div>
                    ) : ready ? (
                        <div className="pb-completion-bill" aria-live="polite">
                            <div className="pb-completion-costs">
                                {!sampleOnly && (
                                    <div>
                                        {coverOnly ? "封面" : "剩余插画"} · {q.images} 张{q.imagePixels && " · " + q.imagePixels.replace("x", "×")} <span>{credits(q.amount - (q.reviewAmount ?? 0) - (q.audioAmount ?? 0))}</span>
                                    </div>
                                )}
                                {review && !coverOnly && (
                                    <div>
                                        图文检查 · {q.checks} 张 <span>{credits(q.reviewAmount ?? 0)}</span>
                                    </div>
                                )}
                                {audio && (
                                    <div>
                                        {previewOnly ? pageLabel(q.auditionPage ?? 0) + "试听" : (reuse ? "剩余配音 · " : "全书配音 · ") + q.audioPages + " 页"}
                                        {q.audioSegments ? " · " + q.audioSegments + " 段" : ""}
                                        <span>{credits(q.audioAmount ?? 0)}</span>
                                    </div>
                                )}
                            </div>
                            <h3>本次最多 {credits(q.amount)}</h3>
                            <small>
                                已用 {credits(book.spent)}，含本次合计最多 {credits(book.spent + q.amount)}。{previewOnly && !sampleOnly && "其余配音预计 " + credits(q.remaining) + "，不在本次授权内。"}
                                {audio && "按实结算，超限暂停。"}
                            </small>
                        </div>
                    ) : (
                        <small role="status">正在核对模型和费用…</small>
                    ))}
                {error && (
                    <div role="alert">
                        {error.message}{" "}
                        <Button size="small" disabled={!valid} onClick={() => void quote.refetch()}>
                            重新报价
                        </Button>
                    </div>
                )}
            </div>
        </AppModal>
    );
}
