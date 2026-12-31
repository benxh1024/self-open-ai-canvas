import { http } from "./request";

export type AdminVersion = {
    build: { version: string; commit: string; buildTime: string; goVersion: string };
    schema: { current: number; expected: number; yingceCurrent: number; yingceExpected: number; ready: boolean };
    repository: string;
    status: "current" | "available" | "ahead" | "development" | "unconfigured" | "unauthorized" | "rate_limited" | "not_found" | "invalid_release" | "unavailable";
    checkedAt?: string;
    latest?: { tag: string; publishedAt: string; notes: string };
};

export function getAdminVersion(signal: AbortSignal) {
    return http.get<AdminVersion>("/admin/version", { signal });
}

export function checkAdminVersion(signal: AbortSignal) {
    return http.post<AdminVersion>("/admin/version/check", undefined, { signal });
}
