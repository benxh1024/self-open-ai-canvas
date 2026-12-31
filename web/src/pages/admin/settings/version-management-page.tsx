import { Button, Skeleton } from "antd";
import { ExternalLink, Package, RefreshCw, Tags } from "lucide-react";
import { useEffect, useState } from "react";

import { checkAdminVersion, getAdminVersion, type AdminVersion } from "@/services/api/admin-version";
import { AdminPageFrame } from "../components/admin-shell";
import { AdminStatusBadge, SettingsSectionCard, type AdminStatusTone } from "../components/admin-ui";
import { ImageUpgradeGuide } from "./components/image-upgrade-guide";

const states: Record<AdminVersion["status"], { label: string; tone: AdminStatusTone; hint?: string }> = {
    current: { label: "已是最新正式版", tone: "success" },
    available: { label: "发现新版本", tone: "info" },
    ahead: { label: "领先正式版", tone: "info", hint: "当前版本号更高，请勿使用较旧镜像覆盖运行中的服务。" },
    development: { label: "开发或预发布构建", tone: "neutral", hint: "请根据提交编号核对版本和数据库兼容性。" },
    unconfigured: { label: "未配置检查凭据", tone: "neutral", hint: "在部署目录的 .env 中设置 CANVAS_GITHUB_RELEASE_TOKEN，使用仅授权本仓库 Contents 读取权限的精细授权令牌，然后重建 backend 容器。" },
    unauthorized: { label: "访问被拒绝", tone: "warning", hint: "请检查后端 GitHub 令牌的有效期、仓库范围和 Contents 读取权限。" },
    rate_limited: { label: "检查次数受限", tone: "warning", hint: "GitHub 暂时限制了请求频率，请稍后重试。" },
    not_found: { label: "未找到正式版", tone: "warning", hint: "请确认仓库已有正式发布，并检查令牌是否有权访问该私有仓库。" },
    invalid_release: { label: "发布信息异常", tone: "warning", hint: "请检查 GitHub 正式版的发布日期和版本标签，支持 v 开头的三段或四段数字版本。" },
    unavailable: { label: "暂时无法检查", tone: "warning", hint: "请检查后端到 api.github.com 的网络连接，稍后再试。" },
};

function formatTime(value?: string) {
    return value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "未知";
}

export default function VersionManagementPage() {
    const [data, setData] = useState<AdminVersion>();
    const [refresh, setRefresh] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        const controller = new AbortController();
        const read = refresh ? checkAdminVersion : getAdminVersion;
        setLoading(true);
        setError("");
        read(controller.signal)
            .then((result) => {
                if (!controller.signal.aborted) setData(result);
            })
            .catch((err) => {
                if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "读取版本信息失败");
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, [refresh]);

    return (
        <AdminPageFrame
            title="版本管理"
            description="查看后端构建与 GitHub 正式版，镜像升级由管理员在服务器上执行。"
            scroll
            actions={
                <Button type="primary" icon={<RefreshCw className="size-4" />} loading={loading} onClick={() => setRefresh((n) => n + 1)}>
                    检查更新
                </Button>
            }
        >
            <div className="admin-settings-stack admin-system-performance">
                {loading && !data ? <Skeleton active /> : null}
                {error ? (
                    <div className="admin-performance-alert" role="alert">
                        {error}。请重新检查更新。
                    </div>
                ) : null}
                {data && !error ? <VersionDetails data={data} checking={loading} /> : null}
            </div>
        </AdminPageFrame>
    );
}

function VersionDetails({ data, checking }: { data: AdminVersion; checking: boolean }) {
    const { build, schema, repository, latest, status, checkedAt } = data;
    const repoURL = "https://github.com/" + repository;
    const state = states[status];
    return (
        <>
            <div className="admin-performance-grid">
                <SettingsSectionCard
                    layout="stacked"
                    title={"运行中 · " + build.version}
                    description="当前后端构建，独立于站点的自定义更新公告。"
                    icon={<Package className="size-4" />}
                    status={<AdminStatusBadge label={schema.ready ? "数据库正常" : "数据库校验异常"} tone={schema.ready ? "success" : "error"} />}
                >
                    <dl className="admin-performance-facts">
                        <dt>提交编号</dt>
                        <dd className="admin-monospace">{build.commit}</dd>
                        <dt>构建时间</dt>
                        <dd>{formatTime(build.buildTime)}</dd>
                        <dt>主库迁移</dt>
                        <dd>
                            {schema.current} / {schema.expected}
                        </dd>
                        <dt>影策迁移</dt>
                        <dd>
                            {schema.yingceCurrent} / {schema.yingceExpected}
                        </dd>
                    </dl>
                    {!schema.ready && (
                        <p role="alert" className="p-4 text-sm text-(--admin-status-error)">
                            请先检查数据库连接和迁移记录，确认结构版本与当前镜像一致。
                        </p>
                    )}
                </SettingsSectionCard>
                <SettingsSectionCard
                    layout="stacked"
                    title={latest ? "最新正式版 · " + latest.tag : "最新正式版"}
                    description={repository}
                    icon={<Tags className="size-4" />}
                    status={
                        <span role="status">
                            <AdminStatusBadge label={checking ? "检查中" : state.label} tone={checking ? "neutral" : state.tone} />
                        </span>
                    }
                    footer={
                        <div className="flex flex-wrap gap-2">
                            <Button href={repoURL} target="_blank" rel="noopener noreferrer" icon={<ExternalLink className="size-4" />}>
                                查看仓库
                            </Button>
                            <Button href={repoURL + "/releases" + (latest ? "/tag/" + latest.tag : "")} target="_blank" rel="noopener noreferrer">
                                查看发行版本
                            </Button>
                        </div>
                    }
                >
                    <dl className="admin-performance-facts">
                        {latest && (
                            <>
                                <dt>发布时间</dt>
                                <dd>{formatTime(latest.publishedAt)}</dd>
                            </>
                        )}
                        <dt>上次检查</dt>
                        <dd>{checkedAt ? formatTime(checkedAt) : "尚未检查"}</dd>
                    </dl>
                    <p className="px-4 py-2 text-sm text-(--admin-text-secondary)">{state.hint ?? "检查结果保留 6 小时，可随时手动刷新。"}</p>
                </SettingsSectionCard>
            </div>
            {latest && (
                <SettingsSectionCard layout="stacked" title="更新日志" description={latest.tag}>
                    <div className="max-h-72 overflow-auto p-4 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">{latest.notes.trim() || "此版本未填写发布说明。"}</div>
                </SettingsSectionCard>
            )}
            {!checking && <ImageUpgradeGuide data={data} />}
        </>
    );
}
