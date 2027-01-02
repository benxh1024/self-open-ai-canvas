import { expect, test } from "bun:test";
import { balanceSpeech, defaultPause, joinSpeech, pagePause, styleSpeech } from "../src/pages/picture-books/speech-audio";
import { presetStyle } from "../src/pages/picture-books/reading-styles";

import { splitNarration } from "../src/pages/picture-books/dialogue";
import { inspectSpeech, qualityRows, recordingKey, splitRepair } from "../src/pages/picture-books/speech-review";
import type { BookDraft } from "../src/services/api/picture-books";
const rate = 8000;
test("单旁白保留完整原文和引语，使用码点切分，避免过短台词和超过分段上限", () => {
    const parts = ["🐻原来是红色小车嘟嘟！", "它揉着大眼睛说：", "“天黑了，我找不到自己的小车床。”"];
    const text = parts.join("");
    const lines = splitNarration(text);
    expect(
        lines.map((line, i) =>
            Array.from(text)
                .slice(lines[i - 1]?.end ?? 0, line.end)
                .join(""),
        ),
    ).toEqual(parts);
    expect(lines.every((l) => l.speaker === 0)).toBe(true);
    expect(splitNarration("栗栗大声回答：“我在呢！”")).toHaveLength(1);
    const long = "晚安，小车嘟嘟！".repeat(35);
    expect(splitNarration(long)).toHaveLength(24);
    expect(splitNarration(long).at(-1)?.end).toBe(long.length);
});
test("长引语独立合成，保留短提示语、换行、拟声词和整页码点位置", () => {
    const words = "晚风吹过积木广场，栗栗抬头一望：\n “快看，积木塔那边好像有什么在发光！”";
    expect(splitNarration(words).map((x) => x.end)).toEqual([18, 37]);
    expect(splitNarration("栗栗捡起地上的纸条，上面画着一个橙色小太阳。“别怕，我举着灯陪你找！”").map((x) => x.end)).toEqual([22, 35]);
    expect(splitNarration("她轻轻地问，『小熊今天会来吗？』").map((x) => x.end)).toEqual([6, 16]);
    expect(splitNarration("小熊打开了门。她说：“外面下雨了吗？”").map((x) => x.end)).toEqual([10, 19]);
    expect(splitNarration("他们一起听见“叮咚”一声门铃响了。")).toHaveLength(1);
    const book = { narration: { parts: {}, narrator: { id: "v" } }, dialogue: { solo: true, pages: [[], [{ end: 6 }, { end: 43 }]] } } as BookDraft;
    const segment = { page: 1, line: 1, words, clip: { storageKey: "voice" } };
    expect(splitRepair(book, segment)?.splitAt).toEqual([24]);
    const broken = { ...book, pages: [{ id: "c" }, { id: "a" }], pageTakes: { a: { lines: [], parts: [] } } } as BookDraft;
    const incomplete = { page: 1, line: 0, words: "栗栗捡起地上的纸条，上面画着一个橙色小太阳。", clip: { storageKey: "" } };
    expect(splitRepair(broken, incomplete)?.splitAt).toEqual([10]);
    expect(splitRepair({ ...broken, pageTakes: undefined }, incomplete)).toBeUndefined();
    book.dialogue!.solo = false;
    expect(splitRepair(book, segment)).toBeUndefined();
});
test("检查按录音语速、人工起点和处理前的静音判断，不把加速合成当成漏读", () => {
    const seg = { page: 1, line: 0, words: "他们顺着积木路往前开", clip: { storageKey: "a", startMs: 2000, synthesisRate: 150 } };
    const s = new Float32Array(3.4 * rate).fill(0.06, 2 * rate, 3.3 * rate);
    expect(inspectSpeech(s.slice(), rate, seg).notes).toEqual([]);
    expect(inspectSpeech(s.slice(), rate, { ...seg, clip: undefined })).toMatchObject({ notes: ["录音偏短"], balanced: ["首尾静音较长"] });
    expect(inspectSpeech(s.slice().fill(0.06, 0, rate / 4), rate, { ...seg, clip: undefined }).balanced).toContain("句中停顿至少 1.5 秒");
    expect(inspectSpeech(s.slice(0, rate), rate, seg).notes).toContain("播放起点已超出录音");
});

