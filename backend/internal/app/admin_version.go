package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"yingce/backend/internal/buildinfo"
	"yingce/backend/internal/database"
	"yingce/backend/internal/model"
	"yingce/backend/internal/outbound"
)

const releaseRepository = "benxh1024/self-open-ai-canvas"

type AdminVersionInfo struct {
	Build      buildinfo.Info        `json:"build"`
	Schema     database.SchemaStatus `json:"schema"`
	Repository string                `json:"repository"`
	Status     string                `json:"status"`
	CheckedAt  *time.Time            `json:"checkedAt,omitempty"`
	Latest     *officialRelease      `json:"latest,omitempty"`
}

type officialRelease struct {
	Tag         string    `json:"tag"`
	PublishedAt time.Time `json:"publishedAt"`
	Notes       string    `json:"notes"`
}

type releaseCache struct {
	mu        sync.Mutex
	checkedAt time.Time
	latest    *officialRelease
	failure   string
}

func (s *Service) AdminVersion(ctx context.Context, actor *model.User, refresh bool) (*AdminVersionInfo, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	schema, err := s.repo.SchemaStatus(ctx)
	if err != nil {
		schema.Ready = false
	}
	info := &AdminVersionInfo{Build: buildinfo.Current(), Schema: schema, Repository: releaseRepository, Status: "unconfigured"}
	token := strings.TrimSpace(os.Getenv("CANVAS_GITHUB_RELEASE_TOKEN"))
	if token == "" {
		return info, nil
	}
	client := outbound.OutboundHTTPClient(8 * time.Second)
	latest, checkedAt, failure := s.versionCheck.check(ctx, client, token, refresh)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	info.CheckedAt = &checkedAt
	info.Status = failure
	if latest != nil {
		info.Latest = latest
		info.Status = compareRelease(info.Build.Version, latest.Tag)
	}
	return info, nil
}

func (cache *releaseCache) check(ctx context.Context, client *http.Client, token string, refresh bool) (*officialRelease, time.Time, string) {
	started := time.Now()
	cache.mu.Lock()
	defer cache.mu.Unlock()
	ttl := 6 * time.Hour
	if cache.failure != "" {
		ttl = time.Minute
	}
	// 同一批并发手动检查共享结果，取消请求不污染其他管理员的缓存。
	if cache.checkedAt.Before(started) && (refresh || time.Since(cache.checkedAt) >= ttl) {
		latest, failure := fetchOfficialRelease(ctx, client, token)
		if ctx.Err() == nil {
			cache.latest, cache.failure, cache.checkedAt = latest, failure, time.Now().UTC()
		}
	}
	return cache.latest, cache.checkedAt, cache.failure
}

func fetchOfficialRelease(ctx context.Context, client *http.Client, token string) (*officialRelease, string) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/repos/"+releaseRepository+"/releases/latest", nil)
	if err != nil {
		return nil, "unavailable"
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	// 私有仓库凭据只发给固定的 GitHub API，不跟随重定向。
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		return nil, "unavailable"
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusUnauthorized:
		return nil, "unauthorized"
	case http.StatusForbidden, http.StatusTooManyRequests:
		if resp.StatusCode == http.StatusTooManyRequests || resp.Header.Get("X-RateLimit-Remaining") == "0" || resp.Header.Get("Retry-After") != "" {
			return nil, "rate_limited"
		}
		return nil, "unauthorized"
	case http.StatusNotFound:
		return nil, "not_found"
	default:
		return nil, "unavailable"
	}
	var release struct {
		Tag         string    `json:"tag_name"`
		PublishedAt time.Time `json:"published_at"`
		Body        string    `json:"body"`
		Draft       bool      `json:"draft"`
		Prerelease  bool      `json:"prerelease"`
	}
	const limit = 1 << 20
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(body) > limit || json.Unmarshal(body, &release) != nil || release.Draft || release.Prerelease || release.PublishedAt.IsZero() || !stableTag.MatchString(release.Tag) {
		return nil, "invalid_release"
	}
	return &officialRelease{Tag: release.Tag, PublishedAt: release.PublishedAt, Notes: strings.ReplaceAll(release.Body, token, "[redacted]")}, ""
}

// 仓库也发布四段数字补丁版本，分支和预发布构建不提供升级命令。
var stableTag = regexp.MustCompile(`^v[0-9]{1,9}(\.[0-9]{1,9}){2,3}$`)

func compareRelease(current, latest string) string {
	current = "v" + strings.TrimPrefix(current, "v")
	if !stableTag.MatchString(current) || !stableTag.MatchString(latest) {
		return "development"
	}
	parse := func(tag string) [4]int {
		var parts [4]int
		for i, part := range strings.Split(tag[1:], ".") {
			parts[i], _ = strconv.Atoi(part)
		}
		return parts
	}
	a, b := parse(current), parse(latest)
	switch slices.Compare(a[:], b[:]) {
	case -1:
		return "available"
	case 1:
		return "ahead"
	default:
		return "current"
	}
}
