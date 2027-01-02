package app

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
	"yingce/backend/internal/protocol"
)

func pictureBookTestService(t *testing.T) (*Service, *gorm.DB) {
	s, db := ecommerceStorageTestService(t)
	seedEcommerceLiveImageChannel(t, s, db)
	// 排序靠前的渠道能按 1:1 报价，但没有可执行的像素映射。
	var unmapped model.ChannelModel
	if err := db.First(&unmapped, "id = ?", "image-model").Error; err != nil {
		t.Fatal(err)
	}
	bad := model.ModelChannel{ID: "unmapped", SortOrder: -1, Scope: model.ChannelScopeSystem, Enabled: true, Name: "Unmapped", BaseURL: "https://127.0.0.1/v1", APIKey: "fixture-key", APIFormat: "openai"}
	if err := db.Create(&bad).Error; err != nil {
		t.Fatal(err)
	}
	unmapped.ID, unmapped.ChannelID = "unmapped-image", bad.ID
	if err := s.repo.SaveChannelModel(&unmapped); err != nil {
		t.Fatal(err)
	}
	profile := DefaultModelCapabilityConfigForModel(string(model.ChannelInterfaceOpenAIImage), "gpt-image-2")
	profile.Image.Parameters = []protocol.ImageParameter{{Name: "size", Label: "尺寸", Type: "string", Values: []any{"1024x1024"}, Default: "1024x1024", Binding: "aspectRatio", Encoding: "pixels"}}
	profile.Image.Size = ImageSizeConfig{Parameter: "size", Values: []string{"1024x1024"}, Default: "1024x1024", Presets: []ImageSizePreset{{Tier: "1k", Ratio: "1:1", Size: "1024x1024", Width: 1024, Height: 1024}}}
	projectImageParameters(profile.Image)
	if err := db.Model(&model.ChannelModel{}).Where("id = ?", "image-model").Update("capability_config_json", mustEncodeModelCapabilityConfig(t, profile)).Error; err != nil {
		t.Fatal(err)
	}
	seedEcommerceLiveTextChannel(t, s, db, "https://127.0.0.1/v1")
	for id, key := range map[string]string{"image-model": "gpt-image-2", "unmapped-image": "gpt-image-2", "agent-text-model": "gpt-4o-mini"} {
		tier := newSelectionPriceTier(newID(), "{}", key, "fixed_request")
		tier.ChannelModelID = id
		if err := db.Create(&tier).Error; err != nil {
			t.Fatal(err)
		}
	}
	return s, db
}
func TestPictureBookProduction(t *testing.T) {
	s, db := pictureBookTestService(t)
	book, err := s.CreatePictureBook("owner", PictureBookIdea{Story: "小恐龙上学", Style: "watercolor", Count: 8})
	if err != nil {
		t.Fatal(err)
	}
	action := func(name string, expectedImages, expectedChecks int) {
		t.Helper()
		req := PictureBookAction{Revision: book.Revision, Action: name}
		if name == "rewrite" {
			req.Page, req.Tone = 4, "short"
		}
		if name == "repair" {
			req.Page = 4
		}
		if name == "redraw" {
			req.Page = 3
			req.Text = "换回黄色雨靴"
		}
		value, err := s.ApplyPictureBookAction("owner", book.ID, req, true)
		if err != nil {
			options, rejected, modelErr := s.productionModelOptions("owner", "image", "1:1")
			t.Fatalf("%s: %v, image options=%d rejected=%v err=%v", name, err, len(options), rejected, modelErr)
		}
		quote := value.(bookQuote)
		if name == "repair" && quote.Amount != 20 {
			t.Fatal("wrong repair quote", quote)
		}
		if quote.Checks != expectedChecks {
			t.Fatal("wrong review count", quote)
		}
		if quote.Images != expectedImages {
			t.Fatalf("%s: quoted %d images, want %d", name, quote.Images, expectedImages)
		}
		wrong := quote.Amount + 1
		req.MaxCost = &wrong
		if _, err = s.ApplyPictureBookAction("owner", book.ID, req, false); err == nil {
			t.Fatal("accepted different charge")
		}
		req.MaxCost = &quote.Amount
		if _, err = s.ApplyPictureBookAction("owner", book.ID, req, false); err != nil {
			t.Fatal(err)
		}
		if _, err = s.ApplyPictureBookAction("owner", book.ID, req, false); err == nil {
			t.Fatal("duplicate accepted")
		}
	}
	invalidRecheck := false
	run := func(count int) {
		t.Helper()
		for i := 0; i < count; i++ {
			a, _, err := s.bookForUser("owner", book.ID)
			if err != nil {
				t.Fatal(err)
			}
			if err = s.advanceBook(t.Context(), *a); err != nil {
				t.Fatal(err)
			}
			a, d, err := s.bookForUser("owner", book.ID)
			if err != nil || d.Job == nil || d.Job.TaskID == "" {
				t.Fatalf("submission %d: %+v %v", i, d, err)
			}
			task, err := s.repo.TaskForUser("owner", d.Job.TaskID)
			if err != nil || task.BillingOrderID == "" {
				t.Fatal(task, err)
			}
			var result []byte
			if task.Type == "canvas_text" {
				var raw string
				switch d.Job.Action {
				case "sample":
					if d.Lead != nil && !strings.Contains(task.InputJSON, "同一角色的新故事") {
						t.Fatal("no lead prompt")
					}
					states := strings.TrimSuffix(strings.Repeat(`{"holder":"妈妈","state":"已带走","visible":false},`, 9), ",")
					raw = `{"title":"黄雨靴","character":"幼儿园","props":[{"name":"小红伞","states":[` + states + `]}],"roles":[{"name":"豆豆","look":"小恐龙穿黄雨靴"},{"name":"妈妈","look":"米色围巾"}],"coverCast":["豆豆","妈妈"],"cover":"幼儿园","pages":[` + strings.TrimSuffix(strings.Repeat(`{"text":"啪嗒","scene":"跳水坑","cast":["豆豆"]},{"text":"沙沙响","scene":"听雨声","cast":["豆豆"]},`, 4), ",") + "]}"
				case "rewrite":
					raw = `{"text":"沙沙"}`
				case "review", "repair":
					if !strings.Contains(task.InputJSON, "第8页 出场") || !strings.Contains(task.InputJSON, d.Pages[d.Page].Image) {
						t.Fatal("missing review image")
					}
					raw = `{"ok":true}`
					if d.Job.Action == "review" && d.Page == 4 {
						raw = `{"ok":false,"severity":"critical","issue":"妈妈提前出现","suggestion":"只画豆豆"}`
					}
					if d.Job.Action == "repair" && invalidRecheck {
						raw = `{"ok":false}`
					}
				}
				result, err = json.Marshal(map[string]string{"text": raw})
				if err != nil {
					t.Fatal(err)
				}
			} else {
				if !strings.Contains(task.InputJSON, "小红伞（完全不入画，妈妈持有，已带走）") {
					t.Fatal("missing prop visibility in drawing")
				}
				if d.Job.Action == "repair" && (d.Page != 4 || !strings.Contains(task.InputJSON, "只画豆豆")) {
					t.Fatal("repair did not use saved instruction")
				}
				if d.Job.Image.ChannelID != "image-channel" {
					t.Fatalf("unexpected channel %s", d.Job.Image.ChannelID)
				}
				if d.Page == 1 && d.Lead != nil && !strings.Contains(task.InputJSON, d.Lead.Image) {
					t.Fatal("no source image")
				}
				if d.Page != 1 && !strings.Contains(task.InputJSON, d.Pages[1].Image) {
					t.Fatal("missing sample reference")
				}
				id := newID()
				if err = db.Create(&model.Resource{ID: id, UserID: "owner", Kind: "image", MimeType: "image/png", Width: 1024, Height: 1024, Size: 100, Status: model.ResourceStatusReady}).Error; err != nil {
					t.Fatal(err)
				}
				result = []byte(fmt.Sprintf(`{"images":[{"resourceId":%q}]}`, id))
			}
			// 仅替代外部模型和结算回执，使用实际的准入、持久化和调度路径。
			if err = db.Model(task).Updates(map[string]any{"status": model.TaskStatusSucceeded, "result_json": string(result)}).Error; err != nil {
				t.Fatal(err)
			}
			if err = db.Model(&model.BillingOrder{}).Where("id = ?", task.BillingOrderID).Update("status", model.BillingStatusSettled).Error; err != nil {
				t.Fatal(err)
			}
			if err = s.advanceBook(t.Context(), *a); err != nil {
				t.Fatal(err)
			}
		}
		book, err = s.PictureBookDraft("owner", book.ID)
		if err != nil {
			t.Fatal(err)
		}
	}
	action("sample", 1, 0)
	run(2)
	if book.Stage != "sample" {
		t.Fatalf("%+v", book)
	}
	if _, err = s.ReadPictureBook("owner", book.ID, false); err == nil {
		t.Fatal("draft visible")
	}
	action("finish", 8, 0)
	run(2)
	progress, err := s.PictureBookList("owner", false, false)
	if err != nil || len(progress) != 1 || !progress[0].Busy || progress[0].Completed != 3 || progress[0].Revision != book.Revision {
		t.Fatal("inaccurate progress", progress, err)
	}
	if _, err = s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Action: "archive", Revision: book.Revision}, false); err == nil {
		t.Fatal("archived a running job")
	}
	if book.Work == nil || book.Work.Action != "finish" || book.Work.Done != 2 || book.Work.Total != 8 || progress[0].Work == nil || progress[0].Work.Done != 2 {
		t.Fatal("batch progress must exclude sample", book.Work, progress[0].Work)
	}
	cover, second := book.Pages[0].Image, book.Pages[2].Image
	asset, _, err := s.bookForUser("owner", book.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.advanceBook(t.Context(), *asset); err != nil {
		t.Fatal(err)
	}
	asset, pending, err := s.bookForUser("owner", book.ID)
	if err != nil || pending.Job == nil || pending.Page != 3 {
		t.Fatal(pending, err)
	}
	task, err := s.repo.TaskForUser("owner", pending.Job.TaskID)
	if err != nil {
		t.Fatal(err)
	}
	if err = db.Model(task).Update("status", model.TaskStatusFailed).Error; err != nil {
		t.Fatal(err)
	}
	setBill := func(status string) {
		t.Helper()
		if err := db.Model(&model.BillingOrder{}).Where("id = ?", task.BillingOrderID).Update("status", status).Error; err != nil {
			t.Fatal(err)
		}
		if err := s.advanceBook(t.Context(), *asset); err != nil {
			t.Fatal(err)
		}
	}
	setBill(string(model.BillingStatusUncertain))
	asset, pending, err = s.bookForUser("owner", book.ID)
	if err != nil || pending.Job == nil || pending.Job.TaskID != task.ID || pending.Error == "" {
		t.Fatal("lost task while waiting for billing", pending, err)
	}
	if _, err = s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Revision: pending.Revision, Action: "finish"}, true); err == nil {
		t.Fatal("allowed duplicate before settlement")
	}
	setBill(string(model.BillingStatusRefunded))
	book, err = s.PictureBookDraft("owner", book.ID)
	if err != nil || book.Stage != "failed" || book.Page != 3 || book.Pages[3].Image != "" {
		t.Fatal(book, err)
	}
	action("finish", 6, 0)
	resumed, e := s.PictureBookDraft("owner", book.ID)
	if e != nil || resumed.Work == nil || resumed.Work.Total != 6 || resumed.Work.Done != 0 || resumed.Work.RemainingSeconds != 0 {
		t.Fatal("retry estimate", e)
	}
	run(6)
	if book.Work != nil {
		t.Fatal("binding should not report drawing speed")
	}
	if cover == "" || second == "" || book.Pages[0].Image != cover || book.Pages[2].Image != second || book.Error != "" {
		t.Fatal("retry did not preserve completed pages", book)
	}
	assets, err := s.repo.RunningPictureBooks()
	if err != nil || len(assets) != 1 {
		t.Fatal(len(assets), err, book)
	}
	if err = s.advanceBook(t.Context(), assets[0]); err != nil {
		t.Fatal(err)
	}
	if err = s.advanceBook(t.Context(), assets[0]); err != nil {
		t.Fatal(err)
	}
	published, err := s.ReadPictureBook("owner", book.ID, false)
	if err != nil || published.Version != 1 || len(published.Pages) != 9 {
		t.Fatal(published, err)
	}
	if _, err = s.ReadPictureBook("other", book.ID, false); err == nil {
		t.Fatal("foreign access")
	}
	if _, err = s.PictureBookDraft("other", book.ID); err == nil {
		t.Fatal("foreign draft")
	}
	if err = s.repo.ReplaceAssets("owner", nil); err != nil {
		t.Fatal(err)
	}
	book, err = s.PictureBookDraft("owner", book.ID)
	if err != nil {
		t.Fatal(err)
	}
	position := PictureBookPosition{Version: 1, PageID: published.Pages[3].ID}
	if _, err = s.SavePictureBookPosition("other", book.ID, position); err == nil {
		t.Fatal("foreign progress")
	}
	for _, invalid := range []PictureBookPosition{{Version: 1, PageID: "missing"}, {Version: 1, PageID: position.PageID, Finished: true}} {
		if _, err = s.SavePictureBookPosition("owner", book.ID, invalid); err == nil {
			t.Fatal("invalid bookmark")
		}
	}
	if _, err = s.SavePictureBookPosition("owner", book.ID, position); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ReadPictureBook("owner", book.ID, true); err == nil {
		t.Fatal("family shelf default")
	}
	selected, err := s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Revision: book.Revision, Action: "select"}, false)
	if err != nil {
		t.Fatal(err)
	}
	book = selected.(*PictureBook)
	if !book.Family || book.Archived {
		t.Fatal("missing family selection")
	}
	family, err := s.PictureBookList("owner", false, true)
	if err != nil || len(family) != 1 || family[0].Progress.Page != 3 || !family[0].Family {
		t.Fatal(family, err)
	}
	if _, err = s.ReadPictureBook("owner", book.ID, true); err != nil {
		t.Fatal(err)
	}
	edited, err := s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Revision: book.Revision, Action: "edit", Page: 1, Text: "门口见"}, false)
	if err != nil {
		t.Fatal(err)
	}
	old, err := s.ReadPictureBook("owner", book.ID, false)
	if err != nil || old.Pages[1].Text != "啪嗒" {
		t.Fatal(old, err)
	}
	if _, err = s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Revision: edited.(*PictureBook).Revision, Action: "publish"}, false); err != nil {
		t.Fatal(err)
	}
	current, err := s.ReadPictureBook("owner", book.ID, false)
	if err != nil || current.Version != 2 || current.Pages[1].Text != "门口见" {
		t.Fatal(current, err)
	}
	if _, err = s.SavePictureBookPosition("owner", book.ID, position); err == nil {
		t.Fatal("outdated reading version")
	}
	if current.Progress == nil || current.Progress.PageID != position.PageID || current.Progress.Version != 1 {
		t.Fatal("lost previous progress")
	}
	if _, err = s.ReadPictureBook("owner", book.ID, true); err == nil {
		t.Fatal("shared unapproved new version")
	}
	if _, err = s.SavePictureBookPosition("owner", book.ID, PictureBookPosition{Version: 2, PageID: current.Pages[8].ID, Finished: true}); err != nil {
		t.Fatal(err)
	}
	cards, err := s.PictureBookList("owner", true, false)
	if err != nil || len(cards) != 1 || cards[0].Version != 2 || !cards[0].Progress.Finished {
		t.Fatal(cards, err)
	}
	req := PictureBookAction{Action: "favorite", Revision: cards[0].Revision}
	if _, err = s.ApplyPictureBookAction("other", book.ID, req, false); err == nil {
		t.Fatal("foreign favorite")
	}
	if _, err = s.ApplyPictureBookAction("owner", book.ID, req, true); err == nil {
		t.Fatal("offered paid favorite")
	}
	for i, action := range []string{"favorite", "archive", "unarchive", "unfavorite", "select", "unselect", "select", "archive", "unarchive"} {
		req.Action = action
		if _, err = s.ApplyPictureBookAction("owner", book.ID, req, false); err != nil {
			t.Fatal(err)
		}
		if _, err = s.ApplyPictureBookAction("owner", book.ID, req, false); err == nil {
			t.Fatal("accepted stale revision")
		}
		req.Revision++
		for _, shelf := range []bool{false, true} {
			list, err := s.PictureBookList("owner", shelf, false)
			if err != nil || len(list) != 1 || list[0].Favorite != (i < 3) || list[0].Archived != (i == 1 || i == 7) || list[0].Family != (i == 4 || i == 6) || list[0].Revision != req.Revision || list[0].Dirty || list[0].Completed != 9 || list[0].Version != 2 {
				t.Fatal(action, list, err)
			}
		}
	}
	book, err = s.PictureBookDraft("owner", book.ID)
	if err != nil {
		t.Fatal(err)
	}
	oldImage := book.Pages[3].Image
	action("redraw", 1, 0)
	run(1)
	if book.Pages[3].Image == oldImage || book.Pages[3].Previous != oldImage || book.Pages[1].Image != published.Pages[1].Image {
		t.Fatal("redraw changed wrong page")
	}
	restored, err := s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Action: "restore", Page: 3, Revision: book.Revision}, false)
	if err != nil || restored.(*PictureBook).Pages[3].Image != oldImage {
		t.Fatal("restore", err)
	}
	if all, err := s.UserAssetsByIDs("owner", []string{book.ID}); err != nil || len(all) != 0 {
		t.Fatal("book leaked into generic asset picker", err)
	}
	if _, err := s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Action: "edit", Revision: book.Revision, Page: 1, Text: "并发编辑"}, false); err == nil {
		t.Fatal("stale revision accepted")
	}
	book = restored.(*PictureBook)
	action("review", 0, 9)
	run(1)
	progress, err = s.PictureBookList("owner", false, false)
	if err != nil || len(progress) != 1 || progress[0].Stage != "checking" || progress[0].Completed != 1 {
		t.Fatal(progress, err)
	}
	run(8)
	if book.Stage != "ready" || book.Pages[4].Review == nil || book.Pages[4].Review.Issue != "妈妈提前出现" || book.Pages[5].Review == nil || book.Pages[5].Review.Issue != "" {
		t.Fatal("review results", book)
	}
	if _, err = s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Action: "repair", Revision: book.Revision, Page: 5}, true); err == nil {
		t.Fatal("clean page offered repair")
	}
	decision := func(action string) {
		t.Helper()
		dirty, spent := book.Dirty, book.Spent
		result, err := s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Action: action, Revision: book.Revision, Page: 4}, false)
		if err != nil {
			t.Fatal(err)
		}
		book = result.(*PictureBook)
		if book.Dirty != dirty || book.Spent != spent || book.Pages[4].Review.Kept != (action == "keep") {
			t.Fatal("decision changed book or lost result")
		}
	}
	decision("keep")
	if _, err = s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Action: "repair", Revision: book.Revision, Page: 4}, true); err == nil {
		t.Fatal("ignored issue offered repair")
	}
	decision("reopen")
	before := book.Pages[4].Image
	action("repair", 1, 1)
	run(1)
	if book.Stage != "checking" || book.Page != 4 || book.Pages[4].Review != nil || book.Pages[4].Previous != before || book.Pages[4].Image == before {
		t.Fatal("repair checkpoint", book)
	}
	run(1)
	if book.Stage != "ready" || !book.Dirty || book.Pages[4].Review == nil || book.Pages[4].Review.Issue != "" || book.Pages[3].Image != oldImage {
		t.Fatal("repair not isolated", book)
	}
	current, err = s.ReadPictureBook("owner", book.ID, false)
	if err != nil || current.Pages[4].Image != before || current.Version != 2 {
		t.Fatal("repair published without confirmation")
	}
	for _, tone := range []string{"bedtime", "interactive", "playful"} {
		request := PictureBookAction{Action: "rewrite", Tone: tone, Revision: book.Revision, Page: 4}
		q, e := s.ApplyPictureBookAction("owner", book.ID, request, true)
		if e != nil {
			t.Fatal(e)
		}
		cost := q.(bookQuote).Amount
		request.MaxCost = &cost
		if _, e = s.ApplyPictureBookAction("owner", book.ID, request, false); e != nil {
			t.Fatal(e)
		}
		run(1)
		dismissed, e := s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Action: "dismiss", Revision: book.Revision, Page: 4}, false)
		if e != nil {
			t.Fatal(e)
		}
		book = dismissed.(*PictureBook)
		if book.Pages[4].Proposal != "" || book.Pages[4].Text != "沙沙响" || book.Pages[4].Review == nil {
			t.Fatal("dismiss altered copy", tone)
		}
	}
	action("rewrite", 0, 0)
	run(1)
	if book.Pages[4].Text != "沙沙响" || book.Pages[4].Proposal != "沙沙" {
		t.Fatal("rewrite overwrote original", book)
	}
	accepted, err := s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Action: "accept", Page: 4, Revision: book.Revision}, false)
	if err != nil {
		t.Fatal(err)
	}
	book = accepted.(*PictureBook)
	if book.Pages[4].Text != "沙沙" || book.Pages[4].Proposal != "" || book.Pages[4].Review != nil || book.Pages[3].Review != nil || book.Pages[5].Review != nil || book.Pages[2].Review == nil {
		t.Fatal("review invalidation", book)
	}
	q, err := s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Action: "review", Revision: book.Revision}, true)
	if err != nil || q.(bookQuote).Checks != 3 {
		t.Fatal(q, err)
	}
	action("review", 0, 3)
	run(3)
	invalidRecheck = true
	action("repair", 1, 1)
	run(2)
	if book.Stage != "failed" || book.Pages[4].Review != nil || book.Pages[4].Previous == book.Pages[4].Image || book.Pages[4].Previous == "" {
		t.Fatal("lost new image or marked failed recheck as passed")
	}
	q, err = s.ApplyPictureBookAction("owner", book.ID, PictureBookAction{Action: "review", Revision: book.Revision}, true)
	if err != nil || q.(bookQuote).Checks != 1 || q.(bookQuote).Images != 0 || q.(bookQuote).Amount != 10 {
		t.Fatal("retry after recheck should only quote one check", q, err)
	}
	current, err = s.ReadPictureBook("owner", book.ID, false)
	if err != nil || current.Pages[4].Text != "沙沙响" || current.Version != 2 {
		t.Fatal("draft changes leaked", current, err)
	}
	sourceID := book.ID
	idea := PictureBookIdea{Story: "豆豆去看海", Count: 8, Style: "watercolor", Nickname: "豆豆", Series: &bookSeries{BookID: sourceID, Version: 2, Role: "豆豆"}}
	if _, err = s.CreatePictureBook("other", idea); err == nil {
		t.Fatal("foreign source")
	}
	idea.Series.Version = 1
	if _, err = s.CreatePictureBook("owner", idea); err == nil {
		t.Fatal("old source")
	}
	idea.Series.Version = 2
	imported, e := s.SavePictureBookRole("owner", "", RoleSave{Source: idea.Series})
	if e != nil || imported.Profile.Image != current.Pages[1].Image || imported.Profile.Name != "豆豆" {
		t.Fatal(imported, e)
	}
	if _, e = s.SavePictureBookRole("owner", "", RoleSave{Source: idea.Series}); e == nil {
		t.Fatal("duplicate character from same book")
	}
	if _, e = s.SavePictureBookRole("other", "", RoleSave{Source: idea.Series}); e == nil {
		t.Fatal("foreign character import")
	}
	book, err = s.CreatePictureBook("owner", idea)
	if err != nil || book.ID == sourceID {
		t.Fatal(book, err)
	}
	_, draft, err := s.bookForUser("owner", book.ID)
	if err != nil || draft.Lead.Image != current.Pages[1].Image || draft.Lead.Look != "小恐龙穿黄雨靴" {
		t.Fatal(draft, err)
	}
	action("sample", 1, 0)
	run(2)
	if book.Roles[0].Name != "豆豆" || book.Stage != "sample" {
		t.Fatal(book)
	}
}