test("分句起点只建议跳过孤立弱声，保留语气词、已指定起点和连续轻声", () => {
    const seg = { page: 1, line: 1, words: "原来是红色小车嘟嘟", clip: { storageKey: "one" } };
    const signal = new Float32Array(rate * 3).fill(0.02, 160, 880).fill(0.12, rate, rate * 2);
    const check = (words = seg.words, startMs = 0) => inspectSpeech(signal.slice(), rate, { ...seg, words, clip: { ...seg.clip, startMs } }, true);
    expect(check().startMs).toBe(820);
    expect(check("啊，好大的海！").startMs).toBeUndefined();
    expect(check(seg.words, 820).startMs).toBeUndefined();
    expect(inspectSpeech(signal.slice(), rate, seg, false).startMs).toBeUndefined();
    signal.fill(0.02, 880, rate);
    expect(check().startMs).toBeUndefined();
    expect(check().balanced).toContain("起音偏轻");
});
test("短句拖长、异常收尾和完整尾音分开提示", () => {
    const seg = { page: 1, line: 0, words: "早上好" };
    const signal = new Float32Array(5 * rate).fill(0.1);
    expect(inspectSpeech(signal.slice(), rate, seg).notes).toEqual(["语速可能偏慢", "尾音可能截断"]);
    expect(inspectSpeech(signal.fill(0, 4 * rate), rate, seg).notes).toEqual(["语速可能偏慢"]);
});
test("同一段既漏读又有前导声时仍优先复听，未转写不能判为通过，修改起点使原报告失效", () => {
    const r = { page: 1, line: 1, words: "小车", clip: { storageKey: "one" }, notes: [], startMs: 820, balanced: [], levelDb: -33 };
    const quiet = { ...r, notes: [], startMs: undefined, levelDb: -21 };
    const rows = qualityRows({} as BookDraft, [r, { ...r, issue: "可能漏读" }, quiet, { ...quiet, transcript: "小车" }]);
    expect(rows.map((r) => r.status)).toEqual(["fix", "review", "unchecked", "clear"]);
    expect(rows[0].balanced).toContain("音量偏小");
    expect(recordingKey(r)).not.toEqual(recordingKey({ ...r, clip: { ...r.clip, startMs: 820 } }));
});
test("去掉静音后孤立的句尾爆音，保留正常尾音、连续发声和单个短句", () => {
    const input = new Float32Array(rate).fill(0.08, 0, 5600);
    const clean = balanceSpeech(input.slice(), rate);
    input.fill(0.4, 7440, 7840);
    const fixed = balanceSpeech(input.slice(), rate);
    expect(fixed.samples.length).toBe(clean.samples.length);
    expect(fixed.samples[2000]).toBeCloseTo(clean.samples[2000], 6);
    expect(balanceSpeech(input.slice().fill(0.08, 7440, 7840), rate).samples.length).toBeGreaterThan(7400);
    expect(balanceSpeech(input.slice().fill(0.08, 5600, 7440), rate).samples.length).toBeGreaterThan(7400);
    expect(balanceSpeech(input.slice().fill(0, 0, 5600), rate).samples.length).toBeGreaterThan(0);
});
test("过滤正文后长静音中的窄脉冲，保留相连、分离的正常尾音和独立短音", () => {
    const base = new Float32Array(rate).fill(0.12, 0, 5000);
    const pulse = base.slice().fill(0.06, 7600, 7680).fill(0.015, 7680, 7760);
    expect(balanceSpeech(pulse.slice(), rate).samples.length).toBe(balanceSpeech(base, rate).samples.length);
    expect(balanceSpeech(pulse.slice().fill(0.06, 7600, 7920), rate).samples.length).toBeGreaterThan(7600);
    expect(balanceSpeech(pulse.slice().fill(0.04, 5000, 6400), rate).samples.length).toBeGreaterThan(7600);
    expect(balanceSpeech(pulse.slice().fill(0, 0, 5000), rate).samples.length).toBeGreaterThan(0);
});
test("仅过滤长静音后横跨两帧的强脉冲，保留三帧尾音和短停顿", () => {
    const base = new Float32Array(rate).fill(0.1, 0, 4800);
    const pulse = base.slice().fill(0.18, 7520, 7680).fill(0.04, 7680, 7760);
    expect(balanceSpeech(pulse.slice(), rate).samples.length).toBe(balanceSpeech(base.slice(), rate).samples.length);
    expect(balanceSpeech(pulse.slice().fill(0.18, 7680, 7760), rate).samples.length).toBeGreaterThan(7600);
    expect(balanceSpeech(pulse.slice().fill(0.1, 4800, 5600), rate).samples.length).toBeGreaterThan(7600);
});
test("整页旁白只过滤开头孤立的弱前导声，保留语气词、连续起音、手动起点和短对白", () => {
    const signal = new Float32Array(rate * 2).fill(0.02, 160, 800).fill(0.12, 8000);
    const read = (text: string, start = 0) => styleSpeech(signal.slice(), rate, presetStyle("warm"), 0, 115, start, text).samples;
    expect(read("积木城要关灯啦").length).toBe(8000 + 360);
    expect(read("啊，好大的海！").length).toBeGreaterThan(10000);
    expect(read("好呀").length).toBeGreaterThan(10000);
    expect(read("积木城要关灯啦", 5).length).toBeGreaterThan(10000);
    expect(read("").length).toBeGreaterThan(10000);
    const connected = signal.slice().fill(0.12, 960);
    expect(balanceSpeech(connected, rate, "积木城要关灯啦").samples[500]).toBeGreaterThan(0);
    const loud = signal.slice().fill(0.11, 160, 800);
    expect(balanceSpeech(loud, rate, "积木城要关灯啦").samples.length).toBeGreaterThan(10000);
});
test("轻声起句平滑靠近后文音量，保留强弱与峰值余量", () => {
    const pcm = new Float32Array(3 * rate).fill(0.03, 0, rate).fill(0.12, rate);
    const { samples } = balanceSpeech(pcm, rate);
    const ratio = samples[2 * rate] / samples[rate / 2];
    expect(ratio).toBeGreaterThan(1);
    expect(ratio).toBeLessThan(2.5);
    expect(samples[rate - 1] * 4).toBeCloseTo(samples[rate], 4);
    expect(samples[0]).toBe(0);
    expect(samples.at(-1)).toBe(0);
});
test("页间留白区分封面、续句、问句和朗读风格", () => {
    const warm = presetStyle("warm");
    expect(pagePause(0, "晚安，小车嘟嘟", warm)).toBe(850);
    expect(pagePause(2, "我们走吧。", warm)).toBe(620);
    expect(pagePause(1, "“真的吗？”", warm)).toBe(780);
    expect(pagePause(2, "走着走着，", warm)).toBe(340);
    expect(pagePause(2, "睡吧。", presetStyle("bedtime"))).toBeGreaterThan(620);
    expect(pagePause(2, "快来！", presetStyle("lively"))).toBeLessThan(620);
});
function sample(level: number) {
    const mono = new Float32Array(4 * rate);
    mono.fill(level, rate, rate * 1.5);
    mono.fill(-level, rate * 2.5, rate * 3);
    return balanceSpeech(mono, rate);
}

