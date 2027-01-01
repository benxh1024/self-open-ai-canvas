import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Popconfirm } from "antd";
import { ArrowRight, ImagePlus, PencilLine, Plus, Sparkles, UsersRound } from "lucide-react";
import { AppModal } from "@/components/ui/product/app-modal";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { assertCurrentUserSession, captureUserSession } from "@/lib/user-scope";
import { useUserStore } from "@/stores/use-user-store";
import { listRoles, setRoleEnabled, saveRole, importRole, generateRole, quoteRole, type RoleCard, type RoleJob, type RoleProfile, type BookDraft } from "@/services/api/picture-books";
import type { ProjectCharacterDetail } from "@/services/api/projects";
import { CharacterPicker, CharacterImages, RoleVoice, bookProfile, changeStyle } from "./shared-characters";
import { credits, styles } from "./presentation";
import "./roles.css";

const key = (user: string) => ["picture-books", user, "roles"];
const busy = (role: RoleCard) => role.stage === "writing" || role.stage === "drawing";
export function useRoles(user: string, enabled = true) {
    return useQuery({ enabled, queryKey: key(user), queryFn: ({ signal }) => listRoles(signal), refetchInterval: (q) => (q.state.data?.some(busy) ? 2500 : false), retry: false });
}
export function Portrait({ profile }: { profile: RoleProfile }) {
    return (
        <span className="pb-portrait">
            {profile.storageKey ? (
                <CachedResourceImage storageKey={profile.storageKey} variant="thumbnail" alt={profile.name} fallback={<small>图片不可用</small>} loadingFallback={<small>…</small>} />
            ) : (
                <span aria-hidden>{profile.name.slice(0, 1) || <UsersRound />}</span>
            )}
        </span>
    );
}

export function SharedRoleFlow({ user, roles, id, target, close, onUse }: { user: string; roles: RoleCard[]; id?: string; target?: RoleCard; close: () => void; onUse: (role: RoleCard) => void }) {
    const [draft, setDraft] = useState<{ source: ProjectCharacterDetail; existing?: RoleCard }>();
    if (draft) return <RoleForm user={user} source={draft.source} role={draft.existing} onClose={close} manage={!!target} onSaved={target ? close : onUse} />;
    return <CharacterPicker user={user} roles={roles} id={target?.id ?? id} target={target} close={close} onSelect={(source, existing) => setDraft({ source, existing: target ?? existing })} onUse={onUse} />;
}

