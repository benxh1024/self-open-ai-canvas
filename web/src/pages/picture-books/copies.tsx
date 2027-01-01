import { useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Checkbox, Input } from "antd";
import { CopyPlus } from "lucide-react";
import { AppModal } from "@/components/ui/product/app-modal";
import { assertCurrentUserSession, captureUserSession } from "@/lib/user-scope";
import { copyBook, type BookCopy, type BookDraft } from "@/services/api/picture-books";
import { styles } from "./presentation";

const modes = [
    ["copy", "复制图文"],
    ["restyle", "换整本画风"],
    ["replan", "修改故事要求"],
] as const;

export function CopyBook({ book, user, disabled }: { book: BookDraft; user: string; disabled: boolean }) {
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState<BookCopy["mode"]>(book.pages.length ? "copy" : "replan");
    const choices = styles.filter(([style]) => style !== book.idea.style);
    const [style, setStyle] = useState<BookDraft["idea"]["style"]>(choices[0][0]);
    const [story, setStory] = useState(book.idea.story);
    const [original, setOriginal] = useState(book.idea.original);
    const [session] = useState(() => captureUserSession());
    const client = useQueryClient();
    const navigate = useNavigate();
    const create = useMutation({
        mutationFn: (options: BookCopy) => copyBook(book.id, book.revision, options),
        onSuccess: (draft) => {
            assertCurrentUserSession(session);
            client.setQueryData(["picture-books", user, "draft", draft.id], draft);
            void client.invalidateQueries({ queryKey: ["picture-books", user, "list"] });
            navigate("/picture-books/" + draft.id);
        },
    });
    return (
        <>
            <Button disabled={disabled} icon={<CopyPlus />} onClick={() => setOpen(true)}>
                {book.pages.length ? "另存为新书" : "修改故事要求"}
            </Button>
            <AppModal
                title="另存为新书"
                open={open}
                okText="免费保存草稿"
                cancelText="取消"
                confirmLoading={create.isPending}
                okButtonProps={{ disabled: disabled || (mode === "replan" && !story.trim()) }}
                onCancel={() => {
                    if (!create.isPending) setOpen(false);
                }}
                onOk={() => create.mutate(mode === "replan" ? { mode, story, original } : mode === "restyle" ? { mode, style } : { mode })}
            >
                <div className="pb-series">
                    <p>原书《{book.title}》和阅读进度都会保留。新草稿单独保存，生成前再确认费用。</p>
                    {!!book.pages.length && (
                        <div role="group" aria-label="另存方式" className="pb-options">
                            {modes.map(([value, name]) => (
                                <button key={value} aria-pressed={mode === value} disabled={create.isPending} onClick={() => setMode(value)}>
                                    {name}
                                </button>
                            ))}
                        </div>
                    )}
                    {mode === "copy" ? (
                        <p>沿用已保存的文字、分镜和当前插画，不带入上一张画和未采纳的改写建议。可在新书封面修改书名。</p>
                    ) : mode === "restyle" ? (
                        <>
                            <p>保留文字和分镜。先用新画风生成第 1 页样张，满意后再画封面和其余 {book.idea.count - 1} 页。</p>
                            <div role="group" aria-label="新画风" className="pb-options">
                                {choices.map(([value, name]) => (
                                    <button key={value} disabled={create.isPending} aria-pressed={style === value} onClick={() => setStyle(value)}>
                                        {name}
                                    </button>
                                ))}
                            </div>
                        </>
                    ) : (
                        <>
                            <p>沿用篇幅、画风和创建时选定的角色。按下面的要求重新编排故事，原书的逐页修改不会自动带入。</p>
                            {!!book.pages.length && (
                                <details className="pb-copy-text">
                                    <summary>查看当前正文</summary>
                                    {book.pages.slice(1).map((p, i) => (
                                        <p key={p.id}>
                                            第 {i + 1} 页 · {p.wordless ? "无字页" : p.text}
                                        </p>
                                    ))}
                                </details>
                            )}
                            <Input.TextArea aria-label="故事要求" value={story} maxLength={2400} autoSize={{ minRows: 4, maxRows: 8 }} disabled={create.isPending} onChange={(e) => setStory(e.target.value)} />
                            {!book.idea.series && (
                                <Checkbox checked={original} disabled={create.isPending} onChange={(e) => setOriginal(e.target.checked)}>
                                    保留上面的原文，只做分页和配图
                                </Checkbox>
                            )}
                        </>
                    )}
                    {create.error && <p role="alert">{create.error.message}</p>}
                </div>
            </AppModal>
        </>
    );
}
