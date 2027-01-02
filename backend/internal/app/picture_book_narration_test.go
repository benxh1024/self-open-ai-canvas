package app

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"yingce/backend/internal/platform"

	"yingce/backend/internal/model"
)

func TestPictureBookDoubaoVoices(t *testing.T) {
	voices := bookSystemVoices(model.ChannelInterfaceDoubaoStreamingTTS)
	seen := make(map[string]bool)
	for _, v := range voices {
		if !strings.HasSuffix(v[0], "_uranus_bigtts") || seen[v[0]] {
			t.Fatalf("expected distinct Doubao 2.0 voices, got %v", voices)
		}
		seen[v[0]] = true
	}
	if len(seen) < 3 {
		t.Fatal("expected a narrator and two distinct character voices")
	}
}

func TestPictureBookDeleteLine(t *testing.T) {
	d := &bookDocument{}
	d.Pages = []bookPage{{}, {ID: "p", Text: "🐻喊：好好"}}
	d.Dialogue = &bookDialogue{Pages: [][]bookLine{nil, {{End: 3}, {End: 4, Speaker: 1, PauseMs: 200}, {End: 5, Speaker: 2, PauseMs: 400}}}}
	d.Narration = &bookNarration{Parts: map[string][]bookAudio{"p": {{StorageKey: "a"}, {StorageKey: "b"}, {StorageKey: "c", StartMs: 600}}}}
	if d.retainOtherLines(1, "🐻喊：好") || d.retainOtherLines(1, "喊：好好") {
		t.Fatal("ambiguous deletion or partial change retained audio")
	}
	if !d.retainOtherLines(1, "好好") || !slices.Equal(d.Dialogue.Pages[1], []bookLine{{End: 1, Speaker: 1}, {End: 2, Speaker: 2, PauseMs: 400}}) {
		t.Fatal("leading deletion must reset initial pause", d.Dialogue.Pages[1])
	}
	if !slices.Equal(d.Narration.Parts["p"], []bookAudio{{StorageKey: "b"}, {StorageKey: "c", StartMs: 600}}) {
		t.Fatal("lost recording or playback offset")
	}
}

func TestPictureBookDeleteMissingLastLine(t *testing.T) {
	d := &bookDocument{}
	d.Pages = []bookPage{{Image: "cover"}, {ID: "p", Image: "image", Text: "嘀嘀！开到木架，沙沙声。"}}
	d.Stage, d.Error, d.Page = "failed", "配音未完成", 1
	d.Dialogue = &bookDialogue{Solo: true, Pages: [][]bookLine{nil, {{End: 3}, {End: 8}, {End: 12}}}}
	d.Narration = &bookNarration{Parts: map[string][]bookAudio{"p": {{StorageKey: "a"}, {StorageKey: "b", StartMs: 920, SynthesisRate: 115}, {}}}}
	if d.retainOtherLines(1, "嘀嘀！开到木架！") || d.retainOtherLines(1, "嘀嘀！开上木架。") || d.retainOtherLines(1, "开到木架，沙沙声。") {
		t.Fatal("kept changed text or incomplete audio")
	}
	before := bookSynthesisText(d.lineText(1, 1))
	if !d.retainOtherLines(1, "嘀嘀！开到木架。") {
		t.Fatal("missing final line should be removable")
	}
	d.Pages[1].Text = "嘀嘀！开到木架。"
	if d.Stage != "proof" || d.Error != "" {
		t.Fatal("stale failure after removing unrecorded segment")
	}
	if before != bookSynthesisText(d.lineText(1, 1)) || !d.Narration.hasPage("p") || !slices.Equal(d.Narration.Parts["p"], []bookAudio{{StorageKey: "a"}, {StorageKey: "b", StartMs: 920, SynthesisRate: 115}}) {
		t.Fatal("saved recording or synthesis text changed")
	}
}

