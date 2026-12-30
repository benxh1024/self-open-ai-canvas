package main

import (
	"strings"
	"testing"

	"yingce/backend/internal/database"
)

func TestMigrationRequiresExternalPostgres(t *testing.T) {
	t.Setenv("CANVAS_BACKEND_DATA_DIR", t.TempDir())
	t.Setenv("DATABASE_URL", "")
	for _, driver := range []string{"", "postgres", "postgresql", "sqlite"} {
		t.Run("driver="+driver, func(t *testing.T) {
			t.Setenv("CANVAS_DATABASE_DRIVER", driver)
			want := "DATABASE_URL"
			if driver == "sqlite" {
				want = "CANVAS_DATABASE_DRIVER"
			}
			if _, err := database.OpenPostgresFromEnv(); err == nil || !strings.Contains(err.Error(), want) {
				t.Fatalf("expected error mentioning %s, got %v", want, err)
			}
		})
	}
}
