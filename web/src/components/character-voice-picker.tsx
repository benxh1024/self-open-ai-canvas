import { useQuery } from "@tanstack/react-query";
import { Button, Select } from "antd";
import { listBookNarrators, type BookNarrator } from "@/services/api/picture-books";
import { listVoiceProfiles, type VoiceProfile } from "@/services/api/projects";
import { getResourceAccess, resolveResourceAccessURL } from "@/services/api/resources";

type VoiceChoice = { id: string; name: string; models: string[]; sample?: string; previewTitle?: string; group: string };

export function characterVoiceChoices(profiles: VoiceProfile[], routes: BookNarrator[]) {
    const byId = new Map<string, VoiceChoice>();
    for (const profile of profiles) {
        const group = profile.provider === "managed" ? "我的声音" : profile.sampleResourceId ? "声音样本" : "系统音色";
        byId.set(profile.id, { id: profile.id, name: profile.name, models: [], sample: profile.sampleResourceId, group });
    }
    for (const route of routes) {
        if (!route.profileId) continue;
        const voice: VoiceChoice = byId.get(route.profileId) ?? { id: route.profileId, name: route.name, group: route.managed ? "我的声音" : "系统音色", models: [] };
        if (!voice.sample && route.previewStorageKey) {
            voice.sample = route.previewStorageKey.replace(/^resource:/, "");
            voice.previewTitle = route.previewTitle;
        }
        if (!voice.models.includes(route.model)) voice.models.push(route.model);
        byId.set(voice.id, voice);
    }
    return [...byId.values()].sort((a, b) => Number(!!b.models.length) - Number(!!a.models.length));
}

export function CharacterVoicePicker({ user, value, name, disabled, onSelect }: { user: string; value?: string; name?: string; disabled: boolean; onSelect: (id: string, name: string) => void }) {
    const routes = useQuery({ queryKey: ["picture-books", user, "narrators", "previews"], queryFn: ({ signal }) => listBookNarrators(signal, true), retry: false });
    const profiles = useQuery({ queryKey: ["character-voices", user], queryFn: listVoiceProfiles, retry: false });
    const voices = characterVoiceChoices(profiles.data?.profiles ?? [], routes.data ?? []);
    const selected = voices.find((v) => v.id === value);
    const sample = selected?.sample;
    const loading = profiles.isPending || routes.isPending;
    const error = profiles.error ?? routes.error;
    const groups = ["系统音色", "我的声音", "声音样本"]
        .map((group) => ({
            label: group,
            options: voices
                .filter((v) => v.group === group && (group !== "系统音色" || v.models.length || v.id === value))
                .map((v) => ({
                    label: v.name + " · " + (v.models.join(" / ") || (v.sample ? "仅试听" : "暂不可配音")),
                    value: v.id,
                    disabled: !v.models.length && !v.sample,
                })),
        }))
        .filter((g) => g.options.length);
    return (
        <div className="grid min-w-0 gap-2">
            <Select
                className="w-full min-w-0"
                aria-label="选择角色声音"
                showSearch={{ optionFilterProp: "label" }}
                loading={loading}
                disabled={disabled || loading || !!error}
                placeholder="选择角色默认声音"
                notFoundContent={groups.length ? "未找到匹配的声音" : "暂无可用声音，请先配置语音模型或添加样本"}
                value={value}
                options={groups}
                labelRender={({ label }) => label ?? name ?? "原声音已不可用"}
                onChange={(id) => {
                    const voice = voices.find((v) => v.id === id);
                    if (voice && voice.id !== value) onSelect(voice.id, voice.name);
                }}
            />
            {error ? (
                <div role="alert">
                    {error.message}{" "}
                    <Button
                        size="small"
                        onClick={() => {
                            void routes.refetch();
                            void profiles.refetch();
                        }}
                    >
                        重试
                    </Button>
                </div>
            ) : (
                !loading &&
                value && (
                    <small>
                        {!selected
                            ? "原声音已不可用，请重新选择或移除。"
                            : selected.models.length
                              ? "可用于绘本配音 · " + selected.models.join(" / ")
                              : sample
                                ? "此声音可试听样本。制作绘本时需要另选合成音色，不会自动上传或克隆样本。"
                                : "当前没有可合成此声音的绘本模型，请在书中另选音色。"}
                    </small>
                )
            )}
            {sample && <VoicePreview user={user} storageKey={"resource:" + sample} title={selected?.previewTitle} />}
            {!loading && !error && selected?.models.length && !sample ? <small>暂无可试听片段，可在书稿中按报价制作试听。</small> : null}
        </div>
    );
}

export function VoicePreview({ user, storageKey, title }: { user: string; storageKey: string; title?: string }) {
    const preview = useQuery({
        queryKey: ["character-voices", user, "sample", storageKey],
        queryFn: async () => resolveResourceAccessURL((await getResourceAccess(storageKey, "display", "original")).url),
        retry: false,
        gcTime: 0,
    });
    if (preview.error) return <small role="alert">声音样本无法加载</small>;
    return preview.data ? (
        <>
            <small>{title ? `免费试听 · 来自我的绘本《${title}》` : "免费试听 · 声音样本"}</small>
            <audio className="max-w-full w-full" controls preload="none" src={preview.data} aria-label="试听声音样本" />
        </>
    ) : null;
}
