import { App, Button } from "antd";
import copy from "copy-to-clipboard";
import { Copy } from "lucide-react";
import type { AdminVersion } from "@/services/api/admin-version";
import { SettingsSectionCard } from "../../components/admin-ui";

function Command({ label, value }: { label: string; value: string }) {
    const { message } = App.useApp();
    async function handleCopy() {
        const copied = await copy(value).catch(() => false);
        if (copied) message.success("已复制" + label);
        else message.error("复制失败，请手动选择命令复制");
    }
    return (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-(--admin-radius) bg-(--admin-surface-2) p-3">
            <pre className="admin-monospace m-0 max-w-full overflow-auto text-xs leading-relaxed">{value}</pre>
            <Button size="small" icon={<Copy className="size-3.5" />} onClick={handleCopy}>
                复制{label}
            </Button>
        </div>
    );
}

export function ImageUpgradeGuide({ data }: { data: AdminVersion }) {
    const tag = data.latest?.tag;
    if (!data.schema.ready || data.status !== "available" || !tag || !/^v\d{1,9}(\.\d{1,9}){2,3}$/.test(tag)) return null;
    return (
        <SettingsSectionCard layout="stacked" title={"升级到 " + tag} description="以下步骤适用于 GHCR 镜像部署。请先阅读发行说明，确认迁移要求和维护窗口。">
            <div className="grid min-w-0 gap-3 p-4 text-sm text-(--admin-text-secondary)">
                <p>1. 备份部署目录的 .env 和 Compose 文件。将下行写入 .env，移除三个应用的单独镜像覆盖项。保留原网络、数据目录与数据库连接。</p>
                <Command label="版本配置" value={"CANVAS_IMAGE_TAG=" + tag.slice(1)} />
                <p>
                    2. 在部署目录沿用原 COMPOSE_FILE 和项目名。仅使用标准文件且未设置时，先执行 <code>export COMPOSE_FILE=docker-compose.external-services.yml</code>。私有镜像需先登录 ghcr.io。确认三个镜像均指向目标版本并成功拉取。
                </p>
                <Command label="拉取命令" value={"docker compose config --images &&\ndocker compose pull"} />
                <p>3. 等待任务完成后停止所有写入实例。备份 PostgreSQL、Redis、资源目录和 .settings-key，确认可恢复后再继续。</p>
                <Command label="停服命令" value="docker compose stop web backend yingce-agent" />
                <p>4. 完成备份后执行迁移。迁移失败时保持停写，启动成功后检查登录与业务数据。</p>
                <Command label="升级命令" value={"docker compose run --rm migrate up &&\ndocker compose run --rm migrate verify &&\ndocker compose up -d --wait &&\ndocker compose ps"} />
            </div>
        </SettingsSectionCard>
    );
}
