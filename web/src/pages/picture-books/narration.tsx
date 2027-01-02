import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { BookAudio, DialogueLine, ReadingStyle } from "@/services/api/picture-books";
import { AudioLines, Pause, Play, Repeat1, Square } from "lucide-react";

import { getResourceBlob } from "@/services/api/resources";
import { styleSpeech, joinSpeech, pagePause, stretchSpeech } from "./speech-audio";
import { naturalStyle, readingStyles } from "./reading-styles";

export type Audition = { playLine: (clip: BookAudio, index: number) => Promise<boolean>; stop: () => void };

function localVoice() {
    const voices = window.speechSynthesis.getVoices().filter((v) => v.localService && /^zh([-_]|$)/i.test(v.lang));
    return voices.find((v) => /^zh[-_](CN|Hans)/i.test(v.lang)) ?? voices[0];
}

export async function decodeRecording(ctx: AudioContext, clip: BookAudio) {
    const blob = await getResourceBlob(clip.storageKey);
    if (!blob) throw new Error("找不到音频");
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const mono = decoded.getChannelData(0);
    if (decoded.numberOfChannels > 1) {
        const right = decoded.getChannelData(1);
        for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] + right[i]) / 2;
    }
    return mono;
}

export function Narration({
    page,
    text,
    next,
    clips,
    nextClips,
    lines,
    readingStyle = naturalStyle,
    speed = 1,
    voiceName,
    wordless,
    multi,
    preview,
    ref,
}: {
    ref?: Ref<Audition>;
    lines?: DialogueLine[];
    readingStyle?: ReadingStyle;
    speed?: number;
    page: number;
    text: string;
    next: () => void;
    clips?: BookAudio[];
    nextClips?: BookAudio[];
    multi?: boolean;
    preview?: boolean;
    voiceName?: string;
    wordless?: boolean;
}) {
    const [mode, setMode] = useState<"off" | "playing" | "paused" | "loading" | "looking">("off");
    const [auto, setAuto] = useState(!preview);
    const [error, setError] = useState("");
    const available = !voiceName && !!window.speechSynthesis && !!window.SpeechSynthesisUtterance;
    const [voice, setVoice] = useState(() => (available ? localVoice() : undefined));
    const current = useRef<SpeechSynthesisUtterance | null>(null);
    const context = useRef<AudioContext | null>(null);
    const audio = useRef<AudioBufferSourceNode | null>(null);
    const playback = useRef<{ samples: Float32Array<ArrayBuffer>; start: number; speed: number; tail: number; output: GainNode } | null>(null);
    const speedRef = useRef(speed);
    const spokenOffset = useRef(0);
    const deviceSpeed = useRef(speed);
    const last = useRef<BookAudio[]>(undefined);
    const queued = useRef<{ keys: string; result: Promise<{ audio: Float32Array<ArrayBuffer>[] } | { error: unknown }> } | null>(null);
    const [line, setLine] = useState<number>();
    const [duration, setDuration] = useState<number>();
    const finishLine = useRef<((played: boolean) => void) | undefined>(undefined);
    useImperativeHandle(ref, () => ({
        playLine: (clip, index) => new Promise<boolean>((resolve) => start([clip], index, 0, resolve)),
        stop: () => {
            release();
            setMode("off");
        },
    }));
    useEffect(
        () => () => {
            void context.current?.close();
            context.current = null;
        },
        [],
    );
    const timer = useRef<number | undefined>(undefined);
    const autoRef = useRef(auto);
    const advance = useRef<number | undefined>(undefined);
    useEffect(() => {
        if (!available) return;
        const refresh = () => setVoice(localVoice());
        window.speechSynthesis.addEventListener("voiceschanged", refresh);
        return () => window.speechSynthesis.removeEventListener("voiceschanged", refresh);
    }, [available]);
    function release() {
        finishLine.current?.(false);
        finishLine.current = undefined;
        window.clearTimeout(timer.current);
        const active = playback.current;
        playback.current = null;
        const player = audio.current;
        if (player) {
            audio.current = null;
            player.onended = null;
            const ctx = context.current;
            if (active && ctx?.state === "running" && ctx.currentTime >= active.start) {
                // 手动翻页或停止时避免在波形中间硬切。
                const end = ctx.currentTime + 0.012;
                active.output.gain.setValueAtTime(1, ctx.currentTime);
                active.output.gain.linearRampToValueAtTime(0, end);
                player.onended = () => {
                    player.disconnect();
                    active.output.disconnect();
                };
                player.stop(end);
            } else {
                if (player.buffer) player.stop();
                player.disconnect();
                active?.output.disconnect();
            }
        }
        if (!current.current) return;
        current.current = null;
        window.speechSynthesis.cancel();
        if (window.speechSynthesis.paused) window.speechSynthesis.resume();
    }
    function ended(nextAt = 0) {
        finishLine.current?.(true);
        finishLine.current = undefined;
        setMode("off");
        if (autoRef.current) {
            advance.current = nextAt;
            next();
        }
    }
    function audioError(player: AudioBufferSourceNode | null) {
        if (player !== audio.current) return;
        release();
        setMode("off");
        setError("旁白无法播放，请检查录音和浏览器音频权限后重试。");
    }
    function schedule(ctx: AudioContext, player: AudioBufferSourceNode, samples: Float32Array<ArrayBuffer>, tail: number, nextAt = 0) {
        const previous = playback.current;
        const factor = speedRef.current;
        const adjusted = stretchSpeech(samples, ctx.sampleRate, factor * 100);
        const buffer = ctx.createBuffer(1, adjusted.length, ctx.sampleRate);
        buffer.copyToChannel(adjusted, 0);
        const output = ctx.createGain();
        player.connect(output);
        output.connect(ctx.destination);
        player.onended = () => {
            if (audio.current !== player) return;
            audio.current = null;
            playback.current = null;
            player.disconnect();
            output.disconnect();
            // 以实际音频时间为基准，翻页渲染和预取耗时都算在停顿内。
            const gap = pagePause(page, text, readingStyle) / 1000;
            ended(startAt + buffer.duration + (gap - tail / ctx.sampleRate) / factor);
        };
        player.buffer = buffer;
        // 用原始页面时间定位，新倍速总从同一份页面音频计算，避免反复变速累积失真。
        const now = ctx.currentTime;
        const offset = previous ? (Math.max(0, now - previous.start) * previous.speed) / factor : 0;
        const when = Math.max(now, previous?.start ?? nextAt);
        const startAt = when - offset;
        const old = audio.current;
        if (old && old !== player) {
            old.onended = null;
            old.stop();
            old.disconnect();
            previous?.output.disconnect();
        }
        audio.current = player;
        playback.current = { samples, start: startAt, speed: factor, tail, output };
        player.start(when > now ? when : 0, offset);
        setDuration(adjusted.length / ctx.sampleRate);
    }
    async function playAudio(recordings: BookAudio[], singleLine?: number, nextAt = 0) {
        setMode("loading");
        let player: AudioBufferSourceNode | null = null;
        try {
            // 在点击时解锁，翻页沿用同一音频上下文，整页解码后一次排好停顿。
            const ctx = (context.current ??= new window.AudioContext());
            player = ctx.createBufferSource();
            audio.current = player;
            await ctx.resume();
            if (player !== audio.current) return;
            const pending = queued.current;
            queued.current = null;
            const ready = pending && pending.keys === recordings.map((c) => c.storageKey).join(",") ? await pending.result : null;
            if (ready && "error" in ready) throw ready.error;
            const parts = [];
            for (const [index, clip] of recordings.entries()) {
                if (player !== audio.current) return;
                const mono = ready ? ready.audio[index] : await decodeRecording(ctx, clip);
                if (player !== audio.current) return;
                const speaker = multi ? lines?.[singleLine ?? index]?.speaker : 0;
                parts.push(styleSpeech(mono, ctx.sampleRate, readingStyle, speaker, clip.synthesisRate, clip.startMs, multi ? "" : text));
            }
            const pageAudio = joinSpeech(parts, ctx.sampleRate, lines, text, readingStyle);
            schedule(ctx, player, pageAudio, parts[parts.length - 1].tail, nextAt - parts[0].lead / ctx.sampleRate / speedRef.current);
            setMode("playing");
        } catch {
            audioError(player);
        }
    }
    function start(recordings = clips, index?: number, nextAt = 0, complete?: (played: boolean) => void) {
        release();
        finishLine.current = complete;
        setError("");
        last.current = recordings;
        setDuration(undefined);
        setLine(index);
        if (wordless) {
            setMode("looking");
            timer.current = window.setTimeout(() => ended(), 4000);
            return;
        }
        if (recordings?.length) {
            void playAudio(recordings, index, nextAt);
            return;
        }
        speak(0);
    }
    function speak(offset: number) {
        if (!voice) return;
        spokenOffset.current = offset;
        const speech = new window.SpeechSynthesisUtterance(text.slice(offset));
        speech.onboundary = (event) => {
            if (current.current === speech) spokenOffset.current = offset + event.charIndex;
        };
        current.current = speech;
        speech.voice = voice;
        speech.lang = voice.lang;
        deviceSpeed.current = speedRef.current;
        speech.rate = (0.9 * readingStyle.narratorRate * deviceSpeed.current) / 100;
        speech.volume = readingStyles[readingStyle.preset].volume;
        speech.onend = () => {
            if (current.current !== speech) return;
            current.current = null;
            ended();
        };
        function failed() {
            if (current.current !== speech) return;
            current.current = null;
            setMode("off");
            setError("朗读失败，请检查本机中文语音，或手动翻页。");
        }
        speech.onerror = failed;
        setMode("playing");
        try {
            window.speechSynthesis.speak(speech);
        } catch {
            failed();
        }
    }
    useEffect(() => {
        if (speedRef.current === speed) return;
        speedRef.current = speed;
        const ctx = context.current;
        if (ctx && playback.current) {
            try {
                schedule(ctx, ctx.createBufferSource(), playback.current.samples, playback.current.tail);
            } catch {
                audioError(audio.current);
            }
        } else if (current.current && mode === "playing") {
            release();
            speak(spokenOffset.current);
        }
    }, [speed]);
    // 仅在连续朗读时预取下一页。切到目标页后消费一次，避免复用已调速或已剪辑的采样。
    const nextKeys = nextClips?.map((c) => c.storageKey).join(",");
    useEffect(() => {
        if (!auto) {
            queued.current = null;
            return;
        }
        if (mode !== "playing" || !nextKeys || !nextClips || queued.current?.keys === nextKeys) return;
        const ctx = context.current;
        if (!ctx) return;
        const timer = window.setTimeout(() => {
            queued.current = {
                keys: nextKeys,
                result: Promise.all(nextClips.map((clip) => decodeRecording(ctx, clip))).then(
                    (audio) => ({ audio }),
                    (error) => ({ error }),
                ),
            };
        }, 350);
        return () => window.clearTimeout(timer);
    }, [mode, auto, nextKeys]);
    const clipKeys = clips?.map((c, i) => [c.storageKey, c.startMs, c.synthesisRate, lines?.[i]?.speaker, lines?.[i]?.pauseMs].join("/")).join(",");
    const roleRates = readingStyle.roleRates?.join(",");
    useEffect(() => {
        setMode("off");
        setError("");
        setDuration(undefined);
        if (advance.current !== undefined) {
            const when = advance.current;
            advance.current = undefined;
            start(clips, undefined, when);
        }
        return release;
    }, [page, text, clipKeys, wordless, readingStyle.preset, readingStyle.narratorRate, readingStyle.characterRate, roleRates, readingStyle.pause]);
    if (wordless && mode === "off") return <small>一起看图，手动翻页</small>;
    if (!voice && !voiceName) return <small>未找到本机中文语音，可手动翻页</small>;
    const label = multi && lines?.some((l) => l.speaker > 0) ? "分角色配音" : voiceName ? "AI 旁白 · " + voiceName : "本机中文朗读";
    return (
        <div className="pb-listen" role="group" aria-label={label}>
            {voiceName && (
                <small>
                    {label}
                    {preview && (mode !== "off" || duration !== undefined) && (line === undefined ? " · 本页" : " · 第" + (line + 1) + "段")}
                    {preview && duration !== undefined && " · 播放 " + duration.toFixed(1) + " 秒"}
                </small>
            )}
            {mode === "off" ? (
                (!preview || !!clips) && (
                    <button onClick={() => start()}>
                        <AudioLines />
                        {preview ? "试听本页" : "听故事"}
                    </button>
                )
            ) : (
                <>
                    {mode === "looking" ? (
                        <small>无字页，稍后自动翻页</small>
                    ) : mode === "loading" ? (
                        <small>正在加载旁白…</small>
                    ) : (
                        <>
                            <button
                                onClick={() => {
                                    if (audio.current && context.current) {
                                        const player = audio.current;
                                        const paused = mode === "paused";
                                        setMode("loading");
                                        void (paused ? context.current.resume() : context.current.suspend())
                                            .then(() => {
                                                if (player === audio.current) setMode(paused ? "playing" : "paused");
                                            })
                                            .catch(() => audioError(player));
                                        return;
                                    }
                                    if (mode === "paused") {
                                        if (current.current && deviceSpeed.current !== speedRef.current) {
                                            release();
                                            speak(spokenOffset.current);
                                            return;
                                        }
                                        window.speechSynthesis.resume();
                                        setMode("playing");
                                    } else {
                                        window.speechSynthesis.pause();
                                        setMode("paused");
                                    }
                                }}
                            >
                                {mode === "paused" ? (
                                    <>
                                        <Play />
                                        继续听
                                    </>
                                ) : (
                                    <>
                                        <Pause />
                                        暂停
                                    </>
                                )}
                            </button>
                            <button onClick={() => start(last.current, line)}>
                                <Repeat1 />
                                重听
                            </button>
                        </>
                    )}
                    <button
                        onClick={() => {
                            release();
                            setMode("off");
                        }}
                    >
                        <Square />
                        停止
                    </button>
                </>
            )}
            {!preview && (
                <button
                    aria-pressed={auto}
                    onClick={() => {
                        autoRef.current = !auto;
                        setAuto(!auto);
                    }}
                >
                    自动翻页{auto ? "开" : "关"}
                </button>
            )}
            {error && <small role="alert">{error}</small>}
        </div>
    );
}
