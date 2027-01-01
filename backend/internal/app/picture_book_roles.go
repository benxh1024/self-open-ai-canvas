package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"yingce/backend/internal/assets"
	"yingce/backend/internal/model"
	"yingce/backend/internal/production"
	"yingce/backend/internal/repository"
)

type rolePortrait = assets.RolePortrait
type rolePortraits = assets.RolePortraits
type RoleProfile assets.RoleProfile

type roleSelection struct {
	ID      string `json:"id"`
	Version int    `json:"version"`
}

type characterLink struct {
	ID        string `json:"id"`
	VersionID string `json:"versionId"`
}

type RoleSave struct {
	VoiceVersionID string         `json:"voiceVersionId"`
	Link           *characterLink `json:"characterLink"`
	Enabled        *bool          `json:"enabled"`
	Revision       int            `json:"revision"`
	Profile        *RoleProfile   `json:"profile"`
	Source         *bookSeries    `json:"source"`
}

type RoleAction struct {
	Revision int    `json:"revision"`
	Action   string `json:"action"`
	MaxCost  *int64 `json:"maxCost"`
}

type roleCard struct {
	VoiceVersionID string         `json:"voiceVersionId"`
	ProfileID      string         `json:"profileId"`
	Disabled       bool           `json:"disabled"`
	Link           *characterLink `json:"characterLink"`
	roleSelection
	Revision   int          `json:"revision"`
	Profile    RoleProfile  `json:"profile"`
	Suggestion *RoleProfile `json:"suggestion,omitempty"`
	Source     *bookSeries  `json:"source,omitempty"`
	Stage      string       `json:"stage"`
	Error      string       `json:"error,omitempty"`
	Spent      int64        `json:"spent"`
	Books      []roleBook   `json:"books,omitempty"`
}
type roleBook struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

func (d *bookDocument) roleCard() roleCard {
	return roleCard{VoiceVersionID: firstNonEmpty(d.voiceVersionID, d.Link.VersionID), ProfileID: d.ID, Disabled: d.Archived, Link: d.Link, roleSelection: roleSelection{d.Link.ID, d.Version}, Revision: d.Revision, Profile: *d.Profile, Suggestion: d.Suggestion, Source: d.Source, Stage: d.Stage, Error: d.Error, Spent: d.Spent}
}

func (s *Service) PictureBookRoles(user string) ([]roleCard, error) {
	assets, err := s.repo.PictureBookAssets(user, model.PictureBookRoleKind, model.PictureBookKind)
	if err != nil {
		return nil, err
	}
	var docs []*bookDocument
	appearances := map[string][]roleBook{}
	titles := map[string]string{}
	for _, asset := range assets {
		if asset.Kind == model.PictureBookKind {
			var b struct {
				Idea  PictureBookIdea
				Title string
			}
			if err = json.Unmarshal([]byte(asset.PayloadJSON), &b); err != nil {
				return nil, err
			}
			titles[asset.ID] = b.Title
			for _, r := range b.Idea.Characters {
				appearances[r.ID] = append(appearances[r.ID], roleBook{asset.ID, b.Title})
			}
			continue
		}
		d, err := decodeRoleAsset(asset)
		if err != nil {
			return nil, err
		}
		docs = append(docs, d)
	}
	if err := s.loadRoleVoices(user, docs); err != nil {
		return nil, err
	}
	cards := make([]roleCard, len(docs))
	for i, d := range docs {
		c := d.roleCard()
		cards[i] = c
		cards[i].Books = appearances[c.ID]
		if c.Source != nil && titles[c.Source.BookID] != "" {
			cards[i].Books = append(cards[i].Books, roleBook{c.Source.BookID, titles[c.Source.BookID]})
		}
	}
	return cards, nil
}

func decodeRoleAsset(asset model.Asset) (*bookDocument, error) {
	var d bookDocument
	if err := json.Unmarshal([]byte(asset.PayloadJSON), &d); err != nil {
		return nil, err
	}
	if d.Profile == nil || d.ID != asset.ID || d.Link == nil || d.Link.ID == "" || d.Link.ID != asset.CharacterAssetID || d.Link.VersionID == "" {
		return nil, errors.New("角色基础档案或绘本设定缺失")
	}
	return &d, nil
}

