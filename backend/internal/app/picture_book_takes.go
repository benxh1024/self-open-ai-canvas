package app

import (
	"slices"
	"unicode/utf8"
)

// 校对与备选只在书稿中保存。成书快照只读取 narration 中选中的录音。
type bookSpeechNote struct {
	Status    string     `json:"status,omitempty"`
	Text      string     `json:"text,omitempty"`
	Issue     string     `json:"issue,omitempty"`
	Confirmed bool       `json:"confirmed,omitempty"`
	Other     *bookAudio `json:"other,omitempty"`
	Pending   bool       `json:"pending,omitempty"`
}

type bookPageTake struct {
	Lines []bookLine  `json:"lines"`
	Parts []bookAudio `json:"parts"`
}

func (d *bookDocument) noteFor(key string) *bookSpeechNote {
	if d.SpeechNotes == nil {
		d.SpeechNotes = make(map[string]*bookSpeechNote)
	}
	if d.SpeechNotes[key] == nil {
		d.SpeechNotes[key] = &bookSpeechNote{}
	}
	return d.SpeechNotes[key]
}

func (d *bookDocument) setRecording(page, line int, clip bookAudio) {
	id := d.Pages[page].ID
	n := d.Narration
	if n.Parts == nil {
		n.Clips[id] = clip
	} else {
		if len(n.Parts[id]) == 0 {
			n.Parts[id] = make([]bookAudio, len(d.Dialogue.Pages[page]))
		}
		n.Parts[id][line] = clip
	}
	if d.narrationComplete() {
		d.Dirty = true
	}
}

func (n *bookNarration) recordings(id string) []bookAudio {
	if n.Parts != nil {
		return n.Parts[id]
	}
	if clip, ok := n.Clips[id]; ok {
		return []bookAudio{clip}
	}
	return nil
}

func (d *bookDocument) speechNeedsReview(automatic bool) bool {
	if d.Narration == nil {
		return false
	}
	for _, page := range d.Pages {
		for _, clip := range d.Narration.recordings(page.ID) {
			note := d.SpeechNotes[clip.StorageKey]
			if note != nil && (note.Pending || !note.Confirmed && (note.Status == "different" || note.Status == "failed" || automatic && note.Status == "unavailable")) {
				return true
			}
		}
	}
	return false
}

// 只保留当前录音、上一种分句方式及各自的一条备选。修改文字或换声后不再展示无关结果。
func (d *bookDocument) pruneSpeechNotes() {
	if d.Narration == nil {
		d.SpeechNotes = nil
		d.PageTakes = nil
		return
	}
	if len(d.SpeechNotes) == 0 {
		return
	}
	keep := map[string]bool{}
	for _, page := range d.Pages {
		for _, clips := range [][]bookAudio{d.Narration.recordings(page.ID), d.PageTakes[page.ID].Parts} {
			for _, clip := range clips {
				keep[clip.StorageKey] = true
				if n := d.SpeechNotes[clip.StorageKey]; n != nil && n.Other != nil {
					keep[n.Other.StorageKey] = true
				}
			}
		}
	}
	for key := range d.SpeechNotes {
		if !keep[key] {
			delete(d.SpeechNotes, key)
		}
	}
}

func (d *bookDocument) chooseTake(page, line int, other bool) error {
	clip, err := d.recording(page, line)
	if err != nil {
		return err
	}
	note := d.SpeechNotes[clip.StorageKey]
	if note == nil || other && note.Other == nil {
		return BadAuthRequest("请选择已有的录音")
	}
	if other {
		next := *note.Other
		note.Other = nil
		note.Pending = false
		note = d.noteFor(next.StorageKey)
		note.Other = &clip
		d.setRecording(page, line, next)
	} else if !note.Pending && (note.Confirmed || note.Status != "different" && note.Status != "failed" && note.Status != "unavailable") {
		return BadAuthRequest("本段无需重复确认")
	}
	note.Pending = false
	note.Confirmed = true
	return nil
}

func (d *bookDocument) swapPageTake(page int) error {
	if page <= 0 || page >= len(d.Pages) || d.Narration == nil || d.Dialogue == nil || !d.Dialogue.Solo || d.PublishedHold || d.Pages[page].SafetyHold {
		return BadAuthRequest("本页不能切换分句")
	}
	id := d.Pages[page].ID
	saved, ok := d.PageTakes[id]
	if !ok {
		return BadAuthRequest("没有可切换的分句录音")
	}
	d.PageTakes[id] = bookPageTake{Lines: d.Dialogue.Pages[page], Parts: d.Narration.Parts[id]}
	d.Dialogue.Pages[page] = saved.Lines
	d.Narration.Parts[id] = saved.Parts
	if d.narrationComplete() {
		d.Dirty = true
	}
	return nil
}

