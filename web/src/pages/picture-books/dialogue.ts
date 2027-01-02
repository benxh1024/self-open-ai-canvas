import type { BookDialogue, BookDraft, BookNarrator, BookNarration, DialogueLine } from "@/services/api/picture-books";

export function audioForPage(track: BookNarration | undefined, id: string) {
    if (!track) return;
    const clips = track.parts ? track.parts[id] : track.clips[id] ? [track.clips[id]] : undefined;
    return clips?.length && clips.every((c) => c.storageKey) ? clips : undefined;
}

function identify(context: string, names: string[], after: boolean) {
    const clauses = context.trim().split(/[。！？；\n]/);
    const clause = after ? clauses[0] : clauses.at(-1)!;
    if (!clause) return;
    // “熊妈妈”在正文常简写成“妈妈”，只接受能唯一对应的称呼。
    const matches = names
        .flatMap((name, index) => {
            const alias = name.match(/妈妈$|爸爸$|奶奶$|爷爷$/)?.[0];
            const label = alias && !clause.includes(name) && names.filter((n) => n.endsWith(alias)).length === 1 ? alias : name;
            const at = clause.indexOf(label);
            if (at < 0 || (after && at !== 0)) return [];
            const cue = clause.slice(at + label.length);
            if (after && (!/^(?:轻声|笑着|大声|小声)?(?:说|问|喊|答|道|唱|嘀咕|回应|嚷)/.test(cue) || /[：:]\s*$/.test(cue))) return [];
            if (!after && !/[：:]\s*$/.test(cue) && !/(?:说|问|喊|答|道|唱|嘀咕|回应|嚷)[，,]?\s*$/.test(cue)) return [];
            return [{ at, index, length: label.length }];
        })
        .sort((a, b) => a.at - b.at || b.length - a.length);
    if (!matches.length) return;
    if (matches[0].at === 0 || matches.length === 1) return matches[0].index;
}

// 保存码点边界，服务端按书稿原文取词。无法判断说话人时留给家长选择。
export function splitDialogue(text: string, names: string[]): DialogueLine[] {
    const pieces: { text: string; quote: boolean }[] = [];
    let offset = 0;
    function add(part: string, quote: boolean) {
        if (!part) return;
        if (!quote && pieces.length && /^[\s，。！、？；,.!?…]+$/.test(part)) {
            pieces[pieces.length - 1].text += part;
            return;
        }
        pieces.push({ text: part, quote });
    }
    for (const m of text.matchAll(/“[^”]+”|「[^」]+」|『[^』]+』|"[^"]+"/gu)) {
        if (/^[“「『"](?:哗啦|咚咚|叮咚|滴答|沙沙|扑通|轰隆|呼呼)[啦咚哗呼滴答沙通隆—…]*[”」』"]$/u.test(m[0])) continue;
        add(text.slice(offset, m.index), false);
        add(m[0], true);
        offset = m.index + m[0].length;
    }
    add(text.slice(offset), false);
    if (pieces.length > 24 || pieces.some((p) => !p.text.trim())) return [{ end: Array.from(text).length, speaker: -1 }];
    let end = 0;
    return pieces.map((p, i) => {
        end += Array.from(p.text).length;
        if (!p.quote) return { end, speaker: 0 };
        const before = pieces[i - 1],
            after = pieces[i + 1];
        const address = names.findIndex((n) => p.text.slice(1).startsWith(n + "，"));
        const index = (before && !before.quote ? identify(before.text, names, false) : undefined) ?? (after && !after.quote ? identify(after.text, names, true) : undefined) ?? (address >= 0 && names.length === 2 ? 1 - address : undefined);
        return { end, speaker: index === undefined ? -1 : index + 1 };
    });
}