func (s *Service) roleForUser(user, id string) (*model.Asset, *bookDocument, error) {
	a, err := s.repo.BookProfile(user, id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil, NotFound("角色不存在")
	}
	if err != nil {
		return nil, nil, err
	}
	d, err := decodeRoleAsset(*a)
	return a, d, err
}

func (p *RoleProfile) normalize() error {
	p.Name = strings.TrimSpace(p.Name)
	p.Look = strings.TrimSpace(p.Look)
	p.Traits = strings.TrimSpace(p.Traits)
	p.Relations = strings.TrimSpace(p.Relations)
	if p.Name == "" || p.Look == "" || utf8.RuneCountInString(p.Name) > 20 || utf8.RuneCountInString(p.Look) > 200 {
		return BadAuthRequest("请填写角色名（最多 20 字）和形象描述（最多 200 字）")
	}
	if bookStyles[p.Style] == "" || utf8.RuneCountInString(p.Traits) > 200 || utf8.RuneCountInString(p.Relations) > 200 {
		return BadAuthRequest("请选择画风，性格和关系各不超过 200 字")
	}
	if p.Variants.ImageFor(p.Style) != "" {
		return BadAuthRequest("当前画风只能指定一张参考图")
	}
	for _, image := range []string{p.Image, p.Variants.Watercolor.Image, p.Variants.Clay.Image, p.Variants.Crayon.Image} {
		if image != "" && (!strings.HasPrefix(image, "resource:") || len(image) <= 9 || len(image) > 45) {
			return BadAuthRequest("请选择已上传的参考图")
		}
	}
	return nil
}

// 同一书内角色由来源和角色名确定。锁住来源后再检查，避免多个页面重复建档。
func (src bookSeries) checkRoleImport(repo *repository.Repository, user string) error {
	book, err := repo.LockRoleSource(user, src.BookID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return NotFound("原书不存在")
	}
	if err != nil {
		return err
	}
	var doc bookDocument
	if err = json.Unmarshal([]byte(book.PayloadJSON), &doc); err != nil {
		return err
	}
	if doc.Version != src.Version || doc.PublishedHold {
		return NewAppError(409, "原书已更新或不可用，请重新打开")
	}
	for _, p := range doc.Profiles {
		if p.Name == src.Role {
			return NewAppError(409, "这位角色已有基础档案，请从我的角色选择")
		}
	}
	rows, err := repo.PictureBookAssets(user, model.PictureBookRoleKind)
	if err != nil {
		return err
	}
	for _, row := range rows {
		var saved struct{ Source *bookSeries }
		if err = json.Unmarshal([]byte(row.PayloadJSON), &saved); err != nil {
			return err
		}
		if saved.Source != nil && saved.Source.BookID == src.BookID && saved.Source.Role == src.Role {
			return NewAppError(409, "本书角色已保存，请前往我的角色查看或恢复")
		}
	}
	return nil
}