func TestPictureBookNarration(t *testing.T) {
	t.Setenv(whisperLangEnv, "")
	s, db := pictureBookTestService(t)
	const owner = "owner"
	t.Setenv("AI_MODE", "live")
	if s.coordinator == nil {
		s.coordinator = platform.NewCoordinatorWithRedis(nil, t.Name())
	}
	var seconds atomic.Int32
	seconds.Store(3)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Input, Voice, Model string
			Speed               float64
		}
		if r.URL.Path != "/v1/audio/speech" || json.NewDecoder(r.Body).Decode(&body) != nil || body.Input == "" || (body.Voice != "nova" && body.Voice != "alloy" && body.Voice != "echo") || body.Model != "tts-1" || body.Speed <= 0 {
			t.Errorf("unexpected synthesis request %s", r.URL.Path)
			w.WriteHeader(400)
			return
		}
		w.Header().Set("Content-Type", "audio/wav")
		_, _ = w.Write(voiceTestWAV(int(seconds.Load())))
	}))
	defer upstream.Close()
	if e := db.Model(&model.ModelChannel{}).Where("id=?", "agent-text-channel").Update("base_url", upstream.URL+"/v1").Error; e != nil {
		t.Fatal(e)
	}
	voices, err := s.PictureBookNarrators(owner, false)
	if err != nil || len(voices) != 0 {
		t.Fatal(voices, err)
	}
	m := model.ChannelModel{ID: "speak", ChannelID: "agent-text-channel", ModelKey: "tts-1", ProviderModelKey: "tts-1", Capability: "audio", Protocol: model.ChannelInterfaceOpenAIAudio, Enabled: true, PriceConfigured: true}
	if err = s.repo.SaveChannelModel(&m); err != nil {
		t.Fatal(err)
	}
	tier := newSelectionPriceTier(newID(), "{}", m.ModelKey, "fixed_request")
	tier.ChannelModelID = m.ID
	if err = db.Create(&tier).Error; err != nil {
		t.Fatal(err)
	}
	voices, err = s.PictureBookNarrators(owner, false)
	if err != nil || len(voices) < 2 {
		t.Fatal(voices, err)
	}
	b, err := s.CreatePictureBook(owner, PictureBookIdea{Story: "看海", Count: 8, Style: "clay"})
	if err != nil {
		t.Fatal(err)
	}
	a, d, err := s.bookForUser(owner, b.ID)
	if err != nil {
		t.Fatal(err)
	}
	d.Title = "小熊看海"
	for i := 0; i <= 8; i++ {
		id := newID()
		if err = db.Create(&model.Resource{ID: id, UserID: owner, Kind: "image", MimeType: "image/png", Status: model.ResourceStatusReady}).Error; err != nil {
			t.Fatal(err)
		}
		p := bookPage{ID: newID(), Image: "resource:" + id, Wordless: i == 3}
		if i != 0 && !p.Wordless {
			p.Text = fmt.Sprintf("第%d次看海", i)
		}
		d.Pages = append(d.Pages, p)
	}
	if err = s.commitBook(a, d, bookWrite{publish: true}); err != nil {
		t.Fatal(err)
	}
	reload := func() {
		t.Helper()
		a, d, err = s.bookForUser(owner, b.ID)
		if err != nil {
			t.Fatal(err)
		}
	}
	action := func(req PictureBookAction) {
		t.Helper()
		req.Revision = d.Revision
		if _, e := s.ApplyPictureBookAction(owner, b.ID, req, false); e != nil {
			t.Fatal(e)
		}
		reload()
	}
	voice := voices[0].ID
	start := func(name string, page, count int) {
		t.Helper()
		req := PictureBookAction{Action: name, NarratorID: voice, Page: page, Revision: d.Revision}
		q, e := s.ApplyPictureBookAction(owner, b.ID, req, true)
		if e != nil {
			t.Fatal(e)
		}
		cost := q.(bookQuote)
		if cost.AudioPages != count || cost.Amount != 10*int64(count) {
			t.Fatal(cost)
		}
		wrong := cost.Amount + 1
		req.MaxCost = &wrong
		if _, e = s.ApplyPictureBookAction(owner, b.ID, req, false); e == nil {
			t.Fatal("stale quote")
		}
		req.MaxCost = &cost.Amount
		action(req)
		if d.Stage != "narrating" || d.Job.TaskID != "" {
			t.Fatal(d.Stage)
		}
		if _, e = s.ApplyPictureBookAction(owner, b.ID, req, false); e == nil {
			t.Fatal("duplicate")
		}
	}
	dialogueVoices := []string{"nova", "alloy", "echo"}
	run := func(fail bool) {
		t.Helper()
		if err = s.advanceBook(t.Context(), *a); err != nil {
			t.Fatal(err)
		}
		reload()
		if d.Job == nil {
			t.Fatal("no audio task", d.Error)
		}
		task, e := s.repo.TaskForUser(owner, d.Job.TaskID)
		if e != nil {
			t.Fatal(e)
		}
		order, e := s.repo.BillingOrder(task.BillingOrderID)
		if e != nil {
			t.Fatal(e)
		}
		expectedLimit := order.AmountMicrocredits
		if order.BillingMode == "per_second" && d.Job.Action == "narrateBook" {
			expectedLimit = *d.Job.Speech.Remaining
		}
		if !order.ChargeLimitSet || order.ChargeLimitMicrocredits != expectedLimit || task.AuthorizedChargeMicrocredits != expectedLimit || order.ReservedAmountMicrocredits != order.AmountMicrocredits {
			t.Fatal("wrong speech reservation or authorization", order.AmountMicrocredits, order.ChargeLimitMicrocredits, expectedLimit)
		}
		text := d.Pages[d.Page].Text
		if d.Page == 0 {
			text = d.Title
		}
		wantVoice := "nova"
		if d.Job.Speech.Cast != nil {
			step := d.Job.Speech.Steps[0]
			if d.Dialogue.Solo {
				text = bookSynthesisText(d.lineText(step.Page, step.Line))
			} else if step.Page == 1 {
				text = []string{"小熊问。", "看海吗？", "好呀！"}[step.Line]
				wantVoice = dialogueVoices[step.Line]
			}
		}
		if !strings.Contains(task.InputJSON, fmt.Sprintf(`"audioSpeed":"%g"`, float64(d.Job.Speech.Steps[0].SynthesisRate)/100)) {
			t.Fatal("missing rate")
		}
		if task.Type != "canvas_audio" || task.Prompt != text || text == "" || !strings.Contains(task.InputJSON, `"audioVoice":"`+wantVoice+`"`) {
			t.Fatal("unexpected speech task", task.Type, task.Prompt)
		}
		if fail {
			// 构造不属于作者的结果，验证结算后仍需校验资源归属。
			id := newID()
			if err = db.Create(&model.Resource{ID: id, UserID: "other", Kind: "audio", MimeType: "audio/mpeg", Status: model.ResourceStatusReady}).Error; err != nil {
				t.Fatal(err)
			}
			if err = db.Model(task).Updates(map[string]any{"status": model.TaskStatusSucceeded, "result_json": fmt.Sprintf(`{"audio":{"storageKey":"resource:%s"}}`, id)}).Error; err != nil {
				t.Fatal(err)
			}
			if err = s.SettleBilling(task.BillingOrderID, task.ID); err != nil {
				t.Fatal(err)
			}
		} else {
			if err = s.taskWorker().processNextTask(); err != nil {
				t.Fatal(err)
			}
			done, e := s.repo.TaskForUser(owner, task.ID)
			if e != nil {
				t.Fatal(e)
			}
			if done.Status != model.TaskStatusSucceeded {
				t.Fatal("worker", done.Status, done.Error)
			}
		}
		if err = s.advanceBook(t.Context(), *a); err != nil {
			t.Fatal(err)
		}
		reload()
	}
	for _, req := range []PictureBookAction{{Action: "narratePage", Page: 3, NarratorID: voice}, {Action: "narratePage", NarratorID: "unknown"}, {Action: "narrateBook", NarratorID: voice}} {
		req.Revision = d.Revision
		if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
			t.Fatal(req)
		}
	}
	start("narratePage", 1, 1)
	run(false)
	if d.Narration == nil || d.Stage != "ready" || d.Dirty || d.Spent != 10 {
		t.Fatal(d.Stage, d.Spent, d.Error)
	}
	key := d.Pages[1].ID
	sample := d.Narration.Clips[key]
	if sample.StorageKey == "" || !documentReferencesResources(a.PayloadJSON, map[string]struct{}{strings.TrimPrefix(sample.StorageKey, "resource:"): {}}) {
		t.Fatal("sample reference", sample)
	}
	t.Run("speech check", func(t *testing.T) {
		line, page := 0, 1
		req := PictureBookSpeechCheck{Revision: d.Revision, Page: &page, Line: &line}
		check := func(user string) (*speechCheckResult, error) {
			return s.CheckPictureBookSpeech(t.Context(), user, b.ID, req)
		}
		t.Setenv(whisperLangEnv, "https://speech.example.com")
		if res, e := check(owner); e != nil || res.Available {
			t.Fatal(res, e)
		}
		if _, e := check("other"); e == nil {
			t.Fatal("another user's book")
		}
		req.Revision--
		if _, e := check(owner); e == nil {
			t.Fatal("stale check")
		}
		req.Revision++
		for _, page = range []int{-1, 0, 2, 3, len(d.Pages)} {
			if _, e := check(owner); e == nil {
				t.Fatal("invalid recording", page)
			}
		}
		page = 1
		line = 1
		if _, e := check(owner); e == nil {
			t.Fatal("single narrator only has one clip")
		}
		line = 0
		if _, e := exec.LookPath("ffmpeg"); e != nil {
			t.Skip("requires ffmpeg")
		}
		var received atomic.Int64
		asr := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			f, _, e := r.FormFile("file")
			if e != nil {
				t.Error(e)
				return
			}
			defer f.Close()
			wav, e := io.ReadAll(f)
			if e != nil || r.URL.Path != "/inference" || r.FormValue("language") != "zh" || len(wav) < 44 || string(wav[:4]) != "RIFF" {
				t.Error("invalid local speech request")
				return
			}
			received.Store(int64(len(wav)))
			_, _ = io.WriteString(w, `{"segments":[{"text":"小熊"},{"text":"看海"}]}`)
		}))
		defer asr.Close()
		t.Setenv(whisperLangEnv, asr.URL)
		res, e := check(owner)
		if e != nil || !res.Available || res.Text != "小熊看海" {
			t.Fatal(res, e)
		}
		full := received.Load()
		offset := int64(500)
		trim := PictureBookAction{Action: "setLineStart", Page: page, Line: &line, StartMs: &offset}
		action(trim)
		req.Revision = d.Revision
		if _, e := check(owner); e != nil || full-received.Load() != 16000 || d.Spent != 10 {
			t.Fatal("expected 500ms removed without billing", full, received.Load(), e)
		}
		offset = 0
		action(trim)
		if d.Narration.Clips[key] != sample {
			t.Fatal("lost original recording")
		}
	})
	t.Run("automatic speech review", func(t *testing.T) {
		if _, e := exec.LookPath("ffmpeg"); e != nil {
			t.Skip("requires ffmpeg")
		}
		asr := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.WriteString(w, `{"segments":[{"text":"完全无关的内容"}]}`)
		}))
		defer asr.Close()
		t.Setenv(whisperLangEnv, asr.URL)
		start("narratePage", 1, 1)
		run(false)
		other := d.SpeechNotes[sample.StorageKey].Other
		if other == nil || d.SpeechNotes[other.StorageKey].Status != "different" || d.Narration.Clips[key] != sample {
			t.Fatal("automatic review missed mismatch")
		}
		retry := PictureBookAction{Action: "narratePage", Page: 1, NarratorID: voice, ReplacePending: true, Revision: d.Revision}
		if price, err := s.ApplyPictureBookAction(owner, b.ID, retry, true); err != nil || len(price.(bookQuote).SpeechLines) != 1 {
			t.Fatal("single narrator retry", price, err)
		}
		line := 0
		action(PictureBookAction{Action: "keepTake", Page: 1, Line: &line})
		if d.SpeechNotes[sample.StorageKey].Pending || d.Narration.Clips[key] != sample {
			t.Fatal("keep failed")
		}
	})
	start("narrateBook", 0, 7)
	run(false)
	run(true)
	if d.Stage != "failed" || len(d.Narration.Clips) != 2 {
		t.Fatal("invalid audio accepted", d.Stage, d.Error)
	}
	start("narrateBook", 0, 6)
	for range 6 {
		run(false)
	}
	if d.Stage != "ready" || !d.Dirty || !d.narrationComplete() || d.Narration.Clips[key] != sample {
		t.Fatal(d.Stage, d.Error)
	}
	read, e := s.ReadPictureBook(owner, b.ID, false)
	if e != nil || read.Narration != nil {
		t.Fatal("unpublished sound leaked", e)
	}
	action(PictureBookAction{Action: "publish"})
	action(PictureBookAction{Action: "select"})
	action(PictureBookAction{Action: "edit", Page: 1, Text: "换一句"})
	read, e = s.ReadPictureBook(owner, b.ID, true)
	if e != nil || read.Narration == nil || read.Narration.Clips[key] != sample || len(read.Narration.Clips) != 8 || d.narrationComplete() {
		t.Fatal("reading snapshot", e)
	}
	start("narrateBook", 0, 1)
	run(false)
	action(PictureBookAction{Action: "wordless", Page: 2})
	action(PictureBookAction{Action: "edit", Page: 0, Text: "新的书名"})
	if len(d.Narration.Clips) != 6 || d.Narration.Clips[key] == sample {
		t.Fatal("text change did not invalidate affected pages")
	}
	action(PictureBookAction{Action: "publish"})
	read, e = s.ReadPictureBook(owner, b.ID, false)
	if e != nil || read.Narration != nil {
		t.Fatal("incomplete narration published", e)
	}

	d.Roles = []bookRole{{"小熊", "棕色"}, {"栗栗", "松鼠"}}
	d.Pages[1].Text = "小熊问：“看海吗？”“好呀！”"
	if err = s.commitBook(a, d, bookWrite{}); err != nil {
		t.Fatal(err)
	}
	reload()
	actor := RoleProfile{Name: "小熊", Look: "棕色", Style: "clay", VoiceID: voices[1].ProfileID, VoiceName: "假名"}
	card, err := s.SavePictureBookRole(owner, "", RoleSave{Profile: &actor})
	if err != nil || voices[1].ProfileID == "" || card.Profile.VoiceName != "Alloy" {
		t.Fatal(card, err)
	}
	idea := PictureBookIdea{Story: "看海", Style: "clay", Count: 8, Characters: []roleSelection{card.roleSelection}}
	next, err := s.CreatePictureBook(owner, idea)
	if err != nil || next.Profiles[0].VoiceID != voices[1].ProfileID || next.Profiles[0].SpeechVoiceID != "" {
		t.Fatal(next, err)
	}
	script := &bookDialogue{Voices: []string{voice, voices[1].ID, voices[4].ID}, Pages: make([][]bookLine, len(d.Pages))}
	for i, p := range d.Pages {
		if !p.Wordless {
			script.Pages[i] = []bookLine{{End: len([]rune(d.speechText(i)))}}
		}
	}
	save := PictureBookAction{Action: "saveDialogue", Dialogue: script, Revision: d.Revision}
	for _, bad := range [][]bookLine{{{15, 3, 0}}, {{15, -1, 0}}, {{3, 1, 0}}, {{0, 1, 0}, {15, 2, 0}}, {{16, 0, 0}}, {{15, 0, 500}}, {{4, 0, 0}, {15, 1, 2001}}} {
		script.Pages[1] = bad
		if _, e = s.ApplyPictureBookAction(owner, b.ID, save, false); e == nil {
			t.Fatal("invalid script accepted", bad)
		}
	}
	script.Pages[1] = []bookLine{{4, 0, 0}, {10, 1, 0}, {15, 2, 0}}
	script.Voices[2] = "foreign"
	if _, e = s.ApplyPictureBookAction(owner, b.ID, save, false); e == nil {
		t.Fatal("untrusted voice")
	}
	script.Voices[2] = voices[4].ID
	action(save)
	multi := func(all bool, pages, segments int) {
		t.Helper()
		req := PictureBookAction{Action: "narratePage", Page: 1, Multi: true, NarratorID: voice, Revision: d.Revision}
		if all {
			req.Action = "narrateBook"
			req.Page = 0
		}
		out, e := s.ApplyPictureBookAction(owner, b.ID, req, true)
		if e != nil {
			t.Fatal(e)
		}
		q := out.(bookQuote)
		if q.AudioPages != pages || q.AudioSegments != segments || q.Amount != int64(segments)*10 {
			t.Fatal(q)
		}
		req.MaxCost = &q.Amount
		action(req)
	}
	multi(false, 1, 3)
	run(false)
	run(true)
	if d.Stage != "failed" || d.Narration.hasPage(key) {
		t.Fatal("partial dialogue accepted")
	}
	first := d.Narration.Parts[key][0]
	if first.StorageKey == "" || !documentReferencesResources(a.PayloadJSON, map[string]struct{}{strings.TrimPrefix(first.StorageKey, "resource:"): {}}) {
		t.Fatal("missing dialogue asset reference")
	}
	multi(false, 1, 2)
	run(false)
	run(false)
	if !d.Narration.hasPage(key) || d.Narration.Parts[key][0] != first {
		t.Fatal("retry lost completed part")
	}
	multi(true, 6, 6)
	for range 6 {
		run(false)
	}
	if !d.narrationComplete() {
		t.Fatal("incomplete")
	}
	action(PictureBookAction{Action: "publish"})
	read, e = s.ReadPictureBook(owner, b.ID, false)
	if e != nil || len(read.Narration.Parts[key]) != 3 {
		t.Fatal("missing published dialogue", e)
	}
	original := read.Narration.Parts[key]
	previews, err := s.PictureBookNarrators(owner, true)
	if err != nil || previews[1].PreviewStorageKey != original[1].StorageKey || previews[4].PreviewStorageKey != original[2].StorageKey || previews[1].PreviewTitle != read.Title || read.Narration.Narrator.PreviewStorageKey != "" {
		t.Fatal("incorrect published voice previews", err)
	}
	t.Run("batch preview starts are free, atomic and draft only", func(t *testing.T) {
		zero, one := 0, 1
		cover := d.Pages[0].ID
		before := d.Narration.Parts[cover][0]
		item := bookLineStart{Page: &zero, Line: &zero, StartMs: 80}
		other := bookLineStart{Page: &one, Line: &one, StartMs: 140}
		req := PictureBookAction{Action: "setLineStarts", Revision: d.Revision, Starts: []bookLineStart{item, other}}
		for _, bad := range [][]bookLineStart{nil, {}, {item, item}, {item, {Line: &one, StartMs: 80}}, {item, {Page: &one, Line: &one, StartMs: original[1].DurationMs}}} {
			invalid := req
			invalid.Starts = bad
			if _, e := s.ApplyPictureBookAction(owner, b.ID, invalid, false); e == nil {
				t.Fatal("invalid batch accepted", bad)
			}
		}
		if _, e := s.ApplyPictureBookAction(owner, b.ID, req, true); e == nil {
			t.Fatal("free batch accepted as a quote")
		}
		reload()
		if d.Revision != req.Revision || d.Narration.Parts[cover][0] != before {
			t.Fatal("failed batch changed the cover")
		}
		cost := d.Spent
		action(req)
		if !d.Dirty || d.Revision != req.Revision+1 || d.Narration.Parts[cover][0].StartMs != 80 || d.Narration.Parts[key][1].StartMs != 140 || d.Spent != cost || d.Job != nil {
			t.Fatal("batch not saved as a single free change")
		}
		if _, e := s.ApplyPictureBookAction(owner, b.ID, req, false); e == nil {
			t.Fatal("stale revision accepted")
		}
		req.Revision = d.Revision
		if _, e := s.ApplyPictureBookAction(owner, b.ID, req, false); e == nil {
			t.Fatal("batch overwrote adjusted starts")
		}
		published, e := s.ReadPictureBook(owner, b.ID, false)
		if e != nil || published.Narration.Parts[cover][0] != before || !slices.Equal(published.Narration.Parts[key], original) {
			t.Fatal("batch changed published audio", e)
		}
		reset := int64(0)
		for _, v := range req.Starts {
			action(PictureBookAction{Action: "setLineStart", Page: *v.Page, Line: v.Line, StartMs: &reset})
		}
		if d.Narration.Parts[cover][0] != before || !slices.Equal(d.Narration.Parts[key], original) {
			t.Fatal("reset did not restore originals")
		}
	})
	spent := d.Spent
	script.Pages[1][1].PauseMs = 600
	action(save)
	if !d.Dirty || !slices.Equal(d.Narration.Parts[key], original) || d.Spent != spent {
		t.Fatal("changing a pause should not invalidate or bill audio")
	}
	action(PictureBookAction{Action: "publish"})
	read, e = s.ReadPictureBook(owner, b.ID, false)
	if e != nil || !slices.Equal(read.Pages[1].Lines, script.Pages[1]) {
		t.Fatal("missing published pauses", e)
	}
	style := &bookReadingStyle{Preset: "lively", NarratorRate: 130, CharacterRate: 125, RoleRates: []int{145, 105}, Pause: "short"}
	saveStyle := PictureBookAction{Action: "saveReadingStyle", ReadingStyle: style, Revision: d.Revision}
	for _, invalid := range []bookReadingStyle{
		{Preset: "other", NarratorRate: 100, CharacterRate: 100},
		{Preset: "warm", CharacterRate: 100},
		{Preset: "immersive", NarratorRate: 90, CharacterRate: 151},
		{Preset: "warm", NarratorRate: 90, CharacterRate: 100, RoleRates: []int{120}},
		{Preset: "warm", NarratorRate: 90, CharacterRate: 100, RoleRates: []int{80, 151}},
		{Preset: "warm", NarratorRate: 90, CharacterRate: 100, Pause: "invalid"},
	} {
		bad := saveStyle
		bad.ReadingStyle = &invalid
		if _, err := s.ApplyPictureBookAction(owner, b.ID, bad, false); err == nil {
			t.Fatal("invalid reading style accepted")
		}
	}
	if _, err := s.ApplyPictureBookAction(owner, b.ID, saveStyle, true); err == nil {
		t.Fatal("style must not request a quote")
	}
	action(saveStyle)
	if !d.ReadingStyle.equal(style) || !d.Dirty || d.Job != nil || d.Spent != spent || !slices.Equal(d.Narration.Parts[key], original) {
		t.Fatal("style changed existing audio or billing")
	}
	read, e = s.ReadPictureBook(owner, b.ID, false)
	if e != nil || !read.ReadingStyle.equal(newBookReadingStyle()) {
		t.Fatal("unpublished style leaked", e)
	}
	action(PictureBookAction{Action: "publish"})
	read, e = s.ReadPictureBook(owner, b.ID, false)
	if e != nil || !read.ReadingStyle.equal(style) || !slices.Equal(read.Narration.Parts[key], original) {
		t.Fatal("published style and audio", e)
	}
	line := 1
	trim := PictureBookAction{Action: "setLineStart", Page: 1, Line: &line, Revision: d.Revision}
	for _, invalid := range []int64{-1, original[1].DurationMs} {
		trim.StartMs = &invalid
		if _, e = s.ApplyPictureBookAction(owner, b.ID, trim, false); e == nil {
			t.Fatal("invalid audio offset accepted", invalid)
		}
	}
	offset := int64(700)
	trim.StartMs = &offset
	if _, e = s.ApplyPictureBookAction(owner, b.ID, trim, true); e == nil {
		t.Fatal("playback offset must not be quoted")
	}
	action(trim)
	trimmed := original[1]
	trimmed.StartMs = offset
	if !d.Dirty || d.Spent != spent || d.Narration.Parts[key][1] != trimmed {
		t.Fatal("offset affected original recording or billing")
	}
	read, e = s.ReadPictureBook(owner, b.ID, false)
	if e != nil || read.Narration.Parts[key][1] != original[1] {
		t.Fatal("draft offset leaked", e)
	}
	action(PictureBookAction{Action: "publish"})
	read, e = s.ReadPictureBook(owner, b.ID, false)
	if e != nil || read.Narration.Parts[key][1] != trimmed {
		t.Fatal("published offset lost", e)
	}
	one := PictureBookAction{Action: "narratePage", Page: 1, Multi: true, NarratorID: voice, Revision: d.Revision, Line: &line}
	for _, invalid := range []int{-1, 3} {
		one.Line = &invalid
		if _, e = s.ApplyPictureBookAction(owner, b.ID, one, true); e == nil {
			t.Fatal("invalid target", invalid)
		}
	}
	one.Line = &line
	for _, fail := range []bool{true, false} {
		one.Revision = d.Revision
		out, err := s.ApplyPictureBookAction(owner, b.ID, one, true)
		if err != nil || out.(bookQuote).AudioSegments != 1 || out.(bookQuote).Amount != 10 {
			t.Fatal("single quote", out, err)
		}
		cost := out.(bookQuote).Amount
		one.MaxCost = &cost
		action(one)
		if len(d.Job.Speech.Steps) != 1 || d.Job.Speech.Steps[0].Line != 1 || d.Job.Speech.Steps[0].SynthesisRate != 145 {
			t.Fatal("wrong line scheduled")
		}
		run(fail)
		if !fail {
			note := d.SpeechNotes[trimmed.StorageKey]
			if d.Narration.Parts[key][1] != trimmed || note == nil || !note.Pending || note.Other == nil || note.Other.StartMs != 0 {
				t.Fatal("redo lost original take")
			}
			if _, err := s.ApplyPictureBookAction(owner, b.ID, PictureBookAction{Action: "publish", Revision: d.Revision}, false); err == nil {
				t.Fatal("published before selection")
			}
			again := one
			again.Revision = d.Revision
			if _, err := s.ApplyPictureBookAction(owner, b.ID, again, true); err == nil {
				t.Fatal("overwrote unselected take")
			}
			again.ReplacePending = true
			previous := *note.Other
			wrong := int64(9)
			invalid := again
			invalid.MaxCost = &wrong
			if _, err := s.ApplyPictureBookAction(owner, b.ID, invalid, false); err == nil {
				t.Fatal("accepted stale retry price")
			}
			otherLine := 0
			for _, bad := range []PictureBookAction{
				{Action: "narrateBook", NarratorID: voice, Multi: true},
				{Action: "narratePage", Page: 1, NarratorID: voice, Multi: true},
				{Action: "narratePage", Page: 1, NarratorID: voice, Multi: true, Line: &otherLine},
				{Action: "narratePage", Page: 1, NarratorID: voice},
				{Action: "narratePage", Page: 1, NarratorID: voice, Multi: true, Line: &line, SplitAt: []int{6}},
			} {
				bad.Revision, bad.ReplacePending = d.Revision, true
				if _, err := s.ApplyPictureBookAction(owner, b.ID, bad, true); err == nil {
					t.Fatal("accepted invalid retry", bad)
				}
			}
			for _, broken := range []bool{true, false} {
				again.Revision = d.Revision
				price, err := s.ApplyPictureBookAction(owner, b.ID, again, true)
				if err != nil || price.(bookQuote).Amount != cost || len(price.(bookQuote).SpeechLines) != 1 || price.(bookQuote).SpeechLines[0].Line != line {
					t.Fatal("wrong retry quote", price, err)
				}
				reload()
				if d.Revision != again.Revision || d.Job != nil || *d.SpeechNotes[trimmed.StorageKey].Other != previous {
					t.Fatal("quote changed pending take")
				}
				action(again)
				run(broken)
				note = d.SpeechNotes[trimmed.StorageKey]
				if d.Narration.Parts[key][1] != trimmed || note == nil || !note.Pending || note.Other == nil || (*note.Other == previous) != broken {
					t.Fatal("wrong retry selection", broken)
				}
			}
			if d.SpeechNotes[previous.StorageKey] != nil || !d.speechNeedsReview(false) {
				t.Fatal("stale candidate or missing review")
			}
			choose := PictureBookAction{Action: "useTake", Page: 1, Line: &line}
			paid := d.Spent
			action(choose)
			if d.Narration.Parts[key][1] != *note.Other || !d.Dirty || d.Spent != paid {
				t.Fatal("candidate not selected")
			}
			action(choose)
			if d.Narration.Parts[key][1] != trimmed {
				t.Fatal("could not switch back")
			}
			action(choose)
			snapshot, e := d.snapshot()
			if e != nil || strings.Contains(snapshot.DefinitionJSON, trimmed.StorageKey) || strings.Contains(snapshot.DefinitionJSON, "speechNotes") {
				t.Fatal("leaked previous take", e)
			}
		}
		updated := d.Narration.Parts[key]
		if updated[0] != original[0] || updated[2] != original[2] || !d.narrationComplete() || fail != (d.Stage == "failed") {
			t.Fatal("single redo affected other clips", d.Stage)
		}
		if !fail && (updated[1].SynthesisRate != 145 || updated[0].SynthesisRate != 115) {
			t.Fatal("wrong rate for mixed recordings", updated)
		}
		if fail && updated[1] != trimmed || !fail && updated[1].StartMs != 0 {
			t.Fatal("playback offset must stay with the original take")
		}
	}
	script.Voices[1] = voices[4].ID
	dialogueVoices[1] = "echo"
	action(save)
	parts := d.Narration.Parts[key]
	if d.narrationComplete() || parts[0] != first || parts[1].StorageKey != "" || parts[2] != read.Narration.Parts[key][2] {
		t.Fatal("wrong invalidation", parts)
	}
	req := PictureBookAction{Action: "narrateBook", Multi: true, NarratorID: voice, Revision: d.Revision}
	out, e := s.ApplyPictureBookAction(owner, b.ID, req, true)
	if e != nil || out.(bookQuote).AudioSegments != 1 {
		t.Fatal(out, e)
	}
	// 按秒计费时，只为缺失的短句预留十秒，收到三秒的音频只收三秒。
	if err = db.Model(&tier).Update("billing_mode", "per_second").Error; err != nil {
		t.Fatal(err)
	}
	out, e = s.ApplyPictureBookAction(owner, b.ID, req, true)
	if e != nil || out.(bookQuote).Amount != 100 {
		t.Fatal(out, e)
	}
	limit := out.(bookQuote).Amount
	req.MaxCost = &limit
	before := d.Spent
	action(req)
	run(false)
	if d.Stage != "ready" || d.Spent-before != 30 || d.Narration.Parts[key][0] != first {
		t.Fatal("per-second settlement", d.Stage, d.Spent-before, d.Error)
	}
	// 同一次补齐内先节省一秒，再超出一秒，仍按总额结算。换声后再测试预留不足的中断与续作。
	startPair := func(voiceIndex int, name string) {
		t.Helper()
		script.Voices[1], script.Voices[2] = voices[voiceIndex].ID, voices[voiceIndex].ID
		dialogueVoices[1], dialogueVoices[2] = name, name
		action(save)
		req.Revision = d.Revision
		q, e := s.ApplyPictureBookAction(owner, b.ID, req, true)
		if e != nil || q.(bookQuote).Amount != 200 || q.(bookQuote).AudioSegments != 2 {
			t.Fatal(q, e)
		}
		maxCost := q.(bookQuote).Amount
		req.MaxCost = &maxCost
		action(req)
	}
	startPair(1, "alloy")
	before = d.Spent
	seconds.Store(9)
	run(false)
	progress := d.productionProgress(time.Now())
	if progress == nil || progress.Budget != 200 || *progress.RemainingBudget != 110 || d.Spent-before != 90 {
		t.Fatal("carry forward", progress)
	}
	seconds.Store(11)
	run(false)
	if !d.narrationComplete() || d.Stage != "ready" || d.Spent-before != 200 {
		t.Fatal("budget sharing failed", d.Stage, d.Error, d.Spent-before)
	}
	startPair(4, "echo")
	before = d.Spent
	run(false)
	kept := d.Narration.Parts[key][1]
	if err = s.advanceBook(t.Context(), *a); err != nil {
		t.Fatal(err)
	}
	reload()
	if d.Stage != "failed" || !strings.Contains(d.Error, "剩余额度不足") || d.Spent-before != 110 || d.Job != nil || kept.StorageKey == "" {
		t.Fatal("no stop at budget", d.Stage, d.Error)
	}
	req.Revision = d.Revision
	out, e = s.ApplyPictureBookAction(owner, b.ID, req, true)
	if e != nil || out.(bookQuote).AudioSegments != 1 || out.(bookQuote).Amount != 100 {
		t.Fatal("retry quote", out, e)
	}
	limit = 100
	req.MaxCost = &limit
	action(req)
	seconds.Store(3)
	run(false)
	if !d.narrationComplete() || d.Narration.Parts[key][1] != kept || d.Spent-before != 140 {
		t.Fatal("retry charged twice")
	}
	dialogue := slices.Clone(d.Narration.Parts[key][1:])
	script.Voices[0] = voices[1].ID
	action(save)
	if d.Narration.Narrator.ID != voices[1].ID || d.Narration.Parts[key][0].StorageKey != "" || !slices.Equal(d.Narration.Parts[key][1:], dialogue) {
		t.Fatal("switching narrator must keep the character recordings")
	}
	action(PictureBookAction{Action: "edit", Page: 1, Text: "海浪来了！"})
	if len(d.Dialogue.Pages[1]) != 0 || d.Narration != nil {
		t.Fatal("outdated lines retained")
	}
	read, e = s.ReadPictureBook(owner, b.ID, false)
	if e != nil || read.Narration.Parts[key][1].StorageKey == "" {
		t.Fatal("published version mutated", e)
	}
	t.Run("repair pending solo line", func(t *testing.T) {
		originalText := "晚风吹过积木广场，栗栗抬头一望：“快看，积木塔那边好像有什么在发光！”"
		action(PictureBookAction{Action: "edit", Page: 1, Text: originalText})
		for range 2 {
			limit := int64(200)
			action(PictureBookAction{Action: "narratePage", Page: 1, NarratorID: voice, MaxCost: &limit})
			run(false)
		}
		whole := d.Narration.Clips[key]
		alternative := d.SpeechNotes[whole.StorageKey].Other
		if alternative == nil {
			t.Fatal("expected pending recording")
		}
		line := 0
		split := PictureBookAction{Action: "narratePage", Page: 1, Multi: true, Line: &line, Revision: d.Revision, NarratorID: voice}
		for _, bad := range [][]int{nil, {}, {0}, {-1}, {35}, {16, 16}, {17, 16}, {16, 17}} {
			split.SplitAt = bad
			if _, err := s.ApplyPictureBookAction(owner, b.ID, split, true); err == nil {
				t.Fatal("invalid split accepted", bad)
			}
		}
		split.SplitAt = []int{16}
		out, err := s.ApplyPictureBookAction(owner, b.ID, split, true)
		if err != nil {
			t.Fatal(err)
		}
		q := out.(bookQuote)
		if !slices.Equal(q.SpeechLines, []bookSpeechLineQuote{{0, "晚风吹过积木广场，栗栗抬头一望。", 100}, {1, "快看，积木塔那边好像有什么在发光！", 120}}) || q.Amount != 220 {
			t.Fatal(q)
		}
		wrong := q.Amount - 1
		split.MaxCost = &wrong
		if _, err := s.ApplyPictureBookAction(owner, b.ID, split, false); err == nil {
			t.Fatal("accepted stale price")
		}
		reload()
		if d.Revision != split.Revision || d.Narration.Clips[key] != whole || d.Job != nil {
			t.Fatal("quote mutated draft")
		}
		split.MaxCost = &q.Amount
		action(split)
		run(false)
		run(false)
		if d.Pages[1].Text != originalText || !d.Narration.hasPage(key) || d.PageTakes[key].Parts[0] != whole || *d.SpeechNotes[whole.StorageKey].Other != *alternative {
			t.Fatal("repair lost text or recordings")
		}
		// 只拆失败的旁白片段，已录对白和上一版整页均保留。
		spoken := d.Narration.Parts[key][1]
		d.Narration.Parts[key][0] = bookAudio{}
		if err := s.commitBook(a, d, bookWrite{}); err != nil {
			t.Fatal(err)
		}
		reload()
		split.Revision = d.Revision
		split.SplitAt = []int{9}
		out, err = s.ApplyPictureBookAction(owner, b.ID, split, true)
		if err != nil {
			t.Fatal(err)
		}
		q = out.(bookQuote)
		if !slices.Equal(q.SpeechLines, []bookSpeechLineQuote{{0, "晚风吹过积木广场。", 100}, {1, "栗栗抬头一望。", 100}}) {
			t.Fatal(q)
		}
		split.MaxCost = &q.Amount
		action(split)
		if d.Narration.Parts[key][2] != spoken || d.PageTakes[key].Parts[0] != whole || len(d.Job.Speech.Steps) != 2 {
			t.Fatal("did not reuse dialogue or preserve whole page")
		}
		run(false)
		run(false)
		action(PictureBookAction{Action: "swapPageTake", Page: 1})
		if d.Narration.Parts[key][0] != whole || !d.SpeechNotes[whole.StorageKey].Pending {
			t.Fatal("lost pending choice")
		}
	})
}
