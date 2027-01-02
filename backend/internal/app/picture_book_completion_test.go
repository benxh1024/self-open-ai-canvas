package app

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"yingce/backend/internal/model"
)

func TestPictureBookCompletion(t *testing.T) {
	t.Setenv(whisperLangEnv, "")
	s, db := pictureBookTestService(t)
	t.Setenv("AI_MODE", "live")
	const owner = "owner"
	m := model.ChannelModel{ID: "speech", ChannelID: "agent-text-channel", ModelKey: "tts-1", ProviderModelKey: "tts-1", Capability: "audio", Protocol: model.ChannelInterfaceOpenAIAudio, Enabled: true, PriceConfigured: true}
	if err := s.repo.SaveChannelModel(&m); err != nil {
		t.Fatal(err)
	}
	tier := newSelectionPriceTier(newID(), "{}", m.ModelKey, "fixed_request")
	tier.ChannelModelID = m.ID
	if err := db.Create(&tier).Error; err != nil {
		t.Fatal(err)
	}
	voices, err := s.PictureBookNarrators(owner, false)
	if err != nil || len(voices) < 2 {
		t.Fatal(err)
	}
	for _, mode := range []string{"single", "solo", "cast", "issue", "read"} {
		t.Run(mode, func(t *testing.T) {
			b, err := s.CreatePictureBook(owner, PictureBookIdea{Story: "小熊看海", Style: "clay", Count: 8})
			if err != nil {
				t.Fatal(err)
			}
			a, d, err := s.bookForUser(owner, b.ID)
			if err != nil {
				t.Fatal(err)
			}
			d.Title, d.Stage = "小熊看海", "sample"
			d.Roles = []bookRole{{"小熊", "棕色"}}
			opt := &bookProduction{Mode: "single", Style: newBookReadingStyle(), NarratorID: voices[0].ID, Review: mode != "cast"}
			script := &bookDialogue{Voices: []string{voices[0].ID, voices[1].ID}}
			for i := 0; i <= 8; i++ {
				p := bookPage{ID: newID(), Scene: "海边", Cast: []string{"小熊"}}
				if i != 0 {
					p.Text = fmt.Sprintf("第%d天", i)
				}
				if i == 1 {
					p.Text = "小熊说：“你好！”"
				}
				if i != 0 {
					id := newID()
					if err = db.Create(&model.Resource{ID: id, UserID: owner, Kind: "image", MimeType: "image/png", Width: 1024, Height: 1024, Status: model.ResourceStatusReady}).Error; err != nil {
						t.Fatal(err)
					}
					p.Image = "resource:" + id
				}
				d.Pages = append(d.Pages, p)
				lines := []bookLine{{End: len([]rune(d.speechText(i)))}}
				if i == 1 {
					lines = []bookLine{{End: 4}, {End: 9, Speaker: 1}}
				}
				script.Pages = append(script.Pages, lines)
			}
			if err = s.commitBook(a, d, bookWrite{}); err != nil {
				t.Fatal(err)
			}
			req := PictureBookAction{Action: "finish", Revision: d.Revision, Production: opt}
			if mode == "cast" {
				opt.Mode, opt.Dialogue, opt.Audition = "cast", script, true
				script.Pages[1][1].Speaker = -1
				if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
					t.Fatal("unassigned speech")
				}
				script.Pages[1][1].Speaker = 1
			} else if mode == "solo" {
				script.Solo = true
				script.Voices = script.Voices[:1]
				opt.Dialogue = script
				if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
					t.Fatal("solo cannot speak as role")
				}
				script.Pages[1][1].Speaker = 0
			} else if mode == "read" {
				opt.Mode = "read"
				if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
					t.Fatal("charged read mode")
				}
				opt.Style, opt.NarratorID = nil, ""
			}
			out, err := s.ApplyPictureBookAction(owner, b.ID, req, true)
			if err != nil {
				t.Fatal(err)
			}
			q := out.(bookQuote)
			if mode == "solo" && (q.AudioSegments != 10 || q.AudioAmount != 100) {
				t.Fatal("wrong solo quote", q)
			}
			if q.Images != 1 || q.Amount != 10+q.AudioAmount+q.ReviewAmount || mode != "cast" && (q.Checks != 9 || q.ReviewAmount != 90) || mode == "single" && q.AudioAmount != 90 || mode == "read" && q.AudioAmount != 0 || mode == "cast" && (q.AudioAmount != 20 || q.AuditionPage != 1 || q.Remaining != 80 || q.AudioSegments != 2) {
				t.Fatal(q)
			}
			wrong := q.Amount - 1
			req.MaxCost = &wrong
			if _, err = s.ApplyPictureBookAction(owner, b.ID, req, false); err == nil {
				t.Fatal("accepted stale quote")
			}
			req.MaxCost = &q.Amount
			if _, err = s.ApplyPictureBookAction(owner, b.ID, req, false); err != nil {
				t.Fatal(err)
			}
			count := 0
			for i := 0; i < 24; i++ {
				a, d, err = s.bookForUser(owner, b.ID)
				if err != nil {
					t.Fatal(err)
				}
				if d.Job == nil {
					break
				}
				if d.Stage == "binding" {
					if err = s.advanceBook(t.Context(), *a); err != nil {
						t.Fatal(err)
					}
					continue
				}
				work := d.productionProgress(a.UpdatedAt)
				if work == nil || !work.Combined || work.Done != i || work.Total != q.Images+q.Checks+max(q.AudioPages, q.AudioSegments) {
					t.Fatal("progress", i, work)
				}
				if err = s.advanceBook(t.Context(), *a); err != nil {
					t.Fatal(err)
				}
				a, d, err = s.bookForUser(owner, b.ID)
				if err != nil || d.Job == nil {
					t.Fatal(d.Error, err)
				}
				task, err := s.repo.TaskForUser(owner, d.Job.TaskID)
				if err != nil {
					t.Fatal(err)
				}
				var result any
				switch d.Stage {
				case "drawing", "narrating":
					id := newID()
					kind, mime := "image", "image/png"
					result = map[string]any{"images": []any{map[string]string{"resourceId": id}}}
					if d.Stage == "narrating" {
						if mode == "issue" || mode == "read" || mode == "cast" && d.Page != 1 {
							t.Fatal("unauthorized speech")
						}
						if mode == "cast" && count == 1 && (!strings.Contains(task.InputJSON, "alloy") || task.Prompt != "你好！") {
							t.Fatal("wrong role")
						}
						if mode == "solo" && (task.Prompt != bookSynthesisText(d.lineText(d.Page, d.Job.Speech.Steps[0].Line)) || !strings.Contains(task.InputJSON, "nova")) {
							t.Fatal("wrong single speaker text")
						}
						if mode == "single" && task.Prompt != d.speechText(d.Page) {
							t.Fatal("split single")
						}
						count++
						kind, mime = "audio", "audio/mpeg"
						result = map[string]any{"audio": map[string]string{"storageKey": "resource:" + id}}
					}
					if err = db.Create(&model.Resource{ID: id, UserID: owner, Kind: kind, MimeType: mime, Status: model.ResourceStatusReady}).Error; err != nil {
						t.Fatal(err)
					}
				case "checking":
					if !strings.Contains(task.InputJSON, d.Pages[d.Page].Image) {
						t.Fatal("wrong image for review")
					}
					raw := `{"ok":true}`
					if mode == "issue" && d.Page == 2 {
						raw = `{"ok":false,"severity":"major","issue":"道具错了","suggestion":"换成红伞"}`
					}
					result = map[string]string{"text": raw}
				default:
					t.Fatal(d.Stage)
				}
				raw, err := json.Marshal(result)
				if err != nil {
					t.Fatal(err)
				}
				if err = db.Model(task).Updates(map[string]any{"status": model.TaskStatusSucceeded, "result_json": string(raw)}).Error; err != nil {
					t.Fatal(err)
				}
				if err = db.Model(&model.BillingOrder{}).Where("id=?", task.BillingOrderID).Update("status", model.BillingStatusSettled).Error; err != nil {
					t.Fatal(err)
				}
				if err = s.advanceBook(t.Context(), *a); err != nil {
					t.Fatal(err)
				}
			}
			if d.Error != "" || d.Job != nil || mode == "cast" && (count != 2 || d.Stage != "proof" || d.Version != 0) || mode == "issue" && (count != 0 || d.Stage != "proof" || d.PlannedNarrator == "") || mode == "solo" && (count != 10 || len(d.Narration.Parts[d.Pages[1].ID]) != 2 || d.Stage != "proof") || mode == "single" && (count != 9 || d.Version != 0 || d.Stage != "proof" || !d.narrationComplete()) || mode == "read" && (count != 0 || d.Version != 1) {
				t.Fatal(d.Stage, d.Error, count, d.Version)
			}
		})
	}
}