func (s *Service) SavePictureBookRole(user, id string, req RoleSave) (roleCard, error) {
	var zero roleCard
	if user == "" {
		return zero, Unauthorized("请先登录")
	}
	var a *model.Asset
	var d *bookDocument
	if id == "" {
		if req.Revision != 0 || req.Enabled != nil || req.VoiceVersionID != "" && req.Link == nil {
			return zero, BadAuthRequest("新角色不能指定修订号或启用状态")
		}
		a = &model.Asset{ID: newID(), UserID: user, CreatedBy: user, Category: model.AssetCategoryCharacter, Kind: model.PictureBookRoleKind, CreatedAt: time.Now().UTC()}
		d = &bookDocument{PictureBook: PictureBook{ID: a.ID}}
		if src := req.Source; src != nil {
			if req.Profile != nil {
				return zero, BadAuthRequest("从书中保存时不能覆盖角色")
			}
			_, book, err := s.bookForUser(user, src.BookID)
			if err != nil {
				return zero, err
			}
			lead, err := s.seriesLead(user, PictureBookIdea{Series: src, Nickname: src.Role, Style: book.Idea.Style})
			if err != nil {
				return zero, err
			}
			req.Profile = &RoleProfile{Name: lead.Name, Look: lead.Look, Style: book.Idea.Style, Image: lead.Image}
			d.Source = src
		}
	} else {
		var err error
		a, d, err = s.roleForUser(user, id)
		if err != nil {
			return zero, err
		}
		if d.Job != nil || d.Revision != req.Revision {
			return zero, NewAppError(409, "角色已更新或正在生成，请重新打开")
		}
		if req.Source != nil {
			return zero, BadAuthRequest("不能更改角色来源")
		}
	}
	if req.Enabled != nil {
		if req.Profile != nil || req.Link != nil || req.VoiceVersionID != "" || d.Suggestion != nil {
			return zero, BadAuthRequest("请先保存角色设定或处理生成结果")
		}
		if d.Archived == *req.Enabled {
			d.Archived = !*req.Enabled
			if err := s.commitBook(a, d, bookWrite{}); err != nil {
				return zero, err
			}
		}
		if err := s.loadRoleVoices(user, []*bookDocument{d}); err != nil {
			return zero, err
		}
		return d.roleCard(), nil
	}
	if d.Archived {
		return zero, NewAppError(409, "请先恢复绘本角色")
	}
	if req.Profile == nil {
		return zero, BadAuthRequest("缺少角色资料")
	}
	if err := req.Profile.normalize(); err != nil {
		return zero, err
	}
	p := req.Profile
	if p.SpeechVoiceID != "" || p.SpeechVoiceName != "" {
		return zero, BadAuthRequest("请使用声音库中的角色声音")
	}
	p.VoiceID = strings.TrimSpace(p.VoiceID)
	p.VoiceName = ""
	if p.VoiceID != "" {
		voice, err := s.resolveVoiceProfile(user, p.VoiceID, "", "")
		if err != nil {
			return zero, err
		}
		p.VoiceID, p.VoiceName = voice.ID, voice.Name
	}
	if req.Link != nil && (req.Source != nil || req.Link.ID == "" || req.Link.VersionID == "" || id != "" && req.Link.ID != id) {
		return zero, BadAuthRequest("请选择同一角色的有效基础版本")
	}
	changed := id == "" || *d.Profile != *p || req.Link != nil && *d.Link != *req.Link
	create := id == "" && req.Link == nil
	if create {
		d.Link = &characterLink{ID: newID(), VersionID: newID()}
	} else if req.Link != nil {
		d.Link = req.Link
	}
	a.CharacterAssetID = d.Link.ID
	write := bookWrite{link: req.Link, createCharacter: create}
	d.Profile = p
	if !create {
		if err := s.prepareRoleVoice(user, d, req.VoiceVersionID, &write); err != nil {
			return zero, err
		}
	}
	write.publish = changed || write.character != nil
	if !write.publish && req.Link == nil && d.Suggestion == nil && d.Error == "" {
		return d.roleCard(), nil
	}
	d.Title, d.Suggestion, d.Error, d.Stage = p.Name, nil, "", "ready"
	if err := s.commitBook(a, d, write); err != nil {
		return zero, err
	}
	return d.roleCard(), nil
}

func (s *Service) ApplyRoleAction(user, id string, req RoleAction, quote bool) (any, error) {
	a, d, err := s.roleForUser(user, id)
	if err != nil {
		return nil, err
	}
	if d.Archived || d.Revision != req.Revision || d.Job != nil || d.Suggestion != nil {
		return nil, NewAppError(409, "角色状态已变化，请先处理生成结果")
	}
	if req.Action != "profile" && req.Action != "portrait" {
		return nil, BadAuthRequest("请选择补全设定或绘制形象")
	}
	job, err := s.planBookJob(user, d, PictureBookAction{Action: req.Action})
	if err != nil {
		return nil, err
	}
	if quote {
		return job.Quote, nil
	}
	if req.MaxCost == nil || *req.MaxCost != job.Quote.Amount {
		return nil, NewAppError(409, "请重新确认费用")
	}
	d.Job, d.Error = job, ""
	d.nextBookStep()
	if err = s.commitBook(a, d, bookWrite{}); err != nil {
		return nil, err
	}
	return d.roleCard(), nil
}

func (d *bookDocument) applyProfile(text string) error {
	raw, err := production.ExtractJSONObject(text)
	var out struct {
		Look, Traits string
		Unsafe       bool
	}
	if err != nil || json.Unmarshal([]byte(raw), &out) != nil || out.Unsafe || strings.TrimSpace(out.Traits) == "" {
		return BadAuthRequest("未生成可用的儿童角色设定，请检查描述")
	}
	candidate := *d.Profile
	candidate.Look, candidate.Traits = out.Look, out.Traits
	if err = candidate.normalize(); err != nil {
		return err
	}
	d.Suggestion = &candidate
	return nil
}

