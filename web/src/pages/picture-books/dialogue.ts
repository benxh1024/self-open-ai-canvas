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

export function dialogueFor(book: BookDraft, voices: BookNarrator[]): BookDialogue {
    const names = book.roles?.map((r) => r.name) ?? [];
    const saved = book.dialogue;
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
