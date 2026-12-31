package handler

import (
	"net/http"
	"strings"
	"testing"

	"yingce/backend/internal/model"
)

func TestAdminVersionAuthorizationAndLocalStatus(t *testing.T) {
	t.Setenv("CANVAS_GITHUB_RELEASE_TOKEN", "")
	router, db, cookie := profileHandlerFixture(t)
	RegisterAdminVersionRoutes(router.Group("/api"), runtimeService)
	routes := map[string]string{"GET": "/api/admin/version", "POST": "/api/admin/version/check"}
	for method, path := range routes {
		if got := profileRequest(router, method, path, "", ""); got.Code != http.StatusUnauthorized {
			t.Fatalf("%s anonymous status=%d", path, got.Code)
		}
		if got := profileRequest(router, method, path, "", cookie); got.Code != http.StatusForbidden {
			t.Fatalf("%s non-admin status=%d", path, got.Code)
		}
	}
	if err := db.Model(&model.User{}).Where("id = ?", "profile-user").Update("role", model.UserRoleAdmin).Error; err != nil {
		t.Fatal(err)
	}
	for method, path := range routes {
		got := profileRequest(router, method, path, "", cookie)
		if got.Code != 200 || !strings.Contains(got.Body.String(), `"status":"unconfigured"`) || !strings.Contains(got.Body.String(), `"ready":true`) || !strings.Contains(got.Body.String(), `"build":`) || got.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("%s unexpected version response %d %s", path, got.Code, got.Body.String())
		}
	}
}
