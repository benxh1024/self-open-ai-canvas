import { useState } from "react";
import { Button, Checkbox } from "antd";
import { AppModal } from "@/components/ui/product/app-modal";
import { ScanEye, Sparkles } from "lucide-react";
import type { BookDraft, DraftPage, ReviewSeverity, RewriteTone } from "@/services/api/picture-books";

const levels: Record<ReviewSeverity, { label: string; priority: number }> = {
    critical: { label: "优先处理", priority: 0 },
    major: { label: "影响理解", priority: 1 },
    minor: { label: "细节建议", priority: 3 },
};

export function pageIssue(page: DraftPage) {
    if (page.safetyHold) return { label: "适龄风险", priority: -1 };
    if (page.checkImage) return { label: "核对插画", priority: 1 };
    const result = page.review;
    if (result?.issue && !result.kept) return result.severity ? levels[result.severity] : { label: "图文建议", priority: 2 };
    if (page.notice) return { label: "文字提示", priority: 2 };
}

export const tones: Record<RewriteTone, string> = {
    short: "再短一点",
    playful: "更有趣一点",
    bedtime: "适合睡前讲",
    interactive: "加一点互动",
};

export function pageLabel(i: number) {
    return i === 0 ? "封面" : "第 " + i + " 页";
}

export function RewriteTools({ page, disabled, suggest, decide }: { page: DraftPage; disabled: boolean; suggest: (tone: RewriteTone) => void; decide: (action: "accept" | "dismiss") => void }) {
    if (page.proposal)
        return (
            <section className="pb-suggestion" aria-label="改写建议">
                <strong>试试这样读</strong>
                <p>{page.proposal}</p>
                <div className="pb-options">
                    <Button disabled={disabled} onClick={() => decide("dismiss")}>
                        保留原文
                    </Button>
                    <Button disabled={disabled} type="primary" onClick={() => decide("accept")}>
                        采纳这句
                    </Button>
                </div>
            </section>
        );
    return (
        <div className="pb-options pb-ideas pb-rewrite" role="group" aria-label="AI 改写">
            <span>
                <Sparkles aria-hidden />
                改写
            </span>
            {(Object.keys(tones) as RewriteTone[]).map((tone) => (
                <button key={tone} disabled={disabled} onClick={() => suggest(tone)}>
                    {tones[tone]}
                </button>
            ))}
        </div>
    );
}

export function ProofPanel({ book, disabled, select, review, keepSelected }: { book: BookDraft; disabled: boolean; select: (i: number) => void; review: () => void; keepSelected?: (pages: number[]) => void }) {
    const [batch, setBatch] = useState<number[] | null>(null);
    const options = book.pages.flatMap((page, i) => (!page.safetyHold && page.review?.issue && !page.review.kept && page.review.severity !== "critical" ? [{ i, issue: page.review.issue }] : []));
    const checked = book.pages.filter((p) => p.review).length;
    const flagged = book.pages
        .flatMap((page, i) => {
            const issue = pageIssue(page);
            return issue ? [{ i, ...issue }] : [];
        })
        .sort((a, b) => a.priority - b.priority);
    return (
        <section className="pb-proof" aria-label="成书检查">
            <div className="pb-row">
                <div>
                    <strong>{flagged.length ? flagged.length + " 页值得再看看" : "成书检查"}</strong>
                    <p>
                        {book.stage === "proof" && "书稿等待你确认入库。"}长句和相邻页重复自动提示。{checked ? "图文已检查 " + checked + " / " + book.pages.length + " 张。" : "插画还未由 AI 检查。"}
                    </p>
                </div>
                {checked < book.pages.length && (
                    <Button disabled={disabled} icon={<ScanEye />} onClick={review}>
                        {checked ? "检查剩余图文" : "AI 图文检查"} · 查看报价
                    </Button>
                )}
            </div>
            {["先核对剧情与图文", "细节可选"].map((group, index) => {
                const entries = flagged.filter((f) => (index === 0 ? f.priority < 3 : f.priority === 3));
                return (
                    entries.length > 0 && (
                        <div key={group} className="pb-options pb-ideas" role="group" aria-label={group}>
                            <b>{group}</b>
                            {entries.map(({ i, label }) => (
                                <button key={i} disabled={disabled} onClick={() => select(i)}>
                                    {pageLabel(i)} · {label}
                                </button>
                            ))}
                        </div>
                    )
                );
            })}
            {keepSelected && options.length > 1 && (
                <div>
                    <Button disabled={disabled} onClick={() => setBatch([])}>
                        批量保留原图
                    </Button>
                    <AppModal
                        open={batch !== null}
                        title="选择已核对的插画"
                        okText={"保留选中的 " + (batch?.length ?? 0) + " 张"}
                        okButtonProps={{ disabled: disabled || !batch?.length }}
                        cancelText="取消"
                        onCancel={() => setBatch(null)}
                        onOk={() => {
                            if (batch?.length) {
                                keepSelected(batch);
                                setBatch(null);
                            }
                        }}
                    >
                        <div className="pb-series">
                            <p>只标记勾选的建议，不会重画或扣费。优先处理项需要逐页查看。</p>
                            {options.map(({ i, issue }) => (
                                <Checkbox key={i} checked={batch?.includes(i) ?? false} onChange={(e) => setBatch(e.target.checked ? [...(batch ?? []), i] : (batch?.filter((v) => v !== i) ?? []))}>
                                    {pageLabel(i)} · {issue}
                                </Checkbox>
                            ))}
                        </div>
                    </AppModal>
                </div>
            )}
            {checked > 0 && <small>AI 会漏看或看错，请在共读前亲自检查内容。</small>}
        </section>
    );
}

