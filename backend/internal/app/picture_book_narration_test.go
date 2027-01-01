package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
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

func TestPictureBookNarration(t *testing.T) {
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
		if err = s.advanceBook(*a); err != nil {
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
			if step.Page == 1 {
				text = []string{"小熊问：", "“看海吗？”", "“好呀！”"}[step.Line]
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
		if err = s.advanceBook(*a); err != nil {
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
	if err = s.advanceBook(*a); err != nil {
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
}