test("保留说话长度，修剪首尾静音、压缩长停顿，平衡音量且避免削波", () => {
    const quiet = sample(0.01),
        loud = sample(0.5);
    expect(quiet.samples.length).toBe((1000 + 440 + 45 + 50) * 8);
    expect(quiet.samples[rate / 4]).toBeCloseTo(loud.samples[rate / 4], 5);
    expect(quiet.samples[rate / 4]).toBeGreaterThan(0);
    expect(quiet.samples[rate + rate / 4]).toBeLessThan(0);
    const transient = new Float32Array(8000).fill(0.02);
    transient[1000] = 0.5;
    expect(Math.max(...balanceSpeech(transient, rate).samples)).toBeLessThan(0.87);
    expect(() => balanceSpeech(new Float32Array(800), rate)).toThrow();
});

test("问答、旁白和同一人续读采用不同的段间停顿，手动值覆盖自动安排", () => {
    const lines = [
        { speaker: 1, end: 5 },
        { speaker: 0, end: 7 },
        { speaker: 2, end: 8 },
        { speaker: 2, end: 9 },
        { speaker: 1, end: 10 },
    ];
    const text = "“🐻呢？”来了啊好嗯";
    expect([1, 2, 3, 4].map((i) => defaultPause(lines, i, text))).toEqual([500, 400, 240, 320]);
    const a = sample(0.03),
        b = sample(0.08);
    const total = a.samples.length + b.samples.length - a.tail - b.lead;
    expect(joinSpeech([a, b], rate, lines, text).length).toBe(total + 4000);
    expect(joinSpeech([a, b], rate, [lines[0], { ...lines[1], pauseMs: 600 }], text).length).toBe(total + 4800);
    expect(joinSpeech([a, b], rate, lines, text, presetStyle("bedtime")).length).toBeGreaterThan(total + 4000);
    expect(joinSpeech([a, b], rate, [lines[0], { ...lines[1], pauseMs: 600 }], text, presetStyle("lively")).length).toBe(total + 4800);
});

