package app

import (
	"slices"
	"strings"
)

// End 是本页正文的 Unicode 码点结束位置。0 号说话人是旁白，其余按书稿冻结的角色顺序编号。
type bookLine struct {
	End     int `json:"end"`
	Speaker int `json:"speaker"`
	PauseMs int `json:"pauseMs,omitempty"`
}

type bookDialogue struct {
	Solo   bool         `json:"solo,omitempty"`
	Voices []string     `json:"voices"`
	Pages  [][]bookLine `json:"pages"`
}

func (d *bookDocument) speechText(page int) string {
	if page == 0 {
		return d.Title
	}
	return d.Pages[page].Text
}

// 只有能唯一确定删去了一整段时，才可沿用其余台词的分工、录音和播放起点。
func (d *bookDocument) retainOtherLines(page int, next string) bool {
	if page == 0 || d.Dialogue == nil || d.Narration == nil {
		return false
	}
	p := d.Pages[page]
	parts := d.Narration.Parts[p.ID]
	lines := d.Dialogue.Pages[page]
	if len(lines) < 2 || len(parts) != len(lines) {
		return false
	}
	text := []rune(p.Text)
	cut, start, size := -1, 0, 0
	for i, line := range lines {
		match := string(text[:start])+string(text[line.End:]) == next
		// 末段删去后，上一段的中文逗号改成句号，与实际发送给语音模型的结尾相同。
		if i == len(lines)-1 && start > 0 && text[start-1] == '，' && string(text[:start-1])+"。" == next {
			match = true
		}
		if match {
			if cut >= 0 {
				return false
			}
			cut, size = i, line.End-start
		}
		start = line.End
	}
	if cut < 0 {
		return false
	}
	for i, clip := range parts {
		if i != cut && clip.StorageKey == "" {
			return false
		}
	}
	if parts[cut].StorageKey == "" && d.Stage == "failed" && d.Page == page {
		d.Error = ""
		d.endBookEdit()
	}
	delete(d.PageTakes, p.ID)
	lines = slices.Delete(lines, cut, cut+1)
	for i := cut; i < len(lines); i++ {
		lines[i].End -= size
	}
	lines[0].PauseMs = 0
	d.Dialogue.Pages[page] = lines
	d.Narration.Parts[p.ID] = slices.Delete(parts, cut, cut+1)
	return true
}

func (d *bookDocument) validateDialogue(script *bookDialogue, voices map[string]bookVoiceOption, sampleOnly bool) error {
	wantVoices := len(d.Roles) + 1
	if script.Solo {
		wantVoices = 1
	}
	if len(d.Pages) != d.Idea.Count+1 || len(script.Pages) != len(d.Pages) || len(script.Voices) != wantVoices {
		return BadAuthRequest("请按当前书稿核对全书角色和页数")
	}
	for _, id := range script.Voices {
		if id != "" && voices[id].ID == "" {
			return BadAuthRequest("配音音色不可用，请重新选择")
		}
	}
	for i, lines := range script.Pages {
		if d.Pages[i].SafetyHold || d.PublishedHold {
			return BadAuthRequest("请先完成插画并处理适龄提示")
		}
		if sampleOnly && i > 1 && len(lines) == 0 {
			continue
		}
		if d.Pages[i].Wordless {
			if len(lines) != 0 {
				return BadAuthRequest("无字页不能添加配音")
			}
			continue
		}
		if len(lines) == 0 || len(lines) > 24 || i == 0 && (len(lines) != 1 || lines[0].Speaker != 0) {
			return BadAuthRequest("封面由旁白朗读，正文每页可分 1–24 段")
		}
		text := []rune(d.speechText(i))
		start := 0
		for j, line := range lines {
			if line.PauseMs != 0 && (j == 0 || line.PauseMs < 100 || line.PauseMs > 2000) {
				return BadAuthRequest("段前停顿须为 100 到 2000 毫秒，首段不设停顿")
			}
			if line.Speaker < 0 || line.Speaker >= len(script.Voices) || script.Voices[line.Speaker] == "" {
				return BadAuthRequest("请为每段文字确认说话人和音色")
			}
			if line.End <= start || line.End > len(text) || strings.TrimSpace(string(text[start:line.End])) == "" {
				return BadAuthRequest("台词分段无效，请重新核对")
			}
			start = line.End
		}
		if start != len(text) {
			return BadAuthRequest("台词必须覆盖本页全部文字")
		}
	}
	return nil
}

func (d *bookDocument) saveDialogue(script *bookDialogue, voices map[string]bookVoiceOption) error {
	if slices.ContainsFunc(d.Pages, func(p bookPage) bool { return p.Image == "" }) {
		return BadAuthRequest("请先完成插画")
	}
	if err := d.validateDialogue(script, voices, false); err != nil {
		return err
	}
	if n := d.Narration; n != nil && script.Solo && (n.Parts == nil || d.Dialogue.Solo) && n.Narrator.ID == script.Voices[0] {
		d.saveSoloLines(script)
		return nil
	}
	d.PageTakes = nil
	// 台词没有独立的可写文本。保存分工时仅清除音色或分段改变的片段。
	if n := d.Narration; n != nil && n.Parts != nil {
		timingChanged := false
		for i, p := range d.Pages {
			parts := n.Parts[p.ID]
			if len(parts) == 0 {
				continue
			}
			old, next := d.Dialogue.Pages[i], script.Pages[i]
			if len(old) != len(next) {
				delete(n.Parts, p.ID)
				continue
			}
			for j, line := range next {
				timingChanged = timingChanged || old[j] != line
				if old[j].End != line.End || j > 0 && old[j-1].End != next[j-1].End || d.Dialogue.Voices[old[j].Speaker] != script.Voices[line.Speaker] {
					parts[j] = bookAudio{}
				}
			}
			if !slices.ContainsFunc(parts, func(c bookAudio) bool { return c.StorageKey != "" }) {
				delete(n.Parts, p.ID)
			}
		}
		if len(n.Parts) == 0 {
			d.Narration = nil
		} else {
			n.Narrator = voices[script.Voices[0]].bookNarrator
			if timingChanged && d.narrationComplete() {
				d.Dirty = true
			}
		}
	}
	d.Dialogue = script
	return nil
}

func (d *bookDocument) lineText(page, index int) string {
	return d.Dialogue.lineText(d.speechText(page), page, index)
}

func (script *bookDialogue) lineText(text string, page, index int) string {
	lines := script.Pages[page]
	start := 0
	if index > 0 {
		start = lines[index-1].End
	}
	return strings.TrimSpace(string([]rune(text)[start:lines[index].End]))
}

func (n *bookNarration) hasPage(id string) bool {
	if n == nil {
		return false
	}
	if n.Parts == nil {
		return n.Clips[id].StorageKey != ""
	}
	parts := n.Parts[id]
	return len(parts) > 0 && !slices.ContainsFunc(parts, func(c bookAudio) bool { return c.StorageKey == "" })
}