// 以码点计数，优先在句末、引语前断开，短语气词和右引号留在相邻的句子里。
export function splitNarration(text: string, commaThreshold = 16): DialogueLine[] {
    const chars = Array.from(text);
    const lines: DialogueLine[] = [];
    const content = chars.map((c) => /[\p{L}\p{N}]/u.test(c));
    let left = content.filter(Boolean).length;
    let count = 0;
    let closing = "";
    const quotes: Record<string, string> = { "“": "”", "「": "」", "『": "』", '"': '"' };
    for (let i = 0; i < chars.length && lines.length < 23; i++) {
        const c = chars[i];
        if (content[i]) {
            count++;
            left--;
        }
        if (closing) {
            if (c !== closing) continue;
            closing = "";
            // 引号内的拟声词、称谓与后面的叙述连读。
            if (i + 1 < chars.length && !/[。！？!?；;…\n“「『"]/u.test(chars[i + 1]) && !/[。！？!?…]/u.test(chars[i - 1])) continue;
        } else if (quotes[c]) {
            closing = quotes[c];
            // 保留引语前的提示词，允许冒号后有空格或换行。
            const before = chars
                .slice(lines.at(-1)?.end ?? 0, i)
                .join("")
                .trimEnd();
            const end = chars.indexOf(closing, i + 1);
            if (count >= 5 && left >= 5 && end > i && /(?:[：:]|[说问喊答道叫][，,]?)$/u.test(before) && content.slice(i + 1, end).filter(Boolean).length >= 5) {
                lines.push({ end: i, speaker: 0 });
                count = 0;
            }
            continue;
        }
        if (count < 5 || left < 5) continue;
        if (/[。！？!?；;…\n”」』"]/u.test(c) || (count >= commaThreshold && /[，,]/u.test(c))) {
            const next = chars.slice(i + 1).join("");
            if (/^\s*[\p{L}\p{N}]{1,4}[：:]\s*[“「『"]/u.test(next) || (/\n/u.test(c) && /[：:]\s*$/u.test(chars.slice(0, i).join("")))) continue;
            while (i + 1 < chars.length && /[。！？!?；;…，,\s”」』]/u.test(chars[i + 1])) i++;
            lines.push({ end: i + 1, speaker: 0 });
            count = 0;
        }
    }
    if (chars.length) lines.push({ end: chars.length, speaker: 0 });
    return lines;
}

export function soloDialogue(book: BookDraft, narrator: string, splitPage?: number): BookDialogue {
    const saved = book.dialogue?.solo ? book.dialogue : undefined;
    return {
        solo: true,
        voices: [saved?.voices[0] ?? narrator],
        pages: book.pages.map((p, i) => {
            if (p.wordless) return [];
            if (!i) return [{ speaker: 0, end: Array.from(book.title).length }];
            if (i !== splitPage) {
                if (saved?.pages[i]?.length) return saved.pages[i];
                if (book.narration?.clips[p.id]?.storageKey) return [{ speaker: 0, end: Array.from(p.text).length }];
            }
            return splitNarration(p.text);
        }),
    };
}

export function dialogueFor(book: BookDraft, voices: BookNarrator[]): BookDialogue {
    const names = book.roles?.map((r) => r.name) ?? [];
    const saved = book.dialogue?.solo ? undefined : book.dialogue;
    const lead = book.narration?.narrator.id;
    const narrator = voices.find((v) => v.id === lead) ?? voices.find((v) => !v.managed);
    return {
        voices: saved?.voices ?? [
            narrator?.id ?? "",
            ...names.map((name, i) => {
                const p = book.profiles?.find((r) => r.name === name);
                const preferred = p?.speechVoiceId ?? (p?.voiceProfileId ? voices.find((v) => v.profileId === p.voiceProfileId)?.id : undefined);
                if (preferred) return preferred;
                if (p?.voiceProfileId) return "";
                const others = voices.filter((v) => !v.managed && (v.profileId ? v.profileId !== narrator?.profileId : v.id !== narrator?.id));
                return others.length ? others[i % others.length].id : "";
            }),
        ],
        pages: book.pages.map((page, i) => (page.wordless ? [] : saved?.pages[i]?.length ? saved.pages[i] : i === 0 ? [{ end: Array.from(book.title).length, speaker: 0 }] : splitDialogue(page.text, names))),
    };
}