// 报价和制作共用分段逻辑；只有费用及版本核对成功，才将新分段连同任务写入书稿。
func (d *bookDocument) splitRecordedLine(req PictureBookAction) error {
	i, j := req.Page, *req.Line
	n := d.Narration
	if n == nil || n.Narrator.ID != req.NarratorID || n.Parts != nil && (d.Dialogue == nil || !d.Dialogue.Solo) {
		return BadAuthRequest("按句修复仅用于原音色的单人讲述")
	}
	id := d.Pages[i].ID
	current := n.recordings(id)
	_, recovering := d.PageTakes[id]
	if j < 0 || j >= len(current) || current[j].StorageKey == "" && !recovering {
		return BadAuthRequest("请选择已有的旁白或修复中未录好的分句")
	}
	script := &bookDialogue{Solo: true, Voices: []string{n.Narrator.ID}, Pages: make([][]bookLine, len(d.Pages))}
	for page, p := range d.Pages {
		if n.Parts != nil {
			script.Pages[page] = d.Dialogue.Pages[page]
		} else if !p.Wordless {
			script.Pages[page] = []bookLine{{End: utf8.RuneCountInString(d.speechText(page))}}
		}
	}
	lines := script.Pages[i]
	if len(lines)+len(req.SplitAt) > 24 {
		return BadAuthRequest("每页最多 24 段")
	}
	start := 0
	if j > 0 {
		start = lines[j-1].End
	}
	end := lines[j].End
	next := slices.Clone(lines[:j])
	pause := lines[j].PauseMs
	for _, at := range req.SplitAt {
		if at <= start || at >= end {
			return BadAuthRequest("拆分位置须在所选录音内并按顺序排列")
		}
		next = append(next, bookLine{End: at, PauseMs: pause})
		start, pause = at, 0
	}
	next = append(next, bookLine{End: end})
	script.Pages[i] = append(next, lines[j+1:]...)
	d.saveSoloLines(script)
	return nil
}

func (d *bookDocument) saveSoloLines(script *bookDialogue) {
	n := d.Narration
	// 整页旁白转成分句时，只拆用户选中的页。原来录好的其他页继续作为一整段使用。
	if n.Parts == nil {
		n.Parts = map[string][]bookAudio{}
		d.Dialogue = &bookDialogue{Solo: true, Voices: []string{n.Narrator.ID}, Pages: make([][]bookLine, len(d.Pages))}
		for i, p := range d.Pages {
			if clip, ok := n.Clips[p.ID]; ok {
				n.Parts[p.ID] = []bookAudio{clip}
				d.Dialogue.Pages[i] = []bookLine{{End: utf8.RuneCountInString(d.speechText(i))}}
			}
		}
		n.Clips = map[string]bookAudio{}
	}
	for i, p := range d.Pages {
		old, next := d.Dialogue.Pages[i], script.Pages[i]
		if slices.EqualFunc(old, next, func(a, b bookLine) bool { return a.End == b.End }) {
			continue
		}
		parts := n.Parts[p.ID]
		if len(parts) == 0 {
			continue
		}
		// 仅复用起止位置都未改变的句子。
		type span struct{ start, end int }
		bySpan := make(map[span]bookAudio, len(old))
		start := 0
		for j, line := range old {
			bySpan[span{start, line.End}] = parts[j]
			start = line.End
		}
		start = 0
		previous := parts
		parts = make([]bookAudio, len(next))
		for j, line := range next {
			parts[j] = bySpan[span{start, line.End}]
			delete(bySpan, span{start, line.End})
			start = line.End
		}
		// 只拆缺失片段时没有丢弃录音，保留之前的整页和备选。
		for _, clip := range bySpan {
			if clip.StorageKey != "" {
				if d.PageTakes == nil {
					d.PageTakes = map[string]bookPageTake{}
				}
				d.PageTakes[p.ID] = bookPageTake{Lines: old, Parts: previous}
				break
			}
		}
		n.Parts[p.ID] = parts
	}
	d.Dialogue = script
	if d.narrationComplete() {
		d.Dirty = true
	}
}
