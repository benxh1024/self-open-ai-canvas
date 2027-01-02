import type { BookAudio, BookDraft } from "@/services/api/picture-books";
import { splitNarration } from "./dialogue";
import { balanceSpeech, protectOpening } from "./speech-audio";

export type SpeechSegment = { page: number; line: number; words: string; clip?: BookAudio };

export function speechSegments(book: BookDraft) {
    const segments: SpeechSegment[] = [];
    const track = book.narration;
    book.pages.forEach((p, page) => {
        if (p.wordless) return;
        const words = page === 0 ? book.title : p.text;
        const lines = track?.parts && book.dialogue?.pages[page];
        if (!lines?.length) {
            segments.push({ page, line: 0, words, clip: track?.clips[p.id] });
            return;
        }
        const chars = Array.from(words);
        let start = 0;
        lines.forEach(({ end }, line) => {
            segments.push({ page, line, words: chars.slice(start, end).join(""), clip: track?.parts?.[p.id]?.[line] });
            start = end;
        });
    });
    return segments;
}

function letters(s: string) {
    return Array.from(
        s
            .normalize("NFKC")
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]/gu, ""),
    );
}

export function mustReview(book: BookDraft) {
    return speechSegments(book).filter((part) => {
        const note = part.clip && book.speechNotes?.[part.clip.storageKey];
        return note && (note.pending || (!note.confirmed && (note.status === "failed" || note.status === "different")));
    });
}

export type Inspection = { notes: string[]; balanced: string[]; startMs?: number; levelDb?: number };

// 只建议跳过开头孤立的弱音。保留正文前 180ms，不对已有人工起点二次裁切。
function suggestedStart(powers: number[], loudest: number, words: string) {
    if (protectOpening(words)) return;
    const first = powers.findIndex((v) => v >= loudest * 0.001);
    if (first < 0 || first > 8) return;
    let end = first;
    for (let i = first; i < powers.length; i++) {
        if (powers[i] < loudest * 0.001) continue;
        if (i - end > 45) {
            // 零星底噪不作为正文，但不跳过持续的轻声。
            if (powers[i] < loudest * 0.01 && powers.slice(i, i + 8).filter((v) => v >= loudest * 0.001).length < 3) continue;
            if (powers.length - i >= 40) return (i - 18) * 10;
            return;
        }
        if (i > 24 || powers[i] > loudest * 0.12) return;
        end = i;
    }
}

export function inspectSpeech(samples: Float32Array, rate: number, { words, clip }: SpeechSegment, multi = false): Inspection {
    const start = clip?.startMs ?? 0;
    const offset = Math.round((start * rate) / 1000);
    if (offset >= samples.length) return { notes: ["播放起点已超出录音"], balanced: [] };
    const audio = balanceSpeech(samples.subarray(offset), rate, start || multi ? "" : words);
    const { powers, loudest, initialSilenceMs, finalSilenceMs } = audio;
    const notes: string[] = [],
        balanced: string[] = [];
    const chars = letters(words);
    const length = chars.length;
    const seconds = (((audio.samples.length - audio.lead - audio.tail) / rate) * (clip?.synthesisRate ?? 100)) / 100;
    if (/^\p{Script=Han}+$/u.test(chars.join(""))) {
        if (length >= 10 && length > seconds * 6) notes.push("录音偏短");
        if (seconds >= 4 && seconds > length * 0.65) notes.push("语速可能偏慢");
    }
    if (audio.longestGapMs >= 1500) balanced.push("句中停顿至少 1.5 秒");
    if (initialSilenceMs >= 1500 || finalSilenceMs >= 1500) balanced.push("首尾静音较长");
    const startMs = !start && initialSilenceMs <= 80 ? suggestedStart(powers, loudest, words) : undefined;
    const onset = powers.slice(initialSilenceMs / 10, initialSilenceMs / 10 + 30);
    if (!startMs && seconds >= 1 && Math.max(...onset) < audio.meanPower * 0.16) balanced.push("起音偏轻");
    // 最后几个有声帧仍有较强能量，紧接极短的编码静音，可能是话没说完。
    const last = powers.length - 1 - finalSilenceMs / 10;
    if (seconds >= 0.5 && finalSilenceMs <= 40 && Math.max(powers[last], powers[last - 1]) > loudest * 0.2 && (finalSilenceMs === 0 || powers.slice(last - 5, last).some((v) => v < loudest * 0.12))) notes.push("尾音可能截断");
    return { notes, balanced, startMs, levelDb: 10 * Math.log10(audio.meanPower) };
}

export type SpeechReport = SpeechSegment & Inspection & { transcript?: string; minor?: boolean; unreadable?: boolean; issue?: string };

export function speechRedo(book: BookDraft, part: SpeechSegment) {
    const track = book.narration!;
    const multi = !!track.parts;
    const pending = part.clip && book.speechNotes?.[part.clip.storageKey]?.pending;
    return { action: "narratePage" as const, page: part.page, narratorId: track.narrator.id, multi, ...(multi && part.page > 0 ? { line: part.line } : {}), ...(pending ? { replacePending: true } : {}) };
}

export function splitRepair(book: BookDraft, part: SpeechSegment) {
    const track = book.narration;
    if (!part.page || !track || (track.parts && !book.dialogue?.solo)) return;
    if (!part.clip?.storageKey && !book.pageTakes?.[book.pages[part.page].id]) return;
    const lines = track.parts ? book.dialogue!.pages[part.page] : undefined;
    const start = lines?.[part.line - 1]?.end ?? 0;
    let suggestion = splitNarration(part.words);
    if (suggestion.length === 1) suggestion = splitNarration(part.words, 5);
    const splitAt = suggestion.slice(0, -1).map((l) => start + l.end);
    if (!splitAt.length || (lines?.length ?? 1) + splitAt.length > 24) return;
    return { action: "narratePage" as const, page: part.page, line: part.line, splitAt, multi: true, narratorId: track.narrator.id };
}

export function recordingKey(s: SpeechSegment) {
    return JSON.stringify([s.page, s.line, s.clip?.storageKey, s.clip?.startMs, s.clip?.synthesisRate, s.words]);
}

export function qualityRows(book: BookDraft, reports: SpeechReport[]) {
    const levels = reports.flatMap((r) => (r.levelDb === undefined ? [] : [r.levelDb])).sort((a, b) => a - b);
    const median = levels[Math.floor(levels.length / 2)];
    return reports.map((r) => {
        const notes = r.notes.slice(),
            balanced = r.balanced.slice();
        const note = book.speechNotes?.[r.clip!.storageKey];
        if (note?.pending) notes.unshift("有新录音待选择");
        const minorDifference = !!r.minor && !note?.confirmed;
        const urgent = notes.length > 0 || (!!r.issue && !r.minor);
        if (r.issue && (!r.minor || minorDifference)) notes.unshift(r.issue);
        if (r.startMs !== undefined) notes.push("开头可能有杂音");
        if (levels.length >= 3 && r.levelDb !== undefined && Math.abs(r.levelDb - median) >= 6) balanced.push(r.levelDb < median ? "音量偏小" : "音量偏大");
        const minor = minorDifference && !urgent && r.startMs === undefined;
        const status = urgent || minor ? "review" : r.startMs !== undefined ? "fix" : r.transcript === undefined ? "unchecked" : "clear";
        return { ...r, notes, balanced, minor, status };
    });
}
