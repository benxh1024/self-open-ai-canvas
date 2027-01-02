package app

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
)

func TestPictureBookSpeechComparison(t *testing.T) {
	for _, c := range []struct {
		words, heard, issue string
		minor               bool
	}{
		{"“晚安，嘟嘟！”", "晚安 嘟嘟", "", false},
		{"栗栗捡起地上的纸条", "莉莉捡起地上的纸条", "个别字有差异", true},
		{"上面画着一个橙色小太阳。别怕！", "别怕！", "可能漏读", false},
		{"小车回家了", "天慢慢黑了，小车回家了", "可能多读", false},
		{"栗栗大声回答", "我们一起爬山", "与原文差异较大", false},
	} {
		if issue, minor := compareBookWords(c.words, c.heard); issue != c.issue || minor != c.minor {
			t.Fatal(c, issue, minor)
		}
	}
}

func TestPictureBookSoloTakes(t *testing.T) {
	whole := bookAudio{StorageKey: "resource:whole", StartMs: 300, DurationMs: 5000, SynthesisRate: 115}
	cover := bookAudio{StorageKey: "resource:cover"}
	voice := bookNarrator{ID: "v"}
	voices := map[string]bookVoiceOption{"v": {bookNarrator: voice}}
	d := bookDocument{PictureBook: PictureBook{
		Title: "晚安", Idea: PictureBookIdea{Count: 2},
		Pages:     []bookPage{{ID: "0", Image: "a"}, {ID: "1", Image: "b", Text: "小熊来了。松鼠来了。"}, {ID: "2", Image: "c", Wordless: true}},
		Narration: &bookNarration{Narrator: voice, Clips: map[string]bookAudio{"0": cover, "1": whole}},
	}}
	split := &bookDialogue{Solo: true, Voices: []string{"v"}, Pages: [][]bookLine{{{End: 2}}, {{End: 5}, {End: 10}}, nil}}
	if err := d.saveDialogue(split, voices); err != nil {
		t.Fatal(err)
	}
	if d.narrationComplete() || d.Narration.Parts["0"][0] != cover || d.PageTakes["1"].Parts[0] != whole {
		t.Fatal("did not preserve full page")
	}
	first := bookAudio{StorageKey: "resource:first"}
	second := bookAudio{StorageKey: "resource:second"}
	d.setRecording(1, 0, first)
	d.setRecording(1, 1, second)
	d.noteFor(second.StorageKey).Status = "different"
	if _, err := d.snapshot(); err == nil {
		t.Fatal("unchecked difference published")
	}
	if err := d.chooseTake(1, 1, false); err != nil {
		t.Fatal(err)
	}
	v, e := d.snapshot()
	if e != nil || strings.Contains(v.DefinitionJSON, "whole") || strings.Contains(v.DefinitionJSON, "speechNotes") {
		t.Fatal("alternate leaked", e)
	}
	var read readingBook
	if json.Unmarshal([]byte(v.DefinitionJSON), &read) != nil || !slices.Equal(read.Pages[1].Lines, split.Pages[1]) || read.Narration.Parts["1"][1] != second {
		t.Fatal("missing selected lines")
	}
	if e = d.swapPageTake(1); e != nil || d.Narration.Parts["1"][0] != whole {
		t.Fatal("lost start or rate", e)
	}
	if e = d.swapPageTake(1); e != nil || d.Narration.Parts["1"][0] != first {
		t.Fatal("lost split", e)
	}
	next := *split
	next.Pages = [][]bookLine{{{End: 2}}, {{End: 2}, {End: 5}, {End: 10}}, nil}
	if e = d.saveDialogue(&next, voices); e != nil || d.Narration.Parts["1"][2] != second || d.Narration.Parts["1"][0].StorageKey != "" {
		t.Fatal("unchanged sentence lost", e)
	}
	d.removeSpeech(1)
	d.pruneSpeechNotes()
	if len(d.PageTakes) != 0 || len(d.SpeechNotes) != 0 || d.swapPageTake(1) == nil {
		t.Fatal("stale audio after edit")
	}
}

func TestPictureBookSpeechAutoPublish(t *testing.T) {
	for _, tc := range []struct{ status, stage string }{{"matched", "binding"}, {"different", "proof"}, {"failed", "proof"}, {"unavailable", "proof"}} {
		d := bookDocument{PictureBook: PictureBook{Pages: []bookPage{{ID: "0", Image: "cover"}}, Narration: &bookNarration{Clips: map[string]bookAudio{"0": {StorageKey: "recording"}}}}, Job: &bookJob{Action: "narrateBook", Batch: &bookBatch{Total: 1}, Speech: &bookSpeechPlan{}}}
		d.noteFor("recording").Status = tc.status
		d.nextBookStep()
		if d.Stage != tc.stage {
			t.Fatal(tc, d.Stage)
		}
	}
}