func TestPictureBookCastAndProof(t *testing.T) {
	d := bookDocument{PictureBook: PictureBook{Idea: PictureBookIdea{Count: 2}}}
	raw := `{"title":"上学","character":"校园","props":[],"roles":[{"name":"豆豆","look":"黄靴子"},{"name":"妈妈","look":"围巾"}],"cover":"校门","coverCast":["豆豆"],"pages":[{"text":"走呀","scene":"告别","cast":["豆豆","妈妈"]},{"text":"走呀","scene":"玩水","cast":["豆豆"]}]}`
	for _, bad := range []string{strings.Replace(raw, `"cast":["豆豆"]`, `"cast":["陌生人"]`, 1), strings.Replace(raw, `"cast":["豆豆","妈妈"]`, `"cast":[]`, 1)} {
		if d.applyStory(bad) == nil {
			t.Fatal("invalid cast accepted")
		}
	}
	if err := d.applyStory(strings.Replace(raw, `"cast":["豆豆","妈妈"]`, `"cast":["妈妈"]`, 1)); err != nil || len(d.Pages[1].Cast) != 1 || d.Pages[1].Cast[0] != "妈妈" {
		t.Fatal("a later protagonist must not be forced into the opening", err)
	}
	if err := d.applyStory(raw); err != nil {
		t.Fatal(err)
	}
	guide := d.castGuide(d.Pages[2])
	if !strings.Contains(guide, "黄靴子") || !strings.Contains(guide, "不出镜：妈妈") || strings.Contains(guide, "围巾") {
		t.Fatal(guide)
	}
	for i := range d.Pages {
		d.Pages[i].Image = fmt.Sprint(i)
	}
	d.Job = &bookJob{Action: "finish"}
	d.nextBookStep()
	if d.Stage != "proof" || d.Pages[2].Notice == "" || d.Job != nil {
		t.Fatal(d)
	}
	d.Pages[2].Text = "水花"
	d.Job = &bookJob{Action: "finish", PauseBeforePublish: true}
	d.nextBookStep()
	if d.Stage != "proof" || d.Job != nil {
		t.Fatal("did not pause")
	}
	d.Job = &bookJob{Action: "review"}
	d.Page = 2
	if d.applyBookEditorial(`{}`) == nil || d.Pages[2].Review != nil {
		t.Fatal("invalid review marked clean")
	}
	d.Pages = append(d.Pages, bookPage{Cast: []string{"豆豆"}})
	d.Page = 3
	if got := d.bookReference(); got != "2" {
		t.Fatal("wrong cast selected", got)
	}
	d.Pages[2].Review = &bookReview{Issue: "多了角色"}
	if got := d.bookReference(); got != "1" {
		t.Fatal("used flagged page", got)
	}
	d.Pages[1].Proposal = "去幼儿园"
	d.invalidatePageText(2)
	if d.Pages[1].Proposal == "" {
		t.Fatal("lost adjacent suggestion")
	}
	d.Pages[1].Text = strings.Repeat("字", 61)
	if !d.checkCopy() || d.Pages[1].Notice == "" {
		t.Fatal("long page not marked")
	}
}

