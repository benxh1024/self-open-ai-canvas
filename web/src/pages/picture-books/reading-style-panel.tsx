import { Button } from "antd";
import { BookOpen, MoonStar, Sun, Theater } from "lucide-react";
import type { ReadingStyle } from "@/services/api/picture-books";
import { readingStyles, presetKeys, presetStyle, sameReadingStyle, speakerRate } from "./reading-styles";

const icons = { warm: BookOpen, bedtime: MoonStar, lively: Sun, immersive: Theater };

export function ReadingStylePanel({
    value,
    saved,
    speakers,
    previews,
    disabled,
    professional,
    pendingDialogue,
    change,
    save,
}: {
    value: ReadingStyle;
    speakers: string[];
    previews: ((() => void) | undefined)[];
    saved: ReadingStyle;
    disabled: boolean;
    professional: boolean;
    pendingDialogue: boolean;
    change: (next: ReadingStyle) => void;
    save: (style: ReadingStyle) => void;
}) {
    const changed = !sameReadingStyle(value, saved);
    const preset = presetStyle(value.preset);
    function adjust(i: number, rate: number) {
        if (i === 0) return change({ ...value, narratorRate: rate });
        const rates = speakers.slice(1).map((_, j) => (j + 1 === i ? rate : speakerRate(value, j + 1)));
        change({ ...value, roleRates: rates.every((r) => r === value.characterRate) ? undefined : rates });
    }
    return (
        <section className="pb-style-panel" aria-label="朗读风格">
            <div className="pb-row">
                <strong>朗读风格</strong>
                <small>{changed ? "试听中 · 尚未保存" : "全书使用 · " + readingStyles[saved.preset].name}</small>
            </div>
            <div className="pb-style-picker" role="group" aria-label="选择朗读风格">
                {presetKeys.map((key) => {
                    const Icon = icons[key];
                    return (
                        <button
                            key={key}
                            disabled={disabled}
                            aria-pressed={value.preset === key}
                            onClick={() => {
                                if (key !== value.preset) change(presetStyle(key));
                            }}
                        >
                            <Icon aria-hidden="true" />
                            {readingStyles[key].name}
                        </button>
                    );
                })}
            </div>
            <small aria-live="polite">{readingStyles[value.preset].hint}。已有录音免费调速，新配音按保存的语速合成。</small>
            {professional && (
                <details>
                    <summary>
                        微调语速 · 旁白 {value.narratorRate}% {speakers.length > 1 && (value.roleRates ? " · 角色已单独设置" : " · 角色 " + value.characterRate + "%")}
                    </summary>
                    <div className="pb-style-rates">
                        {speakers.map((name, i) => {
                            const speed = speakerRate(value, i);
                            return (
                                <div className="pb-speed-row" key={i}>
                                    <label>
                                        <span>{name}</span>
                                        <input type="range" aria-label={name + "语速"} min="80" max="150" step="1" disabled={disabled} value={speed} aria-valuetext={speed + "%"} onChange={(e) => adjust(i, e.currentTarget.valueAsNumber)} />
                                        <output>{speed}%</output>
                                    </label>
                                    {previews[i] && (
                                        <Button size="small" aria-label={"试听" + name} disabled={disabled} onClick={previews[i]}>
                                            试听
                                        </Button>
                                    )}
                                </div>
                            );
                        })}
                        {speakers.length > 1 && (
                            <div className="pb-options" role="group" aria-label="自动段间停顿">
                                <span>段间停顿</span>
                                {(["short", "natural", "long"] as const).map((pause, i) => (
                                    <Button key={pause} disabled={disabled} size="small" aria-pressed={value.pause === pause} onClick={() => change({ ...value, pause })}>
                                        {["紧凑", "自然", "舒缓"][i]}
                                    </Button>
                                ))}
                                <Button size="small" disabled={disabled} aria-pressed={!value.pause} onClick={() => change({ ...value, pause: undefined })}>
                                    跟随风格
                                </Button>
                            </div>
                        )}
                        <small>试听使用已有录音。手动段前停顿优先。切换预设会重置微调。</small>
                        <Button size="small" disabled={disabled || sameReadingStyle(value, preset)} onClick={() => change(preset)}>
                            恢复风格默认值
                        </Button>
                    </div>
                </details>
            )}
            {changed && (
                <div className="pb-options">
                    <Button type="primary" disabled={disabled || pendingDialogue} onClick={() => save(value)}>
                        保存朗读风格
                    </Button>
                    <Button disabled={disabled} onClick={() => change(saved)}>
                        撤销风格调整
                    </Button>
                    <small>{pendingDialogue ? "请先保存或撤销配音分工，再保存风格。" : "免费保存到书稿，更新书架后读者可用。"}</small>
                </div>
            )}
        </section>
    );
}
