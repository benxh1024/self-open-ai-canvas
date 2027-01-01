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
	Voices []string     `json:"voices"`
	Pages  [][]bookLine `json:"pages"`
}

func (d *bookDocument) speechText(page int) string {
	if page == 0 {
		return d.Title
	}
	return d.Pages[page].Text
}

func (d *bookDocument) saveDialogue(script *bookDialogue, voices map[string]bookVoiceOption) error {
	if len(d.Pages) != d.Idea.Count+1 || len(script.Pages) != len(d.Pages) || len(script.Voices) != len(d.Roles)+1 {
		return BadAuthRequest("请按当前书稿核对全书角色和页数")
	}
	for _, id := range script.Voices {
		if id != "" && voices[id].ID == "" {
			return BadAuthRequest("配音音色不可用，请重新选择")
		}
	}
	for i, lines := range script.Pages {
		if d.Pages[i].Image == "" || d.Pages[i].SafetyHold || d.PublishedHold {
			return BadAuthRequest("请先完成插画并处理适龄提示")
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
	// 台词没有独立的可写文本。改字时整页失效，换声音时仅清除声音或分段改变的片段。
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
	lines := d.Dialogue.Pages[page]
	start := 0
	if index > 0 {
		start = lines[index-1].End
	}
	return strings.TrimSpace(string([]rune(d.speechText(page))[start:lines[index].End]))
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
