import { expect, test } from "bun:test";
import { balanceSpeech, defaultPause, joinSpeech, styleSpeech } from "../src/pages/picture-books/speech-audio";
import { presetStyle } from "../src/pages/picture-books/reading-styles";

const rate = 8000;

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
