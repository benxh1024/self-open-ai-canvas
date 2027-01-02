package app

import (
	"strings"
	"testing"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func TestPictureBookRecovery(t *testing.T) {
	s, db := pictureBookTestService(t)
	b, err := s.CreatePictureBook("owner", PictureBookIdea{Story: "一粒种子", Count: 8, Style: "clay"})
	if err != nil {
		t.Fatal(err)
	}
	start := func() {
		t.Helper()
		r := PictureBookAction{Action: "sample", Revision: b.Revision}
		q, e := s.ApplyPictureBookAction("owner", b.ID, r, true)
		if e != nil {
			t.Fatal(e)
		}
		cost := q.(bookQuote).Amount
		r.MaxCost = &cost
		if _, e = s.ApplyPictureBookAction("owner", b.ID, r, false); e != nil {
			t.Fatal(e)
		}
	}
	setBalance := func(n int64) {
		t.Helper()
		if e := db.Model(&model.CreditAccount{}).Where("user_id = ?", "owner").Update("available_microcredits", n).Error; e != nil {
			t.Fatal(e)
		}
	}
	counts := func(n int64) {
		t.Helper()
		for _, m := range []any{&model.Task{}, &model.BillingOrder{}} {
			var count int64
			if e := db.Model(m).Count(&count).Error; e != nil || count != n {
				t.Fatalf("%T count=%d, want %d, err=%v", m, count, n, e)
			}
		}
	}
	start()
	setBalance(0)
	a, _, err := s.bookForUser("owner", b.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.advanceBook(t.Context(), *a); err != nil {
		t.Fatal(err)
	}
	b, err = s.PictureBookDraft("owner", b.ID)
	if err != nil || b.Stage != "failed" || !strings.Contains(b.Error, "积分") || b.Spent != 0 {
		t.Fatal(b, err)
	}
	counts(0)
	setBalance(1000000)
	start()
	a, _, err = s.bookForUser("owner", b.ID)
	if err != nil {
		t.Fatal(err)
	}
	other := &Service{repo: repository.New(db), dataDir: s.dataDir, coordinator: s.coordinator}
	if db.Dialector.Name() == "postgres" {
		result := make(chan error, 2)
		for _, worker := range []*Service{s, other} {
			go func() { result <- worker.advanceBook(t.Context(), *a) }()
		}
		for range 2 {
			if e := <-result; e != nil {
				t.Error(e)
			}
		}
	} else {
		for _, worker := range []*Service{s, other} {
			if err = worker.advanceBook(t.Context(), *a); err != nil {
				t.Fatal(err)
			}
		}
	}
	counts(1)
	saved, d, err := other.bookForUser("owner", b.ID)
	if err != nil || d.Job == nil || d.Job.TaskID == "" {
		t.Fatal("lost job", err)
	}
	if err = other.advanceBook(t.Context(), *saved); err != nil {
		t.Fatal(err)
	}
	_, again, err := s.bookForUser("owner", b.ID)
	if err != nil || again.Job == nil || again.Job.TaskID != d.Job.TaskID || again.Spent != 0 {
		t.Fatal("in-flight task changed", err)
	}
	counts(1)
}