func TestPictureBookProgressEstimate(t *testing.T) {
	start := time.Now()
	job := &bookJob{Action: "review", Quote: bookQuote{Checks: 5}, Batch: &bookBatch{Started: start}}
	d := bookDocument{Job: job, PictureBook: PictureBook{Stage: "checking"}}
	if got := d.productionProgress(start); got.Total != 5 || got.Done != 0 || got.RemainingSeconds != 0 {
		t.Fatal(got)
	}
	job.Batch.Done = 2
	job.Batch.LastDone = start.Add(40 * time.Second)
	if got := d.productionProgress(start.Add(47 * time.Second)); got.RemainingSeconds != 53 || got.Done != 2 || got.Action != "review" {
		t.Fatal(got)
	}
	if got := d.productionProgress(start.Add(2 * time.Minute)); got.RemainingSeconds != 0 {
		t.Fatal("stale estimate", got)
	}
	d.Error = "等待结算"
	if d.productionProgress(start) != nil {
		t.Fatal("misleading estimate during settlement")
	}
	d.Error = ""
	d.Job = nil
	if d.productionProgress(start) != nil {
		t.Fatal("finished")
	}
}

func TestPictureBookOriginalPages(t *testing.T) {
	d := bookDocument{PictureBook: PictureBook{Idea: PictureBookIdea{Story: "小兔来了。\n一起躲雨吧！", Original: true, Count: 2}}}
	plan := `{"title":"躲雨","character":"院子","props":[],"roles":[{"name":"小兔","look":"白色长耳"}],"cover":"门口","coverCast":["小兔"],"pages":[{"text":"小兔来了。\n","scene":"敲门","cast":["小兔"]},{"text":"一起躲雨吧！","scene":"只见影子","cast":[]}]}`
	if err := d.applyStory(strings.Replace(plan, "来了", "走了", 1)); err == nil || len(d.Pages) != 0 {
		t.Fatal("accepted modified original")
	}
	if err := d.applyStory(plan); err != nil || d.Pages[1].Text+d.Pages[2].Text != d.Idea.Story {
		t.Fatal("lost line break", err)
	}
	if !strings.Contains(d.castGuide(d.Pages[2]), "不出镜：小兔") {
		t.Fatal("drew offscreen character")
	}
}

func TestPictureBookRejectsIncompleteAndAlteredOriginal(t *testing.T) {
	d := bookDocument{PictureBook: PictureBook{Idea: PictureBookIdea{Story: "原文", Original: true, Count: 8}}}
	for _, text := range []string{`{"unsafe":true}`, `{"title":"不完整"}`, `{"title":"书","character":"兔","props":[],"roles":[{"name":"小兔","look":"白兔"}],"coverCast":["小兔"],"cover":"封面","pages":[` + strings.TrimSuffix(strings.Repeat(`{"text":"改写","scene":"草地","cast":["小兔"]},`, 8), ",") + "]}"} {
		if err := d.applyStory(text); err == nil || len(d.Pages) != 0 {
			t.Fatal("invalid story accepted")
		}
	}
	if _, err := d.snapshot(); err == nil {
		t.Fatal("incomplete book published")
	}
}