test("按录音合成语速补差，独立角色和手动停顿优先", () => {
    const pcm = new Float32Array(rate).fill(0.04);
    const style = { ...presetStyle("lively"), roleRates: [150, 85], pause: "long" as const };
    const size = (speaker: number, origin?: number) => styleSpeech(pcm.slice(), rate, style, speaker, origin).samples.length;
    expect(size(0, 130)).toBe(rate);
    expect(size(1, 150)).toBe(rate);
    expect(size(1, 120)).toBe(6400);
    expect(size(2)).toBe(Math.round(rate / 0.85));
    expect(size(0)).toBe(Math.round(rate / 1.3));
    const lines = [
        { speaker: 0, end: 1 },
        { speaker: 2, end: 2 },
    ];
    expect(defaultPause(lines, 1, "好呀", style)).toBe(540);
    expect(defaultPause(lines, 1, "好呀", { ...style, pause: "short" })).toBe(300);
    const a = sample(0.1);
    expect(joinSpeech([a, a], rate, [lines[0], { ...lines[1], pauseMs: 200 }], "好呀", style).length).toBe(a.samples.length * 2 - a.tail - a.lead + 1600);
});

test("四种朗读风格按说话人变速，尾帧不足 10 毫秒仍完整，音高稳定", () => {
    const hz = 220;
    const pcm = Float32Array.from({ length: rate + 35 }, (_, i) => 0.3 * Math.sin((i * hz * 2 * Math.PI) / rate));
    const render = (preset: Parameters<typeof presetStyle>[0], speaker = 0) => styleSpeech(pcm.slice(), rate, presetStyle(preset), speaker).samples;
    const warm = render("warm"),
        bed = render("bedtime"),
        fast = render("lively", 1);
    expect(warm.length).toBe(Math.round(pcm.length / 1.15));
    expect(bed.length).toBeGreaterThan(warm.length);
    expect(Math.max(...bed)).toBeLessThan(Math.max(...warm));
    expect(fast.length).toBeLessThan(warm.length);
    expect(render("immersive").length).toBeGreaterThan(fast.length);
    for (const values of [bed, fast]) {
        let crossings = 0;
        for (let i = 1; i < values.length; i++) if (values[i - 1] <= 0 && values[i] > 0) crossings++;
        expect(Math.abs((crossings * rate) / values.length - hz)).toBeLessThan(4);
        expect(values.every(Number.isFinite)).toBe(true);
    }
});