export function RoleForm({ user, role, source, manage, onSaved, onClose }: { user: string; manage?: boolean; source?: ProjectCharacterDetail; role?: RoleCard; onSaved: (saved: RoleCard) => void; onClose: () => void }) {
    const [session] = useState(() => captureUserSession());
    const [profile, set] = useState<RoleProfile>(() => (source ? bookProfile(source, role?.profile) : (role?.suggestion ?? role?.profile ?? { name: "", look: "", traits: "", relations: "", style: "watercolor", storageKey: "" })));
    const client = useQueryClient();
    const save = useMutation({
        mutationFn: (value: RoleProfile) => saveRole(value, role, source ? { characterLink: { id: source.asset.id, versionId: source.character.versionId } } : undefined),
        onSuccess: (saved) => {
            assertCurrentUserSession(session);
            client.setQueryData<RoleCard[]>(key(user), (previous) => (!role ? [saved, ...(previous ?? [])] : previous?.map((r) => (r.id === saved.id ? { ...saved, books: r.books } : r))));
            void client.invalidateQueries({ queryKey: key(user) });
            void client.invalidateQueries({ queryKey: ["asset-library"] });
            void client.invalidateQueries({ queryKey: ["picture-books", user, "characters"] });
            void client.invalidateQueries({ queryKey: ["characters"] });
            void client.invalidateQueries({ queryKey: ["character-studio", saved.id] });
            onSaved(saved);
        },
    });
    const upload = useMutation({
        mutationFn: async (file: File) => {
            const { uploadResourceFile, resourceStorageKey } = await import("@/services/api/resources");
            assertCurrentUserSession(session);
            const result = await uploadResourceFile(file, "image");
            return resourceStorageKey(result.id);
        },
        onSuccess: (storageKey) => {
            assertCurrentUserSession(session);
            set((p) => ({ ...p, storageKey }));
        },
    });
    const pending = save.isPending || upload.isPending;
    const tooLong = profile.name.length > 20 || [profile.look, profile.traits, profile.relations].some((v) => v.length > 200);
    return (
        <AppModal
            open
            width={560}
            title={source ? "确认绘本设定 · " + source.asset.title : role?.suggestion ? "确认生成结果" : role ? "编辑角色 · 第 " + role.version + " 版" : "创建角色"}
            okText={manage ? "保存绘本设定" : source ? "保存并使用" : role?.suggestion ? "采用并保存" : "保存角色"}
            cancelText="取消"
            onCancel={onClose}
            closable={!pending}
            mask={{ closable: !pending }}
            keyboard={!pending}
            cancelButtonProps={{ disabled: pending }}
            confirmLoading={save.isPending}
            okButtonProps={{ disabled: !!profile.speechVoiceId || !profile.name.trim() || !profile.look.trim() || tooLong || pending }}
            onOk={() => save.mutate(profile)}
        >
            <div className="pb-role-form">
                {role?.suggestion && (
                    <section className="pb-original">
                        <Portrait profile={role.profile} />
                        <div>
                            <b>当前版本</b>
                            <p>
                                {role.profile.look} {role.profile.traits}
                            </p>
                            <Button size="small" disabled={pending} onClick={() => save.mutate(role.profile)}>
                                舍弃建议，保留原版
                            </Button>
                        </div>
                    </section>
                )}
                {source && (
                    <>
                        <small>
                            来自基础档案第 {source.character.version} 版。请核对适合孩子的设定，声音与基础档案共用。{role && "保留原绘本参考图，可在下面更换。"}
                        </small>
                        {!profile.look.trim() && <p role="status">请先补充角色外貌。用一句话写出最容易认出它的特征，例如耳朵的形状或围巾的颜色。</p>}
                        {role && (
                            <div className="pb-original">
                                <Portrait profile={role.profile} />
                                <div>
                                    <b>原绘本设定 · {role.profile.name}</b>
                                    <p>
                                        {role.profile.look} {role.profile.traits} {role.profile.relations}
                                    </p>
                                    <small>{role.profile.voiceName}</small>
                                </div>
                            </div>
                        )}
                        <CharacterImages source={source} disabled={pending} profile={profile} choose={(storageKey) => set({ ...profile, storageKey })} />
                    </>
                )}
                {tooLong && <p role="alert">请将名字缩短到 20 字以内，其他每项最多 200 字。</p>}
                <div className="pb-profile-top">
                    <Portrait profile={profile} />
                    <div>
                        <label>
                            角色名字（必填）
                            <Input required disabled={pending} value={profile.name} maxLength={20} placeholder="例如，圆圆" onChange={(e) => set({ ...profile, name: e.target.value })} />
                        </label>
                        <div className="pb-options">
                            <label className="pb-upload">
                                <ImagePlus size={16} />
                                {upload.isPending ? "上传中…" : "上传参考图"}
                                <input
                                    aria-label="上传参考图"
                                    type="file"
                                    disabled={pending}
                                    accept="image/png,image/jpeg,image/webp"
                                    onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        if (file) upload.mutate(file);
                                        e.target.value = "";
                                    }}
                                />
                            </label>
                            {profile.storageKey && (
                                <Button type="link" disabled={pending} onClick={() => set({ ...profile, storageKey: "" })}>
                                    移除参考图
                                </Button>
                            )}
                        </div>
                    </div>
                </div>
                {profile.storageKey && (
                    <details key={profile.storageKey} className="pb-role-preview" open={!!role?.suggestion && profile.storageKey !== role.profile.storageKey}>
                        <summary>查看完整参考图</summary>
                        <CachedResourceImage storageKey={profile.storageKey} alt={profile.name + " · 参考图"} loadingFallback="加载中…" fallback="参考图加载失败" />
                    </details>
                )}
                <small>请使用有权使用的插画，避免上传孩子的照片。图片将上传到素材存储，制作时会作为模型参考。</small>
                <label>
                    它长什么样？（必填）
                    <Input.TextArea required disabled={pending} value={profile.look} maxLength={200} autoSize={{ minRows: 2, maxRows: 5 }} placeholder="例如，一只戴绿色围巾的小棕熊" onChange={(e) => set({ ...profile, look: e.target.value })} />
                </label>
                <div className="pb-options" role="group" aria-label="角色画像画风">
                    {styles.map(([id, label]) => (
                        <button key={id} disabled={pending} aria-pressed={profile.style === id} onClick={() => set(changeStyle(profile, id))}>
                            {label}
                            {(id === profile.style ? profile.storageKey : profile.variants?.[id]) && " · 有图"}
                        </button>
                    ))}
                </div>
                <small>每种画风可保存一张图。当前画风为默认，新书优先使用同画风的图，缺少时使用默认图。</small>
                <label>
                    性格、喜好或口头禅（选填）
                    <Input.TextArea disabled={pending} value={profile.traits} maxLength={200} autoSize={{ minRows: 1, maxRows: 4 }} placeholder="有些胆小，喜欢收集树叶" onChange={(e) => set({ ...profile, traits: e.target.value })} />
                </label>
                <label>
                    角色关系（选填）
                    <Input disabled={pending} value={profile.relations} maxLength={200} placeholder="栗栗的好朋友" onChange={(e) => set({ ...profile, relations: e.target.value })} />
                </label>
                <RoleVoice user={user} profile={profile} change={set} disabled={pending} />
                <small>{role ? "外貌和性格只更新绘本设定。修改声音会同步到角色基础档案，已保存的绘本保持原样。" : source ? "保存后即可用这位角色创作绘本。" : "保存时会在个人素材库建立基础档案，画布和短剧也可以使用。"}</small>
                {(upload.error || save.error) && <p role="alert">{(upload.error ?? save.error)?.message}</p>}
            </div>
        </AppModal>
    );
}

