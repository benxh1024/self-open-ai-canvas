import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { Button, Input } from "antd";
import { BookPlus } from "lucide-react";
import { AppModal } from "@/components/ui/product/app-modal";
import { startBook, type BookDraft } from "@/services/api/picture-books";
import { assertCurrentUserSession, captureUserSession } from "@/lib/user-scope";
import { styles } from "./presentation";

export function SeriesBook({ book, user }: { book: BookDraft; user: string }) {
    const roles = book.roles?.filter((r) => book.pages.slice(1).some((p) => p.cast?.includes(r.name))) ?? [];
    const [selected, setSelected] = useState("");
    const [story, setStory] = useState("");
    const [count, setCount] = useState(book.idea.count);
    const [open, setOpen] = useState(false);
    const [session] = useState(() => captureUserSession());
    const role = roles.find((r) => r.name === selected) ?? roles[0];
    const navigate = useNavigate();
    const client = useQueryClient();
    const create = useMutation({
        mutationFn: () => startBook({ story, nickname: role.name, count, style: book.idea.style, original: false, series: { bookId: book.id, version: book.version, role: role.name } }),
        onSuccess: (created) => {
            assertCurrentUserSession(session);
            client.setQueryData(["picture-books", user, "draft", created.id], created);
            void client.invalidateQueries({ queryKey: ["picture-books", user, "list"] });
            navigate("/picture-books/" + created.id);
        },
    });
    if (!role) return null;
    return (
        <>
            <Button icon={<BookPlus />} onClick={() => setOpen(true)}>
                用这个主角再做一本
            </Button>
            <AppModal
                open={open}
                title="主角的新故事"
                okText="保存新书草稿"
                cancelText="取消"
                confirmLoading={create.isPending}
                okButtonProps={{ disabled: !story.trim() }}
                onOk={() => create.mutate()}
                onCancel={() => {
                    if (!create.isPending) setOpen(false);
                }}
            >
                <div className="pb-series">
                    <p>
                        沿用《{book.title}》第 {book.version} 版的角色和{styles.find(([style]) => style === book.idea.style)?.[1]}画风。制作样张时会把原书的角色参考图送给图片模型。
                    </p>
                    <div role="group" aria-label="选择主角" className="pb-options">
                        {roles.map((r) => (
                            <button key={r.name} disabled={create.isPending} aria-pressed={r.name === role.name} onClick={() => setSelected(r.name)}>
                                {r.name}
                            </button>
                        ))}
                    </div>
                    <p>{role.look}</p>
                    <Input.TextArea aria-label="新故事" value={story} disabled={create.isPending} onChange={(e) => setStory(e.target.value)} maxLength={2400} autoSize={{ minRows: 3, maxRows: 8 }} placeholder={role.name + "这次想去哪里？"} />
                    <div className="pb-options" role="group" aria-label="新书篇幅">
                        {([8, 12] as const).map((n) => (
                            <button key={n} disabled={create.isPending} aria-pressed={n === count} onClick={() => setCount(n)}>
                                {n} 页
                            </button>
                        ))}
                    </div>
                    <small>新书独立保存。建草稿免费，生成前另行确认费用。</small>
                    {create.error && <p role="alert">{create.error.message}</p>}
                </div>
            </AppModal>
        </>
    );
}