func (s *Service) selectedProfiles(user string, idea PictureBookIdea) ([]RoleProfile, error) {
	if idea.Series != nil || len(idea.Characters) == 0 || len(idea.Characters) > 12 {
		return nil, BadAuthRequest("请选择 1–12 个角色，不可同时使用系列入口")
	}
	names := map[string]bool{}
	docs := make([]*bookDocument, 0, len(idea.Characters))
	for _, sel := range idea.Characters {
		_, r, err := s.roleForUser(user, sel.ID)
		if err != nil {
			return nil, err
		}
		if r.Archived || sel.Version != r.Version {
			return nil, NewAppError(409, "角色已更新，请重新选择")
		}
		if names[r.Profile.Name] {
			return nil, BadAuthRequest("同一本书里的角色不能同名")
		}
		names[r.Profile.Name] = true
		docs = append(docs, r)
	}
	if err := s.loadRoleVoices(user, docs); err != nil {
		return nil, err
	}
	profiles := make([]RoleProfile, 0, len(docs))
	for _, r := range docs {
		p := r.Profile.forBook(idea.Style)
		if p.VoiceID != "" {
			if _, err := s.resolveVoiceProfile(user, p.VoiceID, "", ""); err != nil {
				return nil, err
			}
		}
		profiles = append(profiles, p)
	}
	return profiles, nil
}

// 书稿只固定本书用到的一张参考图，不把其他画风的资源带到作品中。
func (p RoleProfile) forBook(style string) RoleProfile {
	if image := p.Variants.ImageFor(style); image != "" {
		p.Style, p.Image = style, image
	}
	p.Variants = rolePortraits{}
	return p
}

func (d *bookDocument) validateReferences(repo *repository.Repository, user string, creating bool) error {
	var ids []string
	add := func(img string) {
		id := strings.TrimPrefix(img, "resource:")
		if id != "" && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	if creating {
		for _, p := range d.Pages {
			add(p.Image)
		}
		if d.Lead != nil {
			add(d.Lead.Image)
		}
		for _, p := range d.Profiles {
			add(p.Image)
		}
	}
	if d.Profile != nil {
		add(d.Profile.Image)
		add(d.Profile.Variants.Watercolor.Image)
		add(d.Profile.Variants.Crayon.Image)
		add(d.Profile.Variants.Clay.Image)
	}
	if len(ids) == 0 {
		return nil
	}
	images, err := repo.PictureBookResources(user, ids)
	if err != nil {
		return err
	}
	if len(images) != len(ids) {
		return BadAuthRequest("角色参考图不存在或不可用")
	}
	for _, image := range images {
		if image.Status != model.ResourceStatusReady || !strings.HasPrefix(image.MimeType, "image/") {
			return BadAuthRequest("角色参考图未就绪")
		}
	}
	return nil
}

func (d *bookDocument) rosterPrompt() string {
	if len(d.Profiles) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("\n以下是家长选定的角色资料。必须全部列入 roles 并各自在正文至少出镜一次，第一位为主角，第一页必须出场。严格保留名字和外形，性格与关系用于编排剧情。")
	if d.Idea.OnlySelected {
		b.WriteString("不得增加其他角色。")
	}
	for _, p := range d.Profiles {
		fmt.Fprintf(&b, "\n名字 %q，外形 %q，性格喜好 %q，关系 %q。", p.Name, p.Look, p.Traits, p.Relations)
	}
	return b.String()
}

func (d *bookDocument) applyRoster(roles []bookRole, pages []bookPage) error {
	if len(d.Profiles) == 0 {
		return nil
	}
	if roles[0].Name != d.Profiles[0].Name || !slices.Contains(pages[1].Cast, d.Profiles[0].Name) {
		return BadAuthRequest("主角未按设定开场，请检查故事")
	}
	if d.Idea.OnlySelected && len(roles) != len(d.Profiles) {
		return BadAuthRequest("故事角色与选定名单不符")
	}
	for _, p := range d.Profiles {
		index := slices.IndexFunc(roles, func(r bookRole) bool { return r.Name == p.Name })
		if index < 0 || !slices.ContainsFunc(pages[1:], func(page bookPage) bool { return slices.Contains(page.Cast, p.Name) }) {
			return BadAuthRequest("故事中缺少选定角色：" + p.Name)
		}
		roles[index].Look = p.Look
	}
	return nil
}
