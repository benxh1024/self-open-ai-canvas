import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Checkbox, Input } from "antd";
import { Check, Sparkles, Plus, UsersRound } from "lucide-react";
import { AppModal } from "@/components/ui/product/app-modal";
import { localForageStorageForScope } from "@/lib/localforage-storage";
import { assertCurrentUserSession, captureUserSession } from "@/lib/user-scope";
import { useUserStore } from "@/stores/use-user-store";
import { getBook, startBook, type PictureBookIdea, type RoleCard } from "@/services/api/picture-books";
import { portraitForBook } from "./shared-characters";
import { Portrait, RoleForm, SharedRoleFlow, useRoles } from "./roles";
import { Inspiration } from "./inspiration";
import { styles } from "./presentation";

const initial: PictureBookIdea = { story: "", count: 8, nickname: "", style: "watercolor", original: false };
const ideaKey = "picture-book-idea";

export function NewBook({ user }: { user: string }) {
    const [params, setParams] = useSearchParams();
    const from = params.get("from");
    const [session] = useState(() => captureUserSession());
    const [localForageStorage] = useState(() => localForageStorageForScope(session.scope));
    const roles = useRoles(user);
    const [library, showLibrary] = useState(false);
    const [selection, setSelection] = useState<RoleCard[] | null>(null);
    const [creating, showCreate] = useState(false);
    const requested = params.get("role");
    const canGenerate = useUserStore((s) => s.features.creditsEnabled && s.features.imageWorkbenchEnabled);
    const [idea, setIdea] = useState(initial);
    const [cache, setCache] = useState<"loading" | "saved" | "saving" | "failed">("loading");
    const navigate = useNavigate();
    const client = useQueryClient();
    const source = useQuery({ queryKey: ["picture-books", user, "draft", from], queryFn: ({ signal }) => getBook(from!, signal), enabled: !!from, retry: false });
    const create = useMutation({
        mutationFn: startBook,
        onSuccess: async (book) => {
            assertCurrentUserSession(session);
            client.setQueryData(["picture-books", user, "draft", book.id], book);
            void client.invalidateQueries({ queryKey: ["picture-books", user, "list"] });
            try {
                await localForageStorage.removeItem?.(ideaKey);
            } catch {
                setCache("failed");
            }
            assertCurrentUserSession(session);
            navigate("/picture-books/" + book.id + (canGenerate ? "?sample=1" : ""));
        },
    });
    useEffect(() => {
        let live = true;
        Promise.resolve(localForageStorage.getItem(ideaKey))
            .then((raw) => {
                if (!live) return;
                if (raw) setIdea(JSON.parse(raw));
                setCache("saved");
            })
            .catch(() => {
                if (live) setCache("failed");
            });
        return () => {
            live = false;
        };
    }, []);
    useEffect(() => {
        if (cache !== "saving") return;
        let live = true;
        Promise.resolve(localForageStorage.setItem(ideaKey, JSON.stringify(idea))).then(
            () => {
                if (live) setCache("saved");
            },
            () => {
                if (live) setCache("failed");
            },
        );
        return () => {
            live = false;
        };
    }, [idea, cache]);
    function change(patch: Partial<PictureBookIdea>) {
        setIdea((prev) => ({ ...prev, ...patch }));
        setCache("saving");
    }
    const cast = idea.characters ?? [];
    const activeRoles = roles.data?.filter((r) => !r.disabled) ?? [];
    const selectedRoles = cast.map((item) => activeRoles.find((r) => (r.id === item.id || r.profileId === item.id) && r.version === item.version));
    const stale = selectedRoles.some((r) => !r);
    function choose(list: RoleCard[]) {
        change({ characters: list.map((r) => ({ id: r.id, version: r.version })), onlySelected: list.length ? idea.onlySelected : false, nickname: list[0]?.profile.name ?? "", style: !cast.length && list.length ? list[0].profile.style : idea.style });
    }
    const available = selectedRoles.filter((r): r is RoleCard => !!r);
    useEffect(() => {
        if (!requested || cache === "loading" || !roles.data) return;
        const lead = activeRoles.find((r) => r.id === requested || r.profileId === requested);
        if (!lead) return;
        choose([lead, ...available.filter((r) => r.id !== lead.id && r.profile.name !== lead.profile.name)].slice(0, 12));
        setParams({}, { replace: true });
    }, [requested, roles.data, cache]);
    // 本机暂存的旧选角使用设定 ID，只在同一版本内换成主体 ID。
    useEffect(() => {
        if (cache !== "saved" || stale || requested || !cast.some((item, i) => item.id !== available[i].id)) return;
        change({ characters: available.map((r) => ({ id: r.id, version: r.version })) });
    }, [cache, stale, idea, roles.data, requested]);
    const pendingRoles = selection ?? available;
    function selectSavedRole(saved: RoleCard) {
        showLibrary(false);
        showCreate(false);
        const rest = pendingRoles.filter((r) => r.id !== saved.id);
        if (rest.length < 12 && !rest.some((r) => r.profile.name === saved.profile.name)) {
            choose(rest.length === pendingRoles.length ? [...rest, saved] : pendingRoles.map((r) => (r.id === saved.id ? saved : r)));
            setSelection(null);
        } else setSelection(pendingRoles);
    }
    const selected = styles.find(([id]) => id === idea.style)!;
    return (
        <section className="pb-composer" id="new-book">
            <AppModal
                title="用原来的想法再做一本"
                open={!!from}
                okText="填入创作区"
                okButtonProps={{ disabled: !source.data || source.isFetching || cache === "loading" || source.isError }}
                cancelText="取消"
                onCancel={() => setParams({}, { replace: true })}
                onOk={() => {
                    if (source.data) change({ ...source.data.idea, series: undefined, characters: undefined, onlySelected: false });
                    setParams({}, { replace: true });
                }}
            >
                {source.isError ? (
                    <p role="alert">{source.error.message}</p>
                ) : !source.data ? (
                    <p>正在读取原来的想法…</p>
                ) : (
                    <>
                        <p>沿用《{source.data.title}》的原始想法、昵称、页数和画风。图片和后续修改留在原书里。</p>
                        <blockquote className="pb-origin">{source.data.idea.story}</blockquote>
                        <p>{idea.story && "这会替换当前输入框里的内容。"}确认后可以继续编辑，不消耗积分。</p>
                    </>
                )}
            </AppModal>
            {library && roles.data && <SharedRoleFlow user={user} roles={roles.data} close={() => showLibrary(false)} onUse={selectSavedRole} />}
            <AppModal
                open={selection !== null && !library && !creating}
                title="从角色库选择"
                okText="完成选择"
                cancelText="取消"
                onOk={() => {
                    if (cast.length || pendingRoles.length) choose(pendingRoles);
                    setSelection(null);
                }}
                onCancel={() => setSelection(null)}
            >
                <div className="pb-role-picker">
                    <Button disabled={!roles.data} onClick={() => showLibrary(true)}>
                        从素材库选择通用角色
                    </Button>
                    <p>已选 {pendingRoles.length}/12 位。第一位是主角，再点一次可取消选择。</p>
                    {roles.isPending ? (
                        <p>正在读取角色…</p>
                    ) : roles.error ? (
                        <p role="alert">{roles.error.message}</p>
                    ) : activeRoles.length === 0 ? (
                        <p>还没有角色。先创建一位，或到绘本编辑页从成书保存。</p>
                    ) : (
                        <div className="pb-options">
                            {activeRoles.map((r) => {
                                const picked = pendingRoles.some((p) => p.id === r.id);
                                return (
                                    <button
                                        key={r.id}
                                        aria-pressed={picked}
                                        disabled={!picked && (pendingRoles.length >= 12 || pendingRoles.some((p) => p.profile.name === r.profile.name))}
                                        onClick={() => setSelection(picked ? pendingRoles.filter((p) => p.id !== r.id) : [...pendingRoles, r])}
                                    >
                                        <Portrait profile={portraitForBook(r.profile, idea.style)} />
                                        {r.profile.name} · 第 {r.version} 版{r.profile.voiceName && " · " + r.profile.voiceName} {picked && <Check size={14} />}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                    <Button onClick={() => showCreate(true)}>创建新角色</Button>
                </div>
            </AppModal>
            {creating && <RoleForm user={user} onClose={() => showCreate(false)} onSaved={selectSavedRole} />}
            <div className="pb-art" data-style={idea.style} aria-hidden="true">
                <svg className="pb-trail" viewBox="0 0 360 440" fill="none">
                    <path d="M8 296C-10 166 82 74 195 48S377 108 324 185 101 419 27 381 84 308 139 378 337 393 337 288" stroke="currentColor" strokeDasharray="3 7" strokeWidth="1.5" />
                    {[
                        [28, 155, 1],
                        [308, 42, 0.8],
                        [309, 321, 1.15],
                        [66, 385, 0.65],
                        [333, 124, 0.5],
                        [100, 32, 0.55],
                    ].map(([x, y, s]) => (
                        <path key={x} transform={`translate(${x} ${y}) scale(${s})`} d="M0-15Q1-2 11 0Q1 2 0 15Q-1 2-11 0Q-1-2 0-15" fill="currentColor" />
                    ))}
                </svg>
                <div className="pb-mockbook">
                    {selected[2] ? <img src={"/short-drama-styles/" + selected[2] + ".jpg"} alt="" /> : <CrayonMoon />}
                    <span>{idea.nickname.trim() ? idea.nickname.trim() + "的故事" : "今晚的故事"}</span>
                </div>
                <span>画风示意 · {selected[1]}</span>
            </div>
            <fieldset disabled={cache === "loading" || create.isPending}>
                <div className="pb-opening">
                    <small>亲子共读 · 3–6 岁　写故事 → 看样张、选配音 → 一起读</small>
                    <h1>今天想给孩子讲什么故事？</h1>
                </div>
                <div className="pb-manuscript">
                    <Input.TextArea
                        value={idea.story}
                        disabled={cache === "loading" || create.isPending}
                        aria-label="故事内容"
                        placeholder="写一件孩子最近的小事，或粘贴写好的故事…"
                        autoSize={{ minRows: 3, maxRows: 10 }}
                        maxLength={2400}
                        onChange={(e) => change({ story: e.target.value })}
                    />
                    <div className="pb-row">
                        <Inspiration filled={!!idea.story.trim()} choose={(story) => change({ story, original: false })} />
                        <small>{idea.story.length} / 2400</small>
                    </div>
                </div>
                <Checkbox disabled={cache === "loading" || create.isPending} checked={idea.original} onChange={(e) => change({ original: e.target.checked })}>
                    保留原文，只分页配图
                </Checkbox>
                <section className="pb-roster" aria-label="故事角色">
                    <div className="pb-row">
                        <strong>故事角色</strong>
                        {cast.length ? (
                            <Button type="link" aria-label="清空选择" onClick={() => choose([])}>
                                清空选择
                            </Button>
                        ) : (
                            <small>不选择时由 AI 设计</small>
                        )}
                    </div>
                    {stale && !roles.isPending && <p role="alert">选中的角色已更新或不可用，请重新选择。</p>}
                    {requested && roles.isSuccess && !activeRoles.some((r) => r.id === requested || r.profileId === requested) && (
                        <p role="alert">
                            找不到这个角色，请重新选择。<Button onClick={() => setParams({}, { replace: true })}>取消指定</Button>
                        </p>
                    )}
                    {roles.error && <p role="alert">{roles.error.message}</p>}
                    {available.length > 0 && (
                        <div className="pb-options">
                            {available.map((r, i) => (
                                <div className="pb-cast-member" key={r.id}>
                                    <button aria-label={r.profile.name + (i === 0 ? " · 主角" : " · 配角")} aria-pressed={i === 0} onClick={() => choose([r, ...available.filter((p) => p.id !== r.id)])}>
                                        <Portrait profile={portraitForBook(r.profile, idea.style)} />
                                        {r.profile.name}
                                        {i === 0 ? " · 主角" : " · 配角"}
                                    </button>
                                    <button aria-label={"移除" + r.profile.name} onClick={() => choose(available.filter((p) => p.id !== r.id))}>
                                        移除
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                    <div className="pb-options">
                        <Button aria-label="从角色库选择" icon={<UsersRound size={16} />} onClick={() => setSelection(available)}>
                            从角色库选择
                        </Button>
                        <Button icon={<Plus size={16} />} onClick={() => showCreate(true)}>
                            创建角色
                        </Button>
                    </div>
                    {cast.length > 0 && (
                        <>
                            {available.length > 1 && <small>点击配角可设为主角。移除主角后，下一位自动成为主角。</small>}
                            <Checkbox checked={!idea.onlySelected} onChange={(e) => change({ onlySelected: !e.target.checked })}>
                                允许 AI 补充其他角色
                            </Checkbox>
                            <small>每位角色都将在正文出场，主角从第一页登场。请让故事与选角一致。制作时会按模型支持的数量使用角色参考图。</small>
                        </>
                    )}
                </section>
                <details className="pb-settings">
                    <summary>
                        篇幅与主角昵称　
                        <small>
                            {idea.count} 页 + 封面{idea.nickname.trim() && " · " + idea.nickname.trim()}
                        </small>
                    </summary>
                    <div className="pb-choices">
                        <label>
                            {cast.length ? "主角昵称（来自角色库）" : "主角昵称（选填）"}
                            <Input maxLength={20} value={idea.nickname} disabled={!!cast.length || cache === "loading" || create.isPending} placeholder="例如，豆豆" onChange={(e) => change({ nickname: e.target.value })} />
                        </label>
                        <div>
                            故事长度
                            <div className="pb-options">
                                {([8, 12] as const).map((count) => (
                                    <button key={count} aria-pressed={idea.count === count} onClick={() => change({ count })}>
                                        {count} 页
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                </details>
                <div className="pb-options pb-styles" role="group" aria-label="选择画风">
                    {styles.map(([key, label, image]) => (
                        <button key={key} data-style={key} aria-pressed={idea.style === key} onClick={() => change({ style: key })}>
                            <span>{image ? <img src={"/short-drama-styles/" + image + ".jpg"} alt="" /> : <CrayonMoon id="pb-crayon-chip" />}</span>
                            {label}
                            {key === idea.style && <Check />}
                        </button>
                    ))}
                </div>
                <div className="pb-row pb-create">
                    <small>{cache === "failed" ? "本机缓存失败，请先保存草稿" : cache === "saving" ? "正在存到本机…" : idea.story ? "已暂存到本机" : "请勿填写孩子真实身份信息"}</small>
                    <Button
                        type="primary"
                        size="large"
                        loading={create.isPending}
                        disabled={!!requested || stale || !idea.story.trim() || cache === "loading"}
                        icon={<Sparkles />}
                        onClick={() => create.mutate(cast.length ? { ...idea, characters: available.map((r) => ({ id: r.id, version: r.version })) } : idea)}
                    >
                        {canGenerate ? "先看一页" : "保存草稿"}
                    </Button>
                </div>
                <small>{canGenerate ? "先保存草稿并查看报价，确认后才扣费。" : "暂时只能保存草稿。请联系管理员开启积分和图片工作台后再制作。"}</small>
                {create.error && <p role="alert">{create.error.message}</p>}
            </fieldset>
        </section>
    );
}

function CrayonMoon({ id = "pb-crayon" }: { id?: string }) {
    return (
        <svg viewBox="0 0 240 300" preserveAspectRatio="xMidYMid slice">
            <defs>
                <filter id={id}>
                    <feTurbulence type="fractalNoise" baseFrequency=".52" numOctaves="3" result="noise" />
                    <feDisplacementMap in="SourceGraphic" in2="noise" scale="4" />
                </filter>
            </defs>
            <g filter={"url(#" + id + ")"}>
                <rect width="240" height="300" fill="var(--pb-night)" />
                <path d="M138 46a62 62 0 1 0 55 96Q96 162 138 46" fill="var(--pb-honey)" />
                <g fill="var(--surface)">
                    {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                        <path key={i} transform={"translate(" + [34, 110, 177, 204, 46, 151, 197][i] + " " + [78, 19, 74, 121, 159, 172, 35][i] + ")"} d="M0 -8L3 -2L9 0L3 2L0 8L-2 2L-9 0L-2 -2Z" />
                    ))}
                </g>
                <path d="M0 255Q86 175 240 209V300H0Z" fill="var(--pb-leaf)" />
                <path d="M47 300Q26 224 60 204Q28 156 55 161L79 195Q80 133 96 159L94 204Q137 231 130 300Z" fill="var(--color-neutral-50)" />
                <circle cx="100" cy="222" r="4" fill="var(--pb-night)" />
            </g>
        </svg>
    );
}
