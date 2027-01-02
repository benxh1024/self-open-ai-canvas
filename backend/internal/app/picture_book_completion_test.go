package app

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"yingce/backend/internal/model"
	"yingce/backend/internal/protocol"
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
	for _, mode := range []string{"single", "solo", "cast", "issue", "read", "voiceSample", "cover"} {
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
				if i == 1 || i != 0 && mode != "voiceSample" {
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
			if mode == "cover" {
				req.Production = nil
				req.CoverOnly = true
				profile := DefaultModelCapabilityConfigForModel(string(model.ChannelInterfaceOpenAIImage), "gpt-image-2")
				profile.Image.Parameters = []protocol.ImageParameter{{Name: "size", Label: "尺寸", Type: "string", Values: []any{"1:1", "1024x1024", "2048x2048"}, Default: "1:1", Binding: "aspectRatio", Encoding: "pixels"}}
				profile.Image.Size = ImageSizeConfig{Parameter: "aspect_ratio", Default: "1:1", Values: []string{"1:1", "1024x1024", "2048x2048"}}
				projectImageParameters(profile.Image)
				if err := db.Model(&model.ChannelModel{}).Where("id = ?", "unmapped-image").Update("capability_config_json", mustEncodeModelCapabilityConfig(t, profile)).Error; err != nil {
					t.Fatal(err)
				}
				req.ImageRoute = "channel:unmapped:gpt-image-2"
				if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil || !strings.Contains(e.Error(), "缺少像素尺寸换算表") {
					t.Fatal("must reject a missing table", e)
				}
				// 两组有效预设但未开放分辨率选择，也未指定默认档位。
				profile.Image.Size.Presets = []ImageSizePreset{
					{Tier: "1k", Ratio: "1:1", Size: "1024x1024", Width: 1024, Height: 1024},
					{Tier: "2k", Ratio: "1:1", Size: "2048x2048", Width: 2048, Height: 2048},
				}
				if err := db.Model(&model.ChannelModel{}).Where("id = ?", "unmapped-image").Update("capability_config_json", mustEncodeModelCapabilityConfig(t, profile)).Error; err != nil {
					t.Fatal(err)
				}
				req.ImageRoute = "unknown"
				if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
					t.Fatal("unavailable channel silently replaced")
				}
				req.ImageRoute = ""
				first, e := s.ApplyPictureBookAction(owner, b.ID, req, true)
				if e != nil {
					t.Fatal(e)
				}
				price := first.(bookQuote)
				if price.Images != 1 || price.Amount != 10 || price.ImageRoute == "" || len(price.ImageRoutes) < 2 {
					t.Fatal("bad cover quote", price)
				}
				req.ImageRoute = "channel:unmapped:gpt-image-2"
				if price.ImageRoute == req.ImageRoute {
					t.Fatal("manual-only channel selected automatically")
				}
				req.Production = opt
				if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
					t.Fatal("cover allowed audio")
				}
				req.Production = nil
			} else if mode == "voiceSample" {
				req.Action = "voiceSample"
				opt.Mode, opt.Audition, opt.Review = "cast", true, false
				partial := *script
				partial.Pages = append(append([][]bookLine{}, script.Pages[:2]...), make([][]bookLine, 7)...)
				opt.Dialogue = &partial
				if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
					t.Fatal("accepted cover audition")
				}
				req.Page = 1
				d.Pages[1].Wordless = true
				if _, e := s.planBookJob(owner, d, req); e == nil {
					t.Fatal("accepted wordless page")
				}
				d.Pages[1].Wordless = false
				opt.Review = true
				if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
					t.Fatal("accepted image review")
				}
				opt.Review = false
			} else if mode == "cast" {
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
			if mode == "voiceSample" {
				if q.Images != 0 || q.AudioPages != 1 || q.Amount != 20 || q.AudioAmount != 20 || q.AuditionPage != 1 || len(q.SpeechLines) != 2 || q.SpeechLines[1].Text != "你好！" {
					t.Fatal("sample quote", q)
				}
				_, unchanged, e := s.bookForUser(owner, b.ID)
				if e != nil || unchanged.Dialogue != nil || unchanged.Job != nil || unchanged.Revision != req.Revision {
					t.Fatal("quote changed draft", e)
				}
			} else if mode == "cover" {
				if q.Images != 1 || q.AudioPages != 0 || q.Checks != 0 || q.ImageRoute != req.ImageRoute || q.ImagePixels != "1024x1024" {
					t.Fatal(q)
				}
			} else if q.Images != 1 || q.Amount != 10+q.AudioAmount+q.ReviewAmount || mode != "cast" && (q.Checks != 9 || q.ReviewAmount != 90) || mode == "single" && q.AudioAmount != 90 || mode == "read" && q.AudioAmount != 0 || mode == "cast" && (q.AudioAmount != 20 || q.AuditionPage != 1 || q.Remaining != 80 || q.AudioSegments != 2) {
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
				if work == nil || work.Combined != (mode != "voiceSample" && mode != "cover") || work.Done != i || work.Total != q.Images+q.Checks+max(q.AudioPages, q.AudioSegments) {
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
				if mode == "cover" && !strings.Contains(task.InputJSON, "1024x1024") {
					t.Fatal("task missing quoted square size")
				}
				var result any
				switch d.Stage {
				case "drawing", "narrating":
					id := newID()
					kind, mime := "image", "image/png"
					result = map[string]any{"images": []any{map[string]string{"resourceId": id}}}
					if d.Stage == "narrating" {
						if mode == "issue" || mode == "read" || (mode == "cast" || mode == "voiceSample") && d.Page != 1 {
							t.Fatal("unauthorized speech")
						}
						if (mode == "cast" || mode == "voiceSample") && count == 1 && (!strings.Contains(task.InputJSON, "alloy") || task.Prompt != "你好！") {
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
				if err = db.Model(&model.BillingOrder{}).Where("id=?", task.BillingOrderID).Updates(map[string]any{"status": model.BillingStatusSettled, "actual_amount_microcredits": 10}).Error; err != nil {
					t.Fatal(err)
				}
				if err = s.advanceBook(t.Context(), *a); err != nil {
					t.Fatal(err)
				}
			}
			if mode == "cover" {
				if d.Version != 0 || d.Stage != "proof" || d.Pages[0].Image == "" || d.ImageRoute != req.ImageRoute || d.Spent != 10 {
					t.Fatal("cover should stop before publishing", d.Stage, d.Error, d.Spent)
				}
				d.Pages[2].Review = &bookReview{Issue: "道具错了", Suggestion: "移除多余的车"}
				if err := s.commitBook(a, d, bookWrite{}); err != nil {
					t.Fatal(err)
				}
				repair := PictureBookAction{Action: "repair", Page: 2, Revision: d.Revision, ImageRoute: "channel:image-channel:gpt-image-2"}
				if _, err := s.ApplyPictureBookAction(owner, b.ID, repair, true); err == nil {
					t.Fatal("repair accepted an unrelated route")
				}
				repair.ImageRoute = d.ImageRoute
				price, err := s.ApplyPictureBookAction(owner, b.ID, repair, true)
				if err != nil {
					t.Fatal(err)
				}
				r := price.(bookQuote)
				if r.ImageRoute != d.ImageRoute || r.ImagePixels != "1024x1024" || r.Images != 1 || r.Checks != 1 || r.Amount != 20 {
					t.Fatal("wrong repair route or price", r)
				}
				return
			}
			if mode == "voiceSample" {
				if d.Stage != "sample" || d.Job != nil || d.Version != 0 || count != 2 || !d.Narration.hasPage(d.Pages[1].ID) {
					t.Fatal("unexpected follow-up", d.Stage, d.Error, count)
				}
				line := 1
				redo := PictureBookAction{Action: "narratePage", Revision: d.Revision, Page: 1, Line: &line, Multi: true, NarratorID: voices[0].ID}
				price, e := s.ApplyPictureBookAction(owner, b.ID, redo, true)
				if e != nil {
					t.Fatal(e)
				}
				single := price.(bookQuote)
				if single.Amount != 10 || len(single.SpeechLines) != 1 || single.SpeechLines[0].Line != 1 || single.SpeechLines[0].Text != "你好！" {
					t.Fatal("wrong sample line", single)
				}
				redo.EmphasizeEnding = true
				if _, e = s.ApplyPictureBookAction(owner, b.ID, redo, true); e == nil {
					t.Fatal("expected rejection for non-period")
				}
				line = 0
				emph, e := s.ApplyPictureBookAction(owner, b.ID, redo, true)
				if e != nil || emph.(bookQuote).SpeechLines[0].Text != "小熊说！" {
					t.Fatal("wrong emphasized prompt", e, emph)
				}
				again, e := s.ApplyPictureBookAction(owner, b.ID, PictureBookAction{Action: "narratePage", Revision: d.Revision, Page: 1, Line: &line, Multi: true, NarratorID: voices[0].ID}, true)
				if e != nil || again.(bookQuote).SpeechLines[0].Text != "小熊说。" {
					t.Fatal("emphasis changed draft", e, again)
				}
				line = 1
				redo.EmphasizeEnding = false
				redo.Page = 2
				if _, e = s.ApplyPictureBookAction(owner, b.ID, redo, true); e == nil {
					t.Fatal("early second page")
				}
				redo.Page = 1
				redo.NarratorID = voices[1].ID
				if _, e = s.ApplyPictureBookAction(owner, b.ID, redo, true); e == nil {
					t.Fatal("sample voice switch")
				}
				redo.NarratorID, redo.Line = voices[0].ID, nil
				if _, e = s.ApplyPictureBookAction(owner, b.ID, redo, true); e == nil {
					t.Fatal("whole page bypass")
				}
				req = PictureBookAction{Action: "finish", Revision: d.Revision, Production: opt, PauseBeforePublish: true}
				opt.Dialogue = script
				if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
					t.Fatal("duplicate audition")
				}
				opt.Audition = false
				script.Pages[1][1].Speaker = 0
				if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
					t.Fatal("different speaker")
				}
				script.Pages[1][1].Speaker = 1
				out, e = s.ApplyPictureBookAction(owner, b.ID, req, true)
				if e != nil {
					t.Fatal(e)
				}
				follow := out.(bookQuote)
				if follow.Images != 8 || follow.AudioPages != 8 || follow.AudioAmount != 80 || follow.Amount != 160 {
					t.Fatal("duplicate charge", follow)
				}
				req.MaxCost = &follow.Amount
				if _, e = s.ApplyPictureBookAction(owner, b.ID, req, false); e != nil {
					t.Fatal(e)
				}
				_, next, e := s.bookForUser(owner, b.ID)
				if e != nil || next.Job.Next == nil || !next.Narration.hasPage(d.Pages[1].ID) {
					t.Fatal("missing recording", e)
				}
				for _, step := range next.Job.Next.Speech.Steps {
					if step.Page == 1 {
						t.Fatal("repeated sample")
					}
				}
				return
			}
			if d.Error != "" || d.Job != nil || mode == "cast" && (count != 2 || d.Stage != "proof" || d.Version != 0) || mode == "issue" && (count != 0 || d.Stage != "proof" || d.PlannedNarrator == "") || mode == "solo" && (count != 10 || len(d.Narration.Parts[d.Pages[1].ID]) != 2 || d.Stage != "proof") || mode == "single" && (count != 9 || d.Version != 0 || d.Stage != "proof" || !d.narrationComplete()) || mode == "read" && (count != 0 || d.Version != 1) {
				t.Fatal(d.Stage, d.Error, count, d.Version)
			}
		})
	}
}
