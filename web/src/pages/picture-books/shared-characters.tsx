import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Input } from "antd";
import { AppModal } from "@/components/ui/product/app-modal";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { getCharacter, listCharacters, type ProjectCharacterDetail } from "@/services/api/projects";
import { type RoleProfile, type RoleCard } from "@/services/api/picture-books";
import { CharacterVoicePicker } from "@/components/character-voice-picker";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { styles } from "./presentation";

type Style = RoleProfile["style"];
export function changeStyle(p: RoleProfile, style: Style): RoleProfile {
    if (p.style === style) return p;
    const variants = { ...p.variants };
    if (p.storageKey) variants[p.style] = { storageKey: p.storageKey };
    const storageKey = variants[style]?.storageKey ?? "";
    delete variants[style];
    return { ...p, style, storageKey, variants };
}

export function portraitForBook(p: RoleProfile, style: Style) {
    return p.variants?.[style] ? changeStyle(p, style) : p;
}

function imagesOf({ character }: ProjectCharacterDetail) {
    const images = character.representations.filter((r) => r.mediaType === "image" && r.resourceId);
    const primary = images.find((r) => r.role === "primary");
    const ordered = primary ? [primary, ...images] : images;
    return ordered.filter((r, i) => ordered.findIndex((other) => other.resourceId === r.resourceId) === i);
}

export function bookProfile(asset: ProjectCharacterDetail, previous?: RoleProfile): RoleProfile {
    const { definition, voice } = asset.character;
    const field = (key: string) => (typeof definition[key] === "string" ? definition[key].trim() : "");
    const style = previous?.style ?? styles.find(([key]) => key === definition.pictureBookStyle)?.[0] ?? "watercolor";
    const images = imagesOf(asset);
    const variants = { ...previous?.variants };
    for (const [key] of styles) {
        const image = images.find((r) => r.role === "outfit:book-" + key);
        if (key !== style && image && !variants[key]) variants[key] = { storageKey: "resource:" + image.resourceId };
    }
    return {
        name: asset.asset.title,
        look: [field("appearance"), field("physique"), field("clothing")].filter(Boolean).join("，") || previous?.look || field("description"),
        traits: field("personality") || previous?.traits || "",
        relations: field("relations") || previous?.relations || "",
        style,
        variants,
        storageKey: previous?.storageKey || (images[0] ? "resource:" + images[0].resourceId : ""),
        voiceProfileId: voice?.profile.id,
        voiceName: voice?.profile.name,
    };
}

export function CharacterImages({ source, profile, choose, disabled }: { source: ProjectCharacterDetail; profile: RoleProfile; choose: (key: string) => void; disabled: boolean }) {
    const images = imagesOf(source);
    if (!images.length) return null;
    return (
        <div className="pb-options pb-source-images" role="group" aria-label="素材库形象">
            {images.map((r, i) => {
                const key = "resource:" + r.resourceId;
                return (
                    <button key={key} aria-pressed={profile.storageKey === key} aria-label={"选用形象 " + (i + 1)} disabled={disabled} onClick={() => choose(key)}>
                        <CachedResourceImage storageKey={key} variant="thumbnail" alt="" fallback="不可用" />
                    </button>
                );
            })}
        </div>
    );
}

