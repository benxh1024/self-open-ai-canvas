import type { DialogueLine, ReadingStyle } from "@/services/api/picture-books";
import { naturalStyle, readingStyles, speakerRate } from "./reading-styles";

// WSOLA：沿目标时间轴寻找相似的波形再交叠，变速时不改变声音的基频。
export function stretchSpeech<T extends ArrayBufferLike>(input: Float32Array<T>, rate: number, percent: number) {
    const hop = Math.round(rate * 0.02);
    if (percent === 100 || input.length < 4 * hop) return input;
    const output = new Float32Array(Math.round((input.length * 100) / percent));
    output.set(input.subarray(0, 2 * hop));
    const radius = Math.floor(hop / 2);
    const stride = Math.max(1, Math.round(rate / 8000));
    for (let dest = hop; dest + hop < output.length; dest += hop) {
        const count = Math.min(2 * hop, output.length - dest);
        const latest = input.length - count;
        const expected = Math.min(latest, Math.round((dest * percent) / 100));
        let best = expected;
        let score = -Infinity;
        if (dest + count === output.length) {
            best = latest;
        } else {
            // 先稀疏搜索，再按采样点对齐，避免高采样率下的二次方开销。
            for (const step of [stride, 1]) {
                const center = best;
                const range = step === 1 && stride > 1 ? stride : radius;
                for (let at = Math.max(0, center - range); at <= Math.min(latest, center + range); at += step) {
                    let dot = 0,
                        power = 0;
                    for (let j = 0; j < hop; j += stride) {
                        const x = output[dest + j],
                            y = input[at + j];
                        dot += x * y;
                        power += x * x + y * y;
                    }
                    const similarity = (2 * dot) / (power + 1e-12) - (0.06 * Math.abs(expected - at)) / radius;
                    if (similarity > score) {
                        score = similarity;
                        best = at;
                    }
                }
                if (stride === 1) break;
            }
        }
        for (let j = 0; j < hop; j++) {
            const mix = j / hop;
            output[dest + j] = output[dest + j] * (1 - mix) + input[best + j] * mix;
        }
        output.set(input.subarray(best + hop, best + count), dest + hop);
    }
    return output;
}

// 合成录音末尾可能有爆音，或在长静音后留下比正文轻的瞬时咔嗒声。
// 仅检查最后 100ms，较轻的脉冲要求更长的静音和更窄的峰，避免截短正常尾音。
function trailingImpulse(powers: number[], loudest: number) {
    const start = powers.length - 10;
    if (start <= 16) return;
    const floor = loudest * 0.001;
    const first = powers.findIndex((power, i) => i >= start && power >= floor);
    if (first < 0) return;
    let previous = first - 1;
    while (previous >= 0 && powers[previous] < floor) previous--;
    const gap = first - previous - 1;
    if (previous < 0 || gap < 16) return;
    let voice = 0;
    for (let i = 0; i <= previous; i++) voice = Math.max(voice, powers[i]);
    const tail = powers.slice(first);
    const peak = Math.max(...tail);
    if (peak > voice * 8) return first;
    const last = tail.findLastIndex((v) => v >= floor);
    const peakFrames = tail.filter((v) => v >= peak * 0.25).length;
    // 峰值落在帧边界时会分到两帧。只处理长静音后强于正文的极短爆音。
    if (gap >= 30 && peak > voice && last < 5 && peakFrames <= 2) return first;
    if (gap >= 24 && peak >= voice * 0.05 && last < 3 && peakFrames === 1) return first;
}

