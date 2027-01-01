import type { BookStage, BookWork } from "@/services/api/picture-books";

export const styles = [
    ["watercolor", "温暖水彩", "watercolor"],
    ["crayon", "儿童蜡笔", ""],
    ["clay", "立体黏土", "clay-stop-motion"],
] as const;
export const stageNames: Record<BookStage, string> = {
    draft: "草稿",
    writing: "正在写故事",
    drawing: "正在画插画",
    binding: "正在成书",
    sample: "样张待确认",
    ready: "已成书",
    failed: "待处理",
    rewriting: "正在改写",
    narrating: "正在制作配音",
    checking: "正在检查图文",
    proof: "待家长确认",
};

export function remainingTime(work?: BookWork) {
    if (!work?.remainingSeconds) return "";
    return work.remainingSeconds < 60 ? "预计还需不到 1 分钟" : "预计还需约 " + Math.ceil(work.remainingSeconds / 60) + " 分钟";
}

export function credits(value: number) {
    return (value / 1000000).toLocaleString("zh-CN", { maximumFractionDigits: 6 }) + " 积分";
}
