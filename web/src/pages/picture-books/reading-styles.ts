import type { ReadingStyle } from "@/services/api/picture-books";

export const readingStyles = {
    warm: { name: "温馨讲述", hint: "自然的语速和停顿，适合日常共读", narratorRate: 115, characterRate: 115, gap: 1, volume: 1 },
    bedtime: { name: "睡前故事", hint: "声音轻一些，句间多留一点时间", narratorRate: 100, characterRate: 100, gap: 1.35, volume: 0.78 },
    lively: { name: "活泼有趣", hint: "对白更明快，角色接话更紧凑", narratorRate: 130, characterRate: 130, gap: 0.75, volume: 1 },
    immersive: { name: "沉浸式故事", hint: "旁白从容，角色接话更有节奏", narratorRate: 120, characterRate: 120, gap: 1.18, volume: 1 },
} satisfies Record<ReadingStyle["preset"], { name: string; hint: string; narratorRate: number; characterRate: number; gap: number; volume: number }>;

export const presetKeys = Object.keys(readingStyles) as ReadingStyle["preset"][];
export function presetStyle(preset: ReadingStyle["preset"]): ReadingStyle {
    const { narratorRate, characterRate } = readingStyles[preset];
    return { preset, narratorRate, characterRate };
}
// 旧书未指定风格时沿用原速。
export const naturalStyle: ReadingStyle = { preset: "warm", narratorRate: 100, characterRate: 100 };

export function speakerRate(style: ReadingStyle, speaker: number) {
    return speaker === 0 ? style.narratorRate : (style.roleRates?.[speaker - 1] ?? style.characterRate);
}

export function sameReadingStyle(a: ReadingStyle, b: ReadingStyle) {
    return a.preset === b.preset && a.characterRate === b.characterRate && a.narratorRate === b.narratorRate && a.pause === b.pause && (a.roleRates ?? []).join() === (b.roleRates ?? []).join();
}
