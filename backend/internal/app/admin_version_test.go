package app

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type releaseTransport func(*http.Request) (*http.Response, error)

func (f releaseTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestAdminVersionCompare(t *testing.T) {
	for _, tc := range []struct{ current, latest, want string }{
		{"v1.9.9", "v1.10.0", "available"},
		{"1.8.5", "v1.8.5.6", "available"},
		{"v1.8.5.7", "v1.8.5.6", "ahead"},
		{"v1.9.4", "v1.9.2", "ahead"},
		{"1.9.4", "v1.9.4", "current"},
		{"v1.9.4-slim.635d2746cd", "v1.9.2", "development"},
		{"dev", "v2.0.0", "development"},
	} {
		if got := compareRelease(tc.current, tc.latest); got != tc.want {
			t.Errorf("%s vs %s: got %s, want %s", tc.current, tc.latest, got, tc.want)
		}
	}
}

func TestAdminVersionPrivateReleaseCache(t *testing.T) {
	var calls int
	const secret = "fixture-private-token"
	body := `{"tag_name":"v1.10.0","published_at":"2026-01-01T00:00:00Z","body":"Notes fixture-private-token","html_url":"https://invalid.example"}`
	code := 200
	client := &http.Client{Transport: releaseTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.String() != "https://api.github.com/repos/benxh1024/self-open-ai-canvas/releases/latest" || r.Header.Get("Authorization") != "Bearer "+secret || r.Method != "GET" {
			t.Fatal("unexpected GitHub request")
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{"Location": {"https://invalid.example"}}}, nil
	})}
	var cache releaseCache
	ctx := context.Background()
	for _, refresh := range []bool{false, false, true} {
		release, checked, failure := cache.check(ctx, client, secret, refresh)
		if failure != "" || checked.IsZero() || release == nil || release.Tag != "v1.10.0" || release.Notes != "Notes [redacted]" {
			t.Fatal("expected a sanitized private release")
		}
	}
	if calls != 2 {
		t.Fatalf("expected initial and manual checks, got %d", calls)
	}
	cache.checkedAt = time.Now().Add(-7 * time.Hour)
	cache.check(ctx, client, secret, false)
	if calls != 3 {
		t.Fatal("expired release was not refreshed")
	}

	for _, tc := range []struct {
		code          int
		payload, want string
	}{
		{401, secret, "unauthorized"},
		{403, secret, "unauthorized"},
		{404, secret, "not_found"},
		{429, secret, "rate_limited"},
		{500, secret, "unavailable"},
		{302, secret, "unavailable"},
		{200, strings.Replace(body, "v1.10.0", "v1.10.0$(id)", 1), "invalid_release"},
		{200, strings.Replace(body, "{", `{"prerelease":true,`, 1), "invalid_release"},
		{200, strings.Replace(body, "{", `{"draft":true,`, 1), "invalid_release"},
		{200, strings.Repeat("x", (1<<20)+1), "invalid_release"},
	} {
		code, body = tc.code, tc.payload
		before := calls
		for _, force := range []bool{true, false} {
			release, _, failure := cache.check(ctx, client, secret, force)
			if release != nil || failure != tc.want {
				t.Fatalf("code %d: got %q want %q", code, failure, tc.want)
			}
		}
		if calls != before+1 {
			t.Fatal("unexpected retry or redirect")
		}
	}
}
