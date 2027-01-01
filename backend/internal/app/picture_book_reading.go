package app

import (
	"encoding/json"
	"errors"
	"slices"
	"time"

	"yingce/backend/internal/repository"
)

type PictureBookPosition struct {
	Version  int    `json:"version"`
	PageID   string `json:"pageId"`
	Finished bool   `json:"finished"`
}

type readingProgress struct {
	PictureBookPosition
	Page   int       `json:"page"`
	ReadAt time.Time `json:"readAt"`
}

func (s *Service) SavePictureBookPosition(user, id string, position PictureBookPosition) (*readingProgress, error) {
	asset, _, err := s.bookForUser(user, id)
	if err != nil {
		return nil, err
	}
	book, err := s.publishedBook(asset)
	if err != nil {
		return nil, err
	}
	if position.Version != book.Version {
		return nil, NewAppError(409, "已有新版，请重新打开绘本")
	}
	page := slices.IndexFunc(book.Pages, func(p readingPage) bool { return p.ID == position.PageID })
	if page < 0 || (position.Finished && page != len(book.Pages)-1) {
		return nil, BadAuthRequest("阅读页码或读完标记无效")
	}
	progress := readingProgress{PictureBookPosition: position, Page: page, ReadAt: time.Now().UTC()}
	raw, err := json.Marshal(progress)
	if err != nil {
		return nil, err
	}
	if err = s.repo.SaveReadingProgress(asset, string(raw)); err != nil {
		if errors.Is(err, repository.ErrBookChanged) {
			return nil, NewAppError(409, "绘本已更新，请重新打开")
		}
		return nil, err
	}
	return &progress, nil
}

type bookSeries struct {
	BookID  string `json:"bookId"`
	Version int    `json:"version"`
	Role    string `json:"role"`
}

type bookLead struct {
	bookRole
	Image string `json:"storageKey"`
}

// 角色和名单在生成分镜后固定。只从已入库版本取图，避免带出尚未确认的重画。
func (s *Service) seriesLead(user string, idea PictureBookIdea) (*bookLead, error) {
	source := idea.Series
	if source.BookID == "" || source.Role == "" || source.Version < 1 || idea.Original || idea.Nickname != source.Role {
		return nil, BadAuthRequest("请指定原书主角和新的故事想法")
	}
	asset, d, err := s.bookForUser(user, source.BookID)
	if err != nil {
		return nil, err
	}
	book, err := s.publishedBook(asset)
	if err != nil {
		return nil, err
	}
	if book.Version != source.Version {
		return nil, NewAppError(409, "原书已更新，请重新选取主角")
	}
	if d.Idea.Style != idea.Style {
		return nil, BadAuthRequest("系列故事应沿用原书画风")
	}
	role := slices.IndexFunc(d.Roles, func(r bookRole) bool { return r.Name == source.Role })
	if role < 0 {
		return nil, BadAuthRequest("原书没有这个角色")
	}
	lead := bookLead{bookRole: d.Roles[role]}
	fewest := len(d.Roles) + 1
	for _, p := range d.Pages[1:] {
		if len(p.Cast) >= fewest || !slices.Contains(p.Cast, source.Role) {
			continue
		}
		index := slices.IndexFunc(book.Pages, func(page readingPage) bool { return page.ID == p.ID })
		if index > 0 {
			lead.Image = book.Pages[index].Image
			fewest = len(p.Cast)
		}
	}
	if lead.Image == "" {
		return nil, BadAuthRequest("已入库内页缺少这个角色的参考图")
	}
	return &lead, nil
}