// 部分整页录音在约 20ms 处有短促的前导声，随后才是长静音和正文。
// 必须有明显分隔，保留自然轻声起句、语气词以及人工指定的播放起点。
export function protectOpening(text: string) {
    return text.length < 4 || /^[“「『"\s]*(?:[啊哦哎嗯呀唉嘿咦哇噢诶哈]|.[，。！？、…,.!?])/u.test(text);
}
function isolatedIntro(powers: number[], loudest: number, text: string) {
    if (powers.length < 20 || protectOpening(text)) return 0;
    const threshold = loudest * 0.001;
    const first = powers.findIndex((v) => v >= threshold);
    if (first < 1 || first > 4) return 0;
    let peak = 0,
        end = first;
    for (let i = first; i < 14; i++) {
        peak = Math.max(peak, powers[i]);
        if (powers[i] >= threshold) end = i;
    }
    if (end >= 13 || peak > loudest * 0.1) return 0;
    const next = powers.findIndex((v, i) => i > end && v >= threshold);
    const gap = peak < loudest * 0.004 ? 16 : 50;
    return next - end > gap ? next : 0;
}

// 用约半秒的有声区间估计局部响度。只校正部分差异，最大约 ±4 dB，
// 再平滑增益，避免每个字的强弱和停顿引起音量抽动。
function speechGains(powers: number[], first: number, activeFloor: number, mean: number, peak: number) {
    const base = Math.min(0.085 / Math.sqrt(mean), 0.86 / peak);
    const gains = new Float32Array(powers.length).fill(base);
    let energy = 0,
        count = 0;
    for (let i = first - 25; i < powers.length; i++) {
        const incoming = powers[i + 25] ?? 0,
            outgoing = powers[i - 26];
        if (incoming >= activeFloor) {
            energy += incoming;
            count++;
        }
        if (i - 26 >= first && outgoing >= activeFloor) {
            energy -= outgoing;
            count--;
        }
        if (i < first || count < 6) continue;
        const correction = Math.pow((mean * count) / energy, 0.34);
        gains[i] = base * Math.max(0.63, Math.min(1.58, correction));
    }
    // 双向低通，不延迟起音。
    for (let i = first + 1; i < gains.length; i++) gains[i] = 0.88 * gains[i - 1] + 0.12 * gains[i];
    for (let i = gains.length - 2; i >= first; i--) gains[i] = 0.88 * gains[i + 1] + 0.12 * gains[i];
    gains.fill(gains[first], 0, first);
    return gains;
}

export class SilentRecordingError extends Error {}

// 按相对能量区分安静的声音与静音。只缩短连续空白，不加速有声部分。
export function balanceSpeech(samples: Float32Array, rate: number, text = "") {
    const frame = Math.round(rate / 100);
    const powers: number[] = [];
    let peak = 0,
        loudest = 0;
    for (let i = 0; i < samples.length; i += frame) {
        let power = 0;
        const end = Math.min(i + frame, samples.length);
        for (let j = i; j < end; j++) {
            peak = Math.max(peak, Math.abs(samples[j]));
            power += samples[j] * samples[j];
        }
        power /= end - i;
        powers.push(power);
        loudest = Math.max(loudest, power);
    }
    if (!loudest) throw new SilentRecordingError("录音没有声音");
    const pulse = trailingImpulse(powers, loudest);
    if (pulse !== undefined) {
        samples = samples.subarray(0, (pulse - 1) * frame);
        powers.length = pulse - 1;
        peak = loudest = 0;
        for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
        for (const power of powers) loudest = Math.max(loudest, power);
    }
    let first = -1,
        last = -1,
        energy = 0,
        active = 0;
    const spans: [number, number][] = [];
    let longestGapMs = 0;
    for (let i = isolatedIntro(powers, loudest, text); i < powers.length; i++) {
        if (powers[i] < loudest * 0.001) continue;
        if (first < 0) first = i;
        if (last >= 0 && i - last > 80) {
            longestGapMs = Math.max(longestGapMs, (i - last - 1) * 10);
            spans.push([first, last + 1 + 22]);
            first = i - 22;
        }
        last = i;
        if (powers[i] >= loudest * 0.01) {
            energy += powers[i];
            active++;
        }
    }
    spans.push([first, last + 1]);
    // 留出起音、尾音和短淡入淡出。片段间的留白由拼接时统一安排。
    const lead = Math.min(spans[0][0] * frame, Math.round(rate * 0.045));
    const tail = Math.max(0, Math.min(samples.length - (last + 1) * frame, Math.round(rate * 0.05)));
    const gains = speechGains(powers, spans[0][0], loudest * 0.01, energy / active, peak);
    let write = 0;
    for (let i = 0; i < spans.length; i++) {
        const [a, b] = spans[i];
        const from = a * frame - (i === 0 ? lead : 0);
        const until = Math.min(samples.length, b * frame + (i === spans.length - 1 ? tail : 0));
        const fade = Math.min(rate * 0.008, (until - from) / 2);
        for (let j = from; j < until; j++) {
            const k = Math.floor(j / frame);
            const gain = gains[k] + (((gains[k + 1] ?? gains[k]) - gains[k]) * (j % frame)) / frame;
            const value = samples[j] * gain * Math.min(1, (j - from) / fade, (until - j - 1) / fade);
            samples[write++] = Math.abs(value) <= 0.74 ? value : Math.sign(value) * (0.74 + 0.12 * Math.tanh((Math.abs(value) - 0.74) / 0.12));
        }
    }
    return { samples: samples.subarray(0, write), lead, tail, powers, loudest, meanPower: energy / active, longestGapMs, initialSilenceMs: spans[0][0] * 10, finalSilenceMs: (powers.length - last - 1) * 10 };
}

export function styleSpeech(samples: Float32Array, rate: number, style: ReadingStyle, speaker = 0, synthesisRate = 100, startMs = 0, text = "") {
    const part = balanceSpeech(samples.subarray(Math.round((startMs * rate) / 1000)), rate, startMs ? "" : text);
    // 新录音已按合成语速生成，重用或换风格时只补足比例差。
    const speed = (speakerRate(style, speaker) * 100) / synthesisRate;
    const voice = part.samples.subarray(part.lead, part.samples.length - part.tail);
    const adjusted = stretchSpeech(voice, rate, speed);
    const gain = readingStyles[style.preset].volume;
    if (adjusted === voice && gain === 1) return part;
    const result = new Float32Array(part.lead + adjusted.length + part.tail);
    result.set(part.samples.subarray(0, part.lead));
    result.set(adjusted, part.lead);
    result.set(part.samples.subarray(part.samples.length - part.tail), part.lead + adjusted.length);
    if (gain !== 1) for (let i = 0; i < result.length; i++) result[i] *= gain;
    return { ...part, samples: result };
}

function naturalPause(lines: DialogueLine[] | undefined, index: number, text: string) {
    const current = lines?.[index];
    const previous = lines?.[index - 1];
    if (!current || !previous) return 350;
    if (current.speaker === previous.speaker) return 240;
    if (/[？?][”」』"]?\s*$/u.test(Array.from(text).slice(0, previous.end).join(""))) return 500;
    return current.speaker === 0 || previous.speaker === 0 ? 400 : 320;
}

function styledPause(ms: number, style: ReadingStyle) {
    const gap = style.pause ? { short: 0.75, natural: 1, long: 1.35 }[style.pause] : readingStyles[style.preset].gap;
    return Math.round((ms * gap) / 10) * 10;
}
export function defaultPause(lines: DialogueLine[] | undefined, index: number, text: string, style = naturalStyle) {
    return styledPause(naturalPause(lines, index, text), style);
}
export function pagePause(page: number, text: string, style: ReadingStyle) {
    const end = text.trimEnd().replace(/[”」』"’）]+$/u, "");
    const ms = page === 0 ? 850 : /[，,、：:；;]$/u.test(end) ? 340 : /[？?…]$/u.test(end) ? 780 : 620;
    return styledPause(ms, style);
}

export function joinSpeech(parts: ReturnType<typeof balanceSpeech>[], rate: number, lines: DialogueLine[] | undefined, text: string, style = naturalStyle) {
    const offsets: number[] = [];
    let length = 0;
    parts.forEach((part, i) => {
        if (i) length += Math.max(0, Math.round((rate * (lines?.[i]?.pauseMs ?? defaultPause(lines, i, text, style))) / 1000) - parts[i - 1].tail - part.lead);
        offsets.push(length);
        length += part.samples.length;
    });
    const output = new Float32Array(length);
    parts.forEach((part, i) => output.set(part.samples, offsets[i]));
    return output;
}