function Generate({ role, user, action, close }: { role: RoleCard; user: string; action: RoleJob; close: () => void }) {
    const client = useQueryClient();
    const [session] = useState(() => captureUserSession());
    const quote = useQuery({ queryKey: [...key(user), role.id, role.revision, action], queryFn: () => quoteRole(role, action), retry: false });
    const submit = useMutation({
        mutationFn: (amount: number) => generateRole(role, action, amount),
        onSuccess: () => {
            assertCurrentUserSession(session);
            void client.invalidateQueries({ queryKey: key(user) });
            close();
        },
    });
    return (
        <AppModal
            open
            title={(action === "portrait" ? "生成画像" : "AI 补全设定") + " · " + role.profile.name}
            onCancel={close}
            closable={!submit.isPending}
            keyboard={!submit.isPending}
            mask={{ closable: !submit.isPending }}
            cancelButtonProps={{ disabled: submit.isPending }}
            cancelText="取消"
            okText="确认生成"
            confirmLoading={submit.isPending}
            okButtonProps={{ disabled: !quote.data || quote.isFetching || quote.isError || submit.isPending }}
            onOk={() => {
                if (quote.data) submit.mutate(quote.data.amount);
            }}
        >
            <p>{action === "profile" ? "根据现有描述补全外貌和性格。" : "绘制一张单人全身像。" + (role.profile.storageKey ? "会把当前参考图发给图片模型。" : "")}结果先供你查看，采用后才更新角色。</p>
            {quote.isFetching ? (
                <p>正在获取报价…</p>
            ) : (
                quote.data && (
                    <p>
                        本次费用 <strong>{credits(quote.data.amount)}</strong>
                    </p>
                )
            )}
            {(quote.error || submit.error) && <p role="alert">{(quote.error ?? submit.error)?.message}</p>}
        </AppModal>
    );
}