export function PageNotes({ page, roles, disabled, decide }: { page: DraftPage; roles: BookDraft["roles"]; disabled: boolean; decide: (action: "repair" | "keep" | "reopen" | "checked") => void }) {
    const review = page.review;
    return (
        <>
            {roles && page.cast && (
                <details className="pb-cast">
                    <summary>本页出场 · {page.cast.join("、") || "无人出镜"}</summary>
                    {roles.map((role) => (
                        <p key={role.name}>
                            <b>{role.name}</b> · {page.cast?.includes(role.name) ? role.look : "本页不出镜"}
                        </p>
                    ))}
                    {page.props?.map((item) => (
                        <p key={item.name}>
                            <b>{item.name}</b> · {item.visible ? "入画" : "不入画"} · {item.holder ? item.holder + "持有" : "无人持有"} · {item.state}
                        </p>
                    ))}
                </details>
            )}
            {page.safetyHold ? (
                <p className="pb-suggestion" role="alert">
                    {review ? "请先修改本页，再复查适龄性。" : "本页需要重新检查适龄性，请在成书检查中复查。"}通过前无法入库。
                </p>
            ) : (
                page.checkImage && (
                    <div className="pb-suggestion">
                        <p>图文有变化，请对照前后页，看看这幅画是否仍然合适。</p>
                        <Button disabled={disabled} onClick={() => decide("checked")}>
                            已核对插画
                        </Button>
                    </div>
                )
            )}
            {page.notice && <p className="pb-suggestion">{page.notice}</p>}
            {review?.issue &&
                (review.kept ? (
                    <div className="pb-options">
                        <small>已保留原图</small>
                        <Button disabled={disabled} type="link" onClick={() => decide("reopen")}>
                            重新查看建议
                        </Button>
                    </div>
                ) : (
                    <div className="pb-suggestion" data-severity={review.severity}>
                        <strong>
                            {pageIssue(page)?.label} · {review.issue}
                        </strong>
                        <p>{review.suggestion}</p>
                        {!page.safetyHold && <small>{review.severity === "minor" ? "如果不影响孩子理解，可以保留原图。" : "先看看前后页，确认孩子能看懂故事再决定。"}保留免费，修复会重画一张并复查一次，确认报价后才扣费。</small>}
                        <div className="pb-options">
                            {review.suggestion && (
                                <Button icon={<Sparkles />} disabled={disabled} onClick={() => decide("repair")}>
                                    修复并复查 · 查看报价
                                </Button>
                            )}
                            {!page.safetyHold && (
                                <Button disabled={disabled} onClick={() => decide("keep")}>
                                    保留原图
                                </Button>
                            )}
                        </div>
                    </div>
                ))}
            {review && !review.issue && <small>本页图文检查未发现问题</small>}
        </>
    );
}
