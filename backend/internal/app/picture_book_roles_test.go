package app

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"yingce/backend/internal/model"
)

func TestPictureBookRoles(t *testing.T) {
	s, db := pictureBookTestService(t)
	for _, id := range []string{"bear", "fox", "portrait"} {
		if err := db.Create(&model.Resource{ID: id, UserID: "owner", Kind: "image", MimeType: "image/png", Width: 1024, Height: 1024, Size: 100, Status: model.ResourceStatusReady}).Error; err != nil {
			t.Fatal(err)
		}
	}
	bear := RoleProfile{Name: "圆圆", Look: "绿色围巾", Style: "watercolor", Image: "resource:bear", Traits: "胆小", Relations: "栗栗的朋友"}
	fox := RoleProfile{Name: "栗栗", Look: "蓝色背带裤", Style: "watercolor", Image: "resource:fox"}
	if _, err := s.SavePictureBookRole("other", "", RoleSave{Profile: &bear}); err == nil {
		t.Fatal("foreign image accepted")
	}
	first, err := s.SavePictureBookRole("owner", "", RoleSave{Profile: &bear})
	if err != nil || first.Version != 1 {
		t.Fatal(first, err)
	}
	second, err := s.SavePictureBookRole("owner", "", RoleSave{Profile: &fox})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.PictureBookDraft("owner", first.ID); err == nil {
		t.Fatal("role visible as book")
	}
	if rows, e := s.UserAssetsByIDs("owner", []string{first.ID}); e != nil || len(rows) != 1 {
		t.Fatal("unified character missing from canvas", e)
	}
	if rows, e := s.UserAssetsByIDs("owner", []string{first.ProfileID}); e != nil || len(rows) != 0 {
		t.Fatal("private profile leaked", e)
	}
	if _, err = s.SavePictureBookRole("other", first.ID, RoleSave{Revision: first.Revision, Profile: &bear}); err == nil {
		t.Fatal("foreign edit")
	}
	idea := PictureBookIdea{Story: "一起看星星", Style: "watercolor", Count: 8, Characters: []roleSelection{first.roleSelection, second.roleSelection}, OnlySelected: true}
	if _, err = s.CreatePictureBook("other", idea); err == nil {
		t.Fatal("foreign selection")
	}
	draft, err := s.CreatePictureBook("owner", idea)
	if err != nil || draft.Idea.Nickname != "圆圆" || len(draft.Profiles) != 2 {
		t.Fatal(draft, err)
	}
	bear.Look = "黄色围巾"
	next, err := s.SavePictureBookRole("owner", first.ID, RoleSave{Profile: &bear, Revision: first.Revision})
	if err != nil || next.Version != 2 {
		t.Fatal(next, err)
	}
	if _, err = s.SavePictureBookRole("owner", first.ID, RoleSave{Profile: &bear, Revision: first.Revision}); err == nil {
		t.Fatal("stale edit")
	}
	if _, err = s.CreatePictureBook("owner", idea); err == nil {
		t.Fatal("stale selection")
	}
	_, d, err := s.bookForUser("owner", draft.ID)
	if err != nil || d.Profiles[0].Look != "绿色围巾" || !strings.Contains(d.rosterPrompt(), "栗栗的朋友") {
		t.Fatal("selection not frozen", err)
	}
	cards, err := s.PictureBookRoles("owner")
	if err != nil || len(cards) != 2 || len(cards[0].Books) != 1 || cards[0].Books[0].ID != draft.ID {
		t.Fatal(cards, err)
	}
	plan, err := s.planBookJob("owner", d, PictureBookAction{Action: "sample"})
	if err != nil {
		t.Fatal(err)
	}
	text, err := s.bookTextTask("owner", d, plan, 0)
	if err != nil || !strings.Contains(text.Prompt, "不得增加其他角色") {
		t.Fatal(text.Prompt, err)
	}
	raw := `{"title":"星星","character":"草地","props":[],"roles":[{"name":"圆圆","look":"红色"},{"name":"栗栗","look":"蓝色"}],"cover":"草地","coverCast":["圆圆","栗栗"],"pages":[` + strings.TrimSuffix(strings.Repeat(`{"text":"抬头","scene":"夜晚","cast":["圆圆","栗栗"]},{"text":"看星星","scene":"草地","cast":["栗栗"]},`, 4), ",") + "]}"
	if d.applyStory(strings.Replace(raw, `"roles":[`, `"roles":[{"name":"甲","look":"熊"},`, 1)) == nil {
		t.Fatal("unexpected cast")
	}
	if err = d.applyStory(raw); err != nil || d.Roles[0].Look != "绿色围巾" || d.Roles[1].Look != fox.Look {
		t.Fatal(d.Roles, err)
	}
	d.Job = plan
	for i := 1; i <= 2; i++ {
		d.Page = i
		req, err := s.bookImageTask("owner", d)
		if err != nil {
			t.Fatal(err)
		}
		images := req.Input["referenceImages"].([]any)
		refs := fmt.Sprint(images)
		if !strings.Contains(refs, "resource:fox") || (i == 1) != strings.Contains(refs, "resource:bear") {
			t.Fatal(i, refs)
		}
	}
	for _, action := range []string{"profile", "portrait"} {
		req := RoleAction{Action: action, Revision: next.Revision}
		q, e := s.ApplyRoleAction("owner", next.ID, req, true)
		if e != nil {
			t.Fatal(action, e)
		}
		if _, e = s.ApplyRoleAction("owner", next.ID, req, false); e == nil {
			t.Fatal("missing budget")
		}
		amount := q.(bookQuote).Amount
		req.MaxCost = &amount
		if _, e = s.ApplyRoleAction("owner", next.ID, req, false); e != nil {
			t.Fatal(e)
		}
		if _, e = s.ApplyRoleAction("owner", next.ID, req, false); e == nil {
			t.Fatal("duplicate job")
		}
		asset, _, e := s.roleForUser("owner", next.ID)
		if e != nil {
			t.Fatal(e)
		}
		if e = s.advanceBook(t.Context(), *asset); e != nil {
			t.Fatal(e)
		}
		asset, pending, e := s.roleForUser("owner", next.ID)
		if e != nil || pending.Job == nil {
			t.Fatal(e, pending.Error)
		}
		task, e := s.repo.TaskForUser("owner", pending.Job.TaskID)
		if e != nil || task.BillingOrderID == "" {
			t.Fatal(e)
		}
		result := `{"images":[{"resourceId":"portrait"}]}`
		if action == "profile" {
			data, _ := json.Marshal(map[string]string{"text": `{"look":"金黄色围巾","traits":"喜欢旅行"}`})
			result = string(data)
		} else if !strings.Contains(task.InputJSON, "resource:bear") {
			t.Fatal("no reference")
		}
		if e = db.Model(task).Updates(map[string]any{"status": model.TaskStatusSucceeded, "result_json": result}).Error; e != nil {
			t.Fatal(e)
		}
		if e = db.Model(&model.BillingOrder{}).Where("id = ?", task.BillingOrderID).Updates(map[string]any{"status": model.BillingStatusSettled, "actual_amount_microcredits": amount}).Error; e != nil {
			t.Fatal(e)
		}
		if e = s.advanceBook(t.Context(), *asset); e != nil {
			t.Fatal(e)
		}
		_, ready, e := s.roleForUser("owner", next.ID)
		if e != nil || ready.Suggestion == nil || *ready.Profile != next.Profile || ready.Version != next.Version || ready.Spent != next.Spent+amount {
			t.Fatal("unsafe candidate", e, ready)
		}
		if action == "portrait" && ready.Suggestion.Image != "resource:portrait" {
			t.Fatal("portrait missing")
		}
		next, e = s.SavePictureBookRole("owner", next.ID, RoleSave{Profile: ready.Suggestion, Revision: ready.Revision})
		if e != nil || next.Suggestion != nil || next.Version != ready.Version+1 {
			t.Fatal(next, e)
		}
	}
}