export function RoleLibrary({ user }: { user: string }) {
    const roles = useRoles(user);
    const [query, setQuery] = useState("");
    const [params, setParams] = useSearchParams();
    const navigate = useNavigate();
    const [browsing, browse] = useState(false);
    const [target, setTarget] = useState<RoleCard>();
    const sourceId = params.get("character") || undefined;
    function closePicker() {
        browse(false);
        setTarget(undefined);
        if (sourceId) setParams({}, { replace: true });
    }
    const [editing, edit] = useState<RoleCard | null>();
    const [job, setJob] = useState<{ role: RoleCard; action: RoleJob }>();
    const features = useUserStore((s) => s.features);
    const removed = params.get("removed") === "1";
    function showRemoved(value: boolean) {
        setParams(value ? { removed: "1" } : {}, { replace: true });
        setQuery("");
    }
    const client = useQueryClient();
    const toggle = useMutation({
        mutationFn: (role: RoleCard) => setRoleEnabled(role, role.disabled),
        onSuccess: async (saved) => {
            client.setQueryData<RoleCard[]>(key(user), (rows) => rows?.map((r) => (r.id === saved.id ? { ...saved, books: r.books } : r)));
            await client.invalidateQueries({ queryKey: ["asset-library", user] });
            if (!saved.disabled) showRemoved(false);
        },
    });
    const active = roles.data?.filter((r) => !r.disabled) ?? [];
    const removedCount = (roles.data?.length ?? 0) - active.length;
    const filtered = roles.data?.filter((r) => r.disabled === removed && r.profile.name.includes(query.trim()));
    return (
        <>
            <section className="pb-curate">
                <div>
                    <h1>我的角色</h1>
                    <p>让熟悉的朋友，走进下一个故事。</p>
                </div>
                <div className="pb-options">
                    <Button disabled={!roles.data} onClick={() => browse(true)}>
                        选择已有角色
                    </Button>
                    <Button type="primary" icon={<Plus />} onClick={() => edit(null)}>
                        创建角色
                    </Button>
                </div>
            </section>
            {(sourceId || browsing || target) && roles.data && (
                <SharedRoleFlow user={user} roles={roles.data} id={sourceId} target={target} close={closePicker} onUse={(role) => navigate("/picture-books?role=" + encodeURIComponent(role.id), { replace: !!sourceId })} />
            )}

            {toggle.error && <p role="alert">{toggle.error.message}</p>}
            {roles.isPending ? (
                <p>正在读取角色…</p>
            ) : roles.error ? (
                <p role="alert">{roles.error.message}</p>
            ) : !roles.data.length ? (
                <section className="pb-role-empty">
                    <UsersRound />
                    <h2>从一位熟悉的主角开始</h2>
                    <p>写下名字和外貌，或打开已入库绘本的编辑页，点「保存到角色库」。</p>
                    <Link to="/picture-books/shelf">
                        去书架选一本书 <ArrowRight />
                    </Link>
                </section>
            ) : (
                <>
                    <div className="pb-row pb-role-search">
                        <div className="pb-options">
                            <strong>{active.length} 位角色</strong>
                            {(removedCount > 0 || removed) && (
                                <Button
                                    aria-pressed={removed}
                                    onClick={() => {
                                        showRemoved(!removed);
                                    }}
                                >
                                    {removed ? "返回我的角色" : "已移出 · " + removedCount}
                                </Button>
                            )}
                        </div>
                        <Input.Search placeholder="搜索角色名字" allowClear value={query} onChange={(e) => setQuery(e.target.value)} />
                    </div>
                    {!filtered?.length && <p>{query ? "没有找到这个名字" : removed ? "暂无已移出的角色" : "可以创建新角色，或从「已移出」恢复角色。"}</p>}
                    <section className="pb-roles">
                        {filtered?.map((r) => (
                            <article key={r.id}>
                                <Portrait profile={r.profile} />
                                <div className="pb-role-info">
                                    <div className="pb-row">
                                        <h2>{r.profile.name}</h2>
                                        <small>
                                            第 {r.version} 版 · {styles.find(([s]) => s === r.profile.style)?.[1]}
                                        </small>
                                    </div>
                                    <div className="pb-options pb-role-meta">
                                        <small>绘本设定 · {Number(!!r.profile.storageKey) + Object.keys(r.profile.variants ?? {}).length} 张形象</small>
                                        {(r.profile.speechVoiceName || r.profile.voiceName) && <small>声音 · {r.profile.speechVoiceName || r.profile.voiceName}</small>}
                                    </div>
                                    <p>{r.profile.look}</p>
                                    {r.profile.traits && <p>{r.profile.traits}</p>}
                                    {r.profile.relations && <p>{r.profile.relations}</p>}
                                    {r.books?.length ? (
                                        <details>
                                            <summary>相关绘本 · {r.books.length}</summary>
                                            {r.books.map((b) => (
                                                <Link key={b.id} to={"/picture-books/" + b.id}>
                                                    {b.title}
                                                </Link>
                                            ))}
                                        </details>
                                    ) : null}
                                    {r.error && <p role="alert">{r.error}</p>}
                                    {r.spent > 0 && <small>已用 {credits(r.spent)}</small>}
                                    <div className="pb-options">
                                        {r.disabled ? (
                                            <Button loading={toggle.isPending && toggle.variables.id === r.id} disabled={toggle.isPending} onClick={() => toggle.mutate(r)}>
                                                恢复到我的角色
                                            </Button>
                                        ) : busy(r) ? (
                                            <span role="status">{r.stage === "drawing" ? "正在绘制画像…" : "正在补全设定…"}</span>
                                        ) : r.suggestion ? (
                                            <Button type="primary" onClick={() => edit(r)}>
                                                查看生成结果
                                            </Button>
                                        ) : (
                                            <>
                                                <Button icon={<PencilLine size={15} />} onClick={() => edit(r)}>
                                                    编辑
                                                </Button>
                                                <Button onClick={() => setTarget(r)}>核对基础档案</Button>
                                                <Popconfirm title="移出绘本角色库？" description="基础档案和作品都会保留，可在「已移出」恢复。" okText="移出" cancelText="取消" onConfirm={() => toggle.mutate(r)}>
                                                    <Button disabled={toggle.isPending}>移出</Button>
                                                </Popconfirm>
                                                {features.creditsEnabled && features.imageWorkbenchEnabled && (
                                                    <>
                                                        <Button onClick={() => setJob({ role: r, action: "profile" })}>AI 补全</Button>
                                                        <Button onClick={() => setJob({ role: r, action: "portrait" })}>生成画像</Button>
                                                    </>
                                                )}
                                            </>
                                        )}
                                    </div>
                                    {!r.disabled && (
                                        <Link className="pb-role-create" to={"/picture-books?role=" + encodeURIComponent(r.id)}>
                                            <Sparkles />用{r.profile.name}做绘本
                                        </Link>
                                    )}
                                </div>
                            </article>
                        ))}
                    </section>
                </>
            )}
            {editing !== undefined && (
                <RoleForm
                    role={editing ?? undefined}
                    user={user}
                    onClose={() => edit(undefined)}
                    onSaved={() => {
                        edit(undefined);
                        if (removed) showRemoved(false);
                    }}
                />
            )}
            {job && <Generate {...job} user={user} close={() => setJob(undefined)} />}
        </>
    );
}