export function CharacterPicker({
    user,
    roles,
    id,
    target,
    onSelect,
    onUse,
    close,
}: {
    user: string;
    roles: RoleCard[];
    id?: string;
    target?: RoleCard;
    onSelect: (value: ProjectCharacterDetail, existing?: RoleCard) => void;
    onUse: (value: RoleCard) => void;
    close: () => void;
}) {
    const [query, setQuery] = useState("");
    const [page, setPage] = useState(1);
    const search = useDebouncedValue(query.trim(), 250);
    const result = useQuery({ queryKey: ["picture-books", user, "characters", id, page, search], queryFn: async () => (id ? { characters: [await getCharacter(id)], hasMore: false } : listCharacters({ page, pageSize: 12, query: search })), retry: false });
    return (
        <AppModal open title="从素材库选择角色" onCancel={close} footer={null}>
            <div className="pb-role-picker">
                <p>{target ? "核对「" + target.profile.name + "」的基础档案，保存后才会更新绘本设定。" : "选择已有角色，确认绘本里的外貌、画风和声音。已有绘本设定可以直接使用。"}</p>
                {!id && (
                    <Input.Search
                        allowClear
                        value={query}
                        placeholder="搜索通用角色"
                        aria-label="搜索通用角色"
                        onChange={(e) => {
                            setQuery(e.target.value);
                            setPage(1);
                        }}
                    />
                )}
                {result.error ? (
                    <p role="alert">
                        {result.error.message} <Button onClick={() => void result.refetch()}>重试</Button>
                    </p>
                ) : result.data ? (
                    <>
                        {!result.data.characters.length && <p>{search ? "没有匹配的角色" : "暂无角色。可以在「我的角色」中创建。"}</p>}
                        {result.data.characters.map((source) => {
                            const { asset, character } = source;
                            const existing = roles.find((r) => r.id === asset.id);
                            const image = imagesOf(source)[0];
                            const locked = existing && (existing.stage === "writing" || existing.stage === "drawing" || !!existing.suggestion);
                            return (
                                <section key={asset.id} className="pb-source-card">
                                    <span className="pb-portrait">{image ? <CachedResourceImage storageKey={"resource:" + image.resourceId} variant="thumbnail" alt={asset.title} fallback="不可用" /> : asset.title.slice(0, 1)}</span>
                                    <div>
                                        <strong>{asset.title}</strong>
                                        <small>
                                            第 {character.version} 版 · {character.voice?.profile.name || "未选声音"}
                                        </small>
                                        {existing && (
                                            <small>
                                                绘本中叫「{existing.profile.name}」{existing.characterLink.versionId !== character.versionId && " · 基础档案已更新"}
                                            </small>
                                        )}
                                    </div>
                                    <div className="pb-options">
                                        {existing?.disabled ? (
                                            <small>已移出，请在「我的角色 → 已移出」恢复。</small>
                                        ) : (
                                            <>
                                                {!target && existing && <Button onClick={() => onUse(existing)}>直接使用</Button>}
                                                <Button disabled={locked || asset.status !== "confirmed" || result.isFetching} onClick={() => onSelect(source, existing)}>
                                                    {existing ? "核对设定" : "用于绘本"}
                                                </Button>
                                            </>
                                        )}
                                    </div>
                                </section>
                            );
                        })}
                        {(page > 1 || result.data.hasMore) && (
                            <div className="pb-row">
                                <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
                                    上一页
                                </Button>
                                第 {page} 页
                                <Button disabled={!result.data.hasMore} onClick={() => setPage(page + 1)}>
                                    下一页
                                </Button>
                            </div>
                        )}
                    </>
                ) : (
                    <p>正在读取角色…</p>
                )}
            </div>
        </AppModal>
    );
}

export function RoleVoice({ user, profile, change, disabled }: { user: string; profile: RoleProfile; change: (value: RoleProfile) => void; disabled: boolean }) {
    const [selecting, setSelecting] = useState(false);
    const hasVoice = !!(profile.voiceProfileId || profile.speechVoiceId);
    function setVoice(voiceProfileId?: string, voiceName?: string) {
        const { speechVoiceId, speechVoiceName, ...rest } = profile;
        change({ ...rest, voiceProfileId, voiceName });
    }
    return (
        <div className="pb-role-voice">
            <div className="pb-row">
                <strong>角色声音 · {profile.voiceName || profile.speechVoiceName || (hasVoice ? "已不可用" : "未选择")}</strong>
                <div className="pb-options">
                    {!selecting && (
                        <Button size="small" disabled={disabled} onClick={() => setSelecting(true)}>
                            {hasVoice ? "更换声音 / 试听" : "从声音库选择"}
                        </Button>
                    )}
                    {hasVoice && (
                        <Button size="small" disabled={disabled} onClick={() => setVoice()}>
                            移除声音
                        </Button>
                    )}
                </div>
            </div>
            {selecting && <CharacterVoicePicker user={user} value={profile.voiceProfileId} name={profile.voiceName} disabled={disabled} onSelect={setVoice} />}
            {profile.speechVoiceId && <small role="alert">之前的绘本音色已不可用，请重新选择或移除。</small>}
            <small>绘本和素材库共用这个声音。新书会优先使用它，在书中换声只影响该书。</small>
        </div>
    );
}
