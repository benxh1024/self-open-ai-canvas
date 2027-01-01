package app

import (
	"strings"
	"time"
	"unicode/utf8"

	"yingce/backend/internal/model"
)

type PictureBookCopy struct {
	Revision int    `json:"revision"`
	Mode     string `json:"mode"`
	Style    string `json:"style"`
	Story    string `json:"story"`
	Original bool   `json:"original"`
}

// 只从本人指定修订的工作稿取材。新书与原稿共享只读图片资源，独立管理页码、任务、账单与发布历史。
func (s *Service) CopyPictureBook(user, id string, req PictureBookCopy) (*PictureBook, error) {
	_, source, err := s.bookForUser(user, id)
	if err != nil {
		return nil, err
	}
	if source.Job != nil || req.Revision != source.Revision {
		return nil, NewAppError(409, "书稿已改变，请重新打开后再复制")
	}
	if req.Mode != "replan" && (req.Story != "" || req.Original) {
		return nil, BadAuthRequest("只有重新编写故事时可以指定新要求")
	}
	if req.Mode != "restyle" && req.Style != "" {
		return nil, BadAuthRequest("只有更换画风时可以指定新画风")
	}
	a := model.Asset{ID: newID(), UserID: user, CreatedBy: user, Kind: model.PictureBookKind, Category: model.AssetCategoryOther, CreatedAt: time.Now().UTC()}
	d := bookDocument{PictureBook: PictureBook{ID: a.ID, Idea: source.Idea, Profiles: source.Profiles, Stage: "draft", Pages: []bookPage{}}, Lead: source.Lead}
	switch req.Mode {
	case "replan":
		d.ReadingStyle = newBookReadingStyle()
		story := strings.TrimSpace(req.Story)
		if story == "" || utf8.RuneCountInString(story) > 2400 {
			return nil, BadAuthRequest("请填写 1–2400 字的故事要求")
		}
		d.Idea.Story, d.Idea.Original = story, req.Original
		if d.Idea.Series != nil && req.Original {
			return nil, BadAuthRequest("系列故事需按选定主角改编")
		}
		title := []rune(strings.Join(strings.Fields(story), " "))
		d.Title = string(title[:min(len(title), 30)])
	case "copy", "restyle":
		if len(source.Pages) != source.Idea.Count+1 {
			return nil, BadAuthRequest("请先完成分镜")
		}
		d.Title, d.Character, d.Roles = source.Title, source.Character, source.Roles
		d.ReadingStyle = source.ReadingStyle
		d.Dirty = true
		if req.Mode == "restyle" {
			if bookStyles[req.Style] == "" || req.Style == source.Idea.Style {
				return nil, BadAuthRequest("请选择不同的画风")
			}
			d.Idea.Style = req.Style
		}
		for _, p := range source.Pages {
			p.ID = newID()
			p.Previous, p.Proposal, p.PreviousUnsafe = "", "", false
			if req.Mode == "restyle" {
				p.Image, p.Review, p.CheckImage = "", nil, false
			}
			d.Pages = append(d.Pages, p)
		}
		d.endBookEdit()
		if d.Pages[1].Image == "" {
			d.Stage = "draft"
		}
	default:
		return nil, BadAuthRequest("请选择另存方式")
	}
	if err = s.commitBook(&a, &d, bookWrite{}); err != nil {
		return nil, err
	}
	return &d.PictureBook, nil
}