export function BookRoles({ book, user }: { book: BookDraft; user: string }) {
    const client = useQueryClient();
    const [session] = useState(() => captureUserSession());
    const cards = useRoles(user, !!book.version);
    const [saved, setSaved] = useState<string[]>([]);
    const mutation = useMutation({
        mutationFn: (role: string) => importRole({ bookId: book.id, version: book.version, role }),
        onSuccess: (r) => {
            assertCurrentUserSession(session);
            setSaved((prev) => [...prev, r.profile.name]);
            void client.invalidateQueries({ queryKey: ["asset-library", user] });
            void client.invalidateQueries({ queryKey: ["picture-books", user, "characters"] });
            void client.invalidateQueries({ queryKey: key(user) });
        },
    });
    const roles = book.roles ?? book.profiles;
    if (!roles?.length) return null;
    return (
        <section className="pb-book-roles">
            <div className="pb-row">
                <strong>本书角色</strong>
                <Link to="/picture-books/roles">
                    <UsersRound />
                    我的角色
                </Link>
            </div>
            {roles.map((r) => {
                const index = book.profiles?.findIndex((p) => p.name === r.name) ?? -1;
                const ref = index >= 0 ? book.idea.characters?.[index] : null;
                const profile = index >= 0 ? book.profiles?.[index] : undefined;
                const appeared = book.pages.slice(1).some((p) => p.cast?.includes(r.name));
                return (
                    <div key={r.name} className="pb-role-line">
                        {profile && <Portrait profile={profile} />}
                        <div>
                            <b>{r.name}</b> {ref && <small>角色库 · 第 {ref.version} 版</small>}
                            <p>{r.look}</p>
                            {profile?.voiceName && <p>配音偏好 · {profile.voiceName}</p>}
                            {profile?.traits && <p>{profile.traits}</p>}
                            {profile?.relations && <p>{profile.relations}</p>}
                        </div>
                        {!ref &&
                            book.version > 0 &&
                            appeared &&
                            (saved.includes(r.name) || cards.data?.some((c) => c.source?.bookId === book.id && c.source.role === r.name) ? (
                                <span role="status">已保存</span>
                            ) : (
                                <Button aria-label={"保存到角色库 " + r.name} disabled={mutation.isPending} onClick={() => mutation.mutate(r.name)}>
                                    保存到角色库
                                </Button>
                            ))}
                    </div>
                );
            })}
            {cards.error && book.version > 0 && <p role="alert">{cards.error.message}</p>}
            {book.version === 0 && !book.profiles && <small>绘本入库后可以保存出场角色和参考图。</small>}
            {mutation.error && <p role="alert">{mutation.error.message}</p>}
        </section>
    );
}
