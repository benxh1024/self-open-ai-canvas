package app

import (
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"
)

// 模型按物品规划交接，书稿按页保存，避免同一页和全书各存一份状态。
type bookPropTrack struct {
	Name   string
	States []struct {
		Holder  *string
		State   string
		Visible *bool
	}
}

func applyBookProps(pages []bookPage, roles map[string]bool, tracks []bookPropTrack) error {
	if tracks == nil || len(tracks) > 4 {
		return BadAuthRequest("请重新生成完整的道具清单")
	}
	names := make(map[string]bool)
	for _, track := range tracks {
		name := track.Name
		if name == "" || strings.TrimSpace(name) != name || utf8.RuneCountInString(name) > 30 || names[name] || len(track.States) != len(pages) {
			return BadAuthRequest("道具名称重复或缺少逐页状态，请重新制作")
		}
		names[name] = true
		for i, s := range track.States {
			if s.Visible == nil || s.Holder == nil || strings.TrimSpace(s.State) == "" || utf8.RuneCountInString(s.State) > 60 {
				return BadAuthRequest("道具状态不完整，请重新制作")
			}
			holder := *s.Holder
			if holder != "" && (!roles[holder] || (*s.Visible && !slices.Contains(pages[i].Cast, holder))) {
				return BadAuthRequest("道具持有人与出场名单不符，请重新制作")
			}
			pages[i].Props = append(pages[i].Props, bookProp{Name: name, Holder: holder, Visible: *s.Visible, State: s.State})
		}
	}
	return nil
}

func (p bookPage) propGuide() string {
	if len(p.Props) == 0 {
		return ""
	}
	var lines []string
	for _, item := range p.Props {
		visibility := "入画"
		if !item.Visible {
			visibility = "完全不入画"
		}
		holder := "无人持有"
		if item.Holder != "" {
			holder = item.Holder + "持有"
		}
		lines = append(lines, fmt.Sprintf("%s（%s，%s，%s）", item.Name, visibility, holder, item.State))
	}
	return "道具：" + strings.Join(lines, "、") + "。"
}

func (d *bookDocument) storyboard() string {
	var plan strings.Builder
	for i, p := range d.Pages {
		fmt.Fprintf(&plan, "第%d页 出场%q，分镜%q。%s\n", i, p.Cast, p.Scene, p.propGuide())
	}
	return plan.String()
}

// 同一阵容内优先选择道具入镜、归属和形态相符的图，平分时保留最早的内页。
func (d *bookDocument) bookReference() string {
	if d.Page == 1 && d.Lead != nil {
		return d.Lead.Image
	}
	target := d.Pages[d.Page]
	best, cost := 1, 3*len(target.Props)+1
pages:
	for i := 1; i < len(d.Pages); i++ {
		p := d.Pages[i]
		if i == d.Page || p.Image == "" || len(p.Cast) != len(target.Cast) || p.Review != nil && p.Review.Issue != "" && !p.Review.Kept {
			continue
		}
		for _, name := range target.Cast {
			if !slices.Contains(p.Cast, name) {
				continue pages
			}
		}
		diff := 0
		for j, item := range target.Props {
			source := p.Props[j]
			switch {
			case source.Visible != item.Visible:
				diff += 3
			case item.Visible && source.Holder != item.Holder:
				diff += 2
			case item.Visible && source.State != item.State:
				diff++
			}
		}
		if diff < cost {
			best, cost = i, diff
		}
	}
	return d.Pages[best].Image
}
