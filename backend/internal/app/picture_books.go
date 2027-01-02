package app

import (
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"yingce/backend/internal/assets"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

var bookStyles = map[string]string{
	"watercolor": "温暖水彩与彩铅，柔和晕染、纸张肌理、圆润造型",
	"crayon":     "儿童蜡笔画，稚拙线条、厚实的彩色蜡笔笔触、大块明亮色彩",
	"clay":       "手工黏土立体微缩场景，柔软质感、圆润轮廓、柔光",
}

type PictureBookIdea struct {
	Story        string          `json:"story"`
	Nickname     string          `json:"nickname"`
	Style        string          `json:"style"`
	Count        int             `json:"count"`
	Original     bool            `json:"original"`
	Characters   []roleSelection `json:"characters,omitempty"`
	OnlySelected bool            `json:"onlySelected,omitempty"`
	Series       *bookSeries     `json:"series,omitempty"`
}

type PictureBookAction struct {
	EmphasizeEnding    bool              `json:"emphasizeEnding,omitempty"`
	ImageRoute         string            `json:"imageRoute,omitempty"`
	CoverOnly          bool              `json:"coverOnly,omitempty"`
	Production         *bookProduction   `json:"production,omitempty"`
	ReadingStyle       *bookReadingStyle `json:"readingStyle,omitempty"`
	ReplacePending     bool              `json:"replacePending,omitempty"`
	SplitAt            []int             `json:"splitAt,omitempty"`
	Line               *int              `json:"line,omitempty"`
	StartMs            *int64            `json:"startMs,omitempty"`
	Starts             []bookLineStart   `json:"starts,omitempty"`
	Dialogue           *bookDialogue     `json:"dialogue,omitempty"`
	Multi              bool              `json:"multi,omitempty"`
	NarratorID         string            `json:"narratorId,omitempty"`
	Pages              []int             `json:"pages,omitempty"`
	Revision           int               `json:"revision"`
	Action             string            `json:"action"`
	Page               int               `json:"page"`
	Text               string            `json:"text"`
	MaxCost            *int64            `json:"maxCost"`
	Tone               string            `json:"tone"`
	PauseBeforePublish bool              `json:"pauseBeforePublish"`
}

type bookRole struct {
	Name string `json:"name"`
	Look string `json:"look"`
}

type bookReview struct {
	Issue      string `json:"issue"`
	Suggestion string `json:"suggestion"`
	Severity   string `json:"severity,omitempty"`
	Kept       bool   `json:"kept,omitempty"`
}

type bookProp struct {
	Name    string `json:"name"`
	Holder  string `json:"holder"`
	State   string `json:"state"`
	Visible bool   `json:"visible"`
}

type bookPage struct {
	ID             string      `json:"id"`
	Text           string      `json:"text"`
	Scene          string      `json:"scene"`
	Image          string      `json:"storageKey"`
	PreviousUnsafe bool        `json:"previousUnsafe,omitempty"`
	Previous       string      `json:"previousStorageKey,omitempty"`
	Cast           []string    `json:"cast"`
	Props          []bookProp  `json:"props,omitempty"`
	Proposal       string      `json:"proposal,omitempty"`
	Review         *bookReview `json:"review,omitempty"`
	Wordless       bool        `json:"wordless,omitempty"`
	CheckImage     bool        `json:"checkImage,omitempty"`
	SafetyHold     bool        `json:"safetyHold,omitempty"`
	Notice         string      `json:"notice,omitempty"`
}

type bookWork struct {
	Combined         bool   `json:"combined,omitempty"`
	Budget           int64  `json:"budget,omitempty"`
	RemainingBudget  *int64 `json:"remainingBudget,omitempty"`
	Action           string `json:"action"`
	Done             int    `json:"done"`
	Total            int    `json:"total"`
	RemainingSeconds int64  `json:"remainingSeconds,omitempty"`
}

type PictureBook struct {
	ImageRoute      string                     `json:"imageRoute,omitempty"`
	SpeechNotes     map[string]*bookSpeechNote `json:"speechNotes,omitempty"`
	PageTakes       map[string]bookPageTake    `json:"pageTakes,omitempty"`
	PlannedNarrator string                     `json:"plannedNarrator,omitempty"`
	ReadingStyle    *bookReadingStyle          `json:"readingStyle,omitempty"`
	Dialogue        *bookDialogue              `json:"dialogue,omitempty"`
	Narration       *bookNarration             `json:"narration,omitempty"`
	Family          bool                       `json:"family,omitempty"`
	Archived        bool                       `json:"archived,omitempty"`
	PublishedHold   bool                       `json:"publishedHold,omitempty"`
	Work            *bookWork                  `json:"work,omitempty"`
	ID              string                     `json:"id"`
	Revision        int                        `json:"revision"`
	Version         int                        `json:"version"`
	Idea            PictureBookIdea            `json:"idea"`
	Title           string                     `json:"title"`
	Character       string                     `json:"character"`
	Profiles        []RoleProfile              `json:"profiles,omitempty"`
	Roles           []bookRole                 `json:"roles,omitempty"`
	Pages           []bookPage                 `json:"pages"` // 封面下标为 0，内页下标与阅读页码相同。
	Stage           string                     `json:"stage"`
	Page            int                        `json:"page"`
	Error           string                     `json:"error,omitempty"`
	Dirty           bool                       `json:"dirty"`
	Spent           int64                      `json:"spent"`
}

type bookDocument struct {
	PictureBook
	voiceVersionID string
	Link           *characterLink `json:"characterLink,omitempty"`
	Profile        *RoleProfile   `json:"profile,omitempty"`
	Suggestion     *RoleProfile   `json:"suggestion,omitempty"`
	Source         *bookSeries    `json:"source,omitempty"`
	Lead           *bookLead      `json:"lead,omitempty"`
	Favorite       bool           `json:"favorite,omitempty"`
	PublishedCover string         `json:"publishedCover,omitempty"`
	Job            *bookJob       `json:"job,omitempty"`
}

type bookCard struct {
	PublishedHold bool             `json:"publishedHold,omitempty"`
	Work          *bookWork        `json:"work,omitempty"`
	Family        bool             `json:"family"`
	Progress      *readingProgress `json:"progress,omitempty"`
	Revision      int              `json:"revision"`
	Favorite      bool             `json:"favorite"`
	Archived      bool             `json:"archived"`
	Busy          bool             `json:"busy"`
	Completed     int              `json:"completed"`
	ID            string           `json:"id"`
	Title         string           `json:"title"`
	Cover         string           `json:"cover"`
	Count         int              `json:"count"`
	Stage         string           `json:"stage"`
	Version       int              `json:"version"`
	Dirty         bool             `json:"dirty"`
}

type readingPage struct {
	Lines    []bookLine `json:"lines,omitempty"`
	Wordless bool       `json:"wordless,omitempty"`
	ID       string     `json:"id"`
	Text     string     `json:"text"`
	Image    string     `json:"storageKey"`
}

type readingBook struct {
	ReadingStyle *bookReadingStyle `json:"readingStyle,omitempty"`
	Narration    *bookNarration    `json:"narration,omitempty"`
	Progress     *readingProgress  `json:"progress,omitempty"`
	Format       int               `json:"format"`
	ID           string            `json:"id"`
	Version      int               `json:"version"`
	Title        string            `json:"title"`
	Language     string            `json:"language"`
	Pages        []readingPage     `json:"pages"`
}

func (s *Service) CreatePictureBook(user string, idea PictureBookIdea) (*PictureBook, error) {
	if strings.TrimSpace(user) == "" {
		return nil, Unauthorized("请先登录")
	}
	idea.Story = strings.TrimSpace(idea.Story)
	idea.Nickname = strings.TrimSpace(idea.Nickname)
	if idea.Story == "" || utf8.RuneCountInString(idea.Story) > 2400 || utf8.RuneCountInString(idea.Nickname) > 20 {
		return nil, BadAuthRequest("请填写 1–2400 字的故事，昵称最多 20 字")
	}
	if bookStyles[idea.Style] == "" || (idea.Count != 8 && idea.Count != 12) {
		return nil, BadAuthRequest("请选择画风和篇幅")
	}
	now := time.Now().UTC()
	asset := model.Asset{ID: newID(), UserID: user, CreatedBy: user, Category: model.AssetCategoryOther, Kind: model.PictureBookKind, CreatedAt: now}
	title := []rune(strings.Join(strings.Fields(idea.Story), " "))
	d := bookDocument{PictureBook: PictureBook{ID: asset.ID, ReadingStyle: newBookReadingStyle(), Idea: idea, Title: string(title[:min(len(title), 30)]), Stage: "draft", Pages: []bookPage{}}}
	if len(idea.Characters) > 0 || idea.OnlySelected {
		profiles, err := s.selectedProfiles(user, idea)
		if err != nil {
			return nil, err
		}
		d.Profiles = profiles
		d.Idea.Nickname = profiles[0].Name
	}
	if idea.Series != nil {
		lead, err := s.seriesLead(user, idea)
		if err != nil {
			return nil, err
		}
		d.Lead = lead
	}
	if err := s.commitBook(&asset, &d, bookWrite{}); err != nil {
		return nil, err
	}
	return &d.PictureBook, nil
}

func (s *Service) bookForUser(user, id string) (*model.Asset, *bookDocument, error) {
	asset, err := s.repo.AssetForUser(user, id)
	if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && asset.Kind != model.PictureBookKind) {
		return nil, nil, NotFound("绘本不存在")
	}
	if err != nil {
		return nil, nil, err
	}
	var d bookDocument
	if err = json.Unmarshal([]byte(asset.PayloadJSON), &d); err != nil {
		return nil, nil, err
	}
	return asset, &d, nil
}

// 只在读取时估算，不回写书稿，也不把旧页或样张算进本轮。
func (d *bookDocument) productionProgress(now time.Time) *bookWork {
	if d.Job == nil || d.Job.Batch == nil || d.Error != "" || d.Stage == "binding" {
		return nil
	}
	batch := d.Job.Batch
	total := d.Job.Quote.Images + d.Job.Quote.Checks + max(d.Job.Quote.AudioPages, d.Job.Quote.AudioSegments)
	progress := &bookWork{Action: d.Job.Action, Done: batch.Done, Total: total}
	if batch.Total > 0 {
		progress.Total, progress.Combined = batch.Total, true
		total = batch.Total
	}
	if d.Job.Speech != nil && d.Job.Speech.Remaining != nil {
		progress.Budget = d.Job.Quote.Amount
		progress.RemainingBudget = d.Job.Speech.Remaining
	}
	if batch.Done > 0 && batch.LastDone.After(batch.Started) {
		average := batch.LastDone.Sub(batch.Started) / time.Duration(batch.Done)
		remaining := batch.LastDone.Add(average * time.Duration(total-batch.Done)).Sub(now)
		if remaining > 0 {
			progress.RemainingSeconds = int64(remaining / time.Second)
		}
	}
	return progress
}

func (s *Service) PictureBookDraft(user, id string) (*PictureBook, error) {
	_, d, err := s.bookForUser(user, id)
	if err != nil {
		return nil, err
	}
	d.Work = d.productionProgress(time.Now())
	return &d.PictureBook, nil
}

func (s *Service) ReadPictureBook(user, id string, family bool) (*readingBook, error) {
	asset, d, err := s.bookForUser(user, id)
	if err != nil {
		return nil, err
	}
	if family && !d.Family {
		return nil, NotFound("亲子书架中没有这本书")
	}
	book, err := s.publishedBook(asset)
	if err != nil {
		return nil, err
	}
	if asset.ReadingProgressJSON != "" {
		if err = json.Unmarshal([]byte(asset.ReadingProgressJSON), &book.Progress); err != nil {
			return nil, err
		}
	}
	return book, nil
}

func (s *Service) publishedBook(asset *model.Asset) (*readingBook, error) {
	if asset.PrimaryVersionID == "" {
		return nil, NotFound("成书不存在")
	}
	version, err := s.repo.AssetVersion(asset.PrimaryVersionID)
	if err != nil {
		return nil, err
	}
	if version.AssetID != asset.ID || version.Status != model.AssetVersionStatusConfirmed {
		return nil, NotFound("成书不存在")
	}
	var book readingBook
	if err = json.Unmarshal([]byte(version.DefinitionJSON), &book); err != nil {
		return nil, err
	}
	return &book, nil
}

func (s *Service) PictureBookList(user string, published, family bool) ([]bookCard, error) {
	published = published || family
	books, err := s.repo.PictureBookAssets(user, model.PictureBookKind)
	if err != nil {
		return nil, err
	}
	cards := make([]bookCard, 0, len(books))
	for _, asset := range books {
		var d bookDocument
		if err = json.Unmarshal([]byte(asset.PayloadJSON), &d); err != nil {
			return nil, err
		}
		if (published && asset.PrimaryVersionID == "") || (family && !d.Family) {
			continue
		}
		card := bookCard{
			Family: d.Family, PublishedHold: d.PublishedHold,
			ID: asset.ID, Title: d.Title, Count: d.Idea.Count, Stage: d.Stage, Version: d.Version, Dirty: d.Dirty,
			Revision: d.Revision, Favorite: d.Favorite, Archived: d.Archived, Busy: d.Job != nil,
		}
		if published {
			if asset.ReadingProgressJSON != "" {
				if err = json.Unmarshal([]byte(asset.ReadingProgressJSON), &card.Progress); err != nil {
					return nil, err
				}
			}
			card.Title, card.Cover, card.Stage, card.Dirty = asset.Title, d.PublishedCover, "ready", false
			card.Completed = card.Count + 1
		} else if len(d.Pages) > 1 {
			card.Work = d.productionProgress(time.Now())
			card.Cover = firstNonEmpty(d.Pages[0].Image, d.Pages[1].Image)
			for _, p := range d.Pages {
				if d.Stage == "checking" && p.Review != nil || d.Stage != "checking" && p.Image != "" {
					card.Completed++
				}
			}
		}
		cards = append(cards, card)
	}
	return cards, nil
}

func (s *Service) ApplyPictureBookAction(user, id string, req PictureBookAction, quote bool) (any, error) {
	asset, d, err := s.bookForUser(user, id)
	if err != nil {
		return nil, err
	}
	if d.Job != nil || d.Revision != req.Revision {
		return nil, NewAppError(409, "绘本进度已变化，请重新打开")
	}
	if req.CoverOnly && req.Action != "finish" {
		return nil, BadAuthRequest("仅续作插画时可以只做封面")
	}
	if req.ImageRoute != "" && req.Action != "finish" && (req.Action != "repair" || req.ImageRoute != d.ImageRoute) {
		return nil, BadAuthRequest("修复时只能沿用本书已选择的插画渠道或自动选择")
	}
	if req.Production != nil && req.Action != "finish" && req.Action != "voiceSample" {
		return nil, BadAuthRequest("请在有声样张或整本制作中设置讲述方式")
	}
	speech := req.Action == "narratePage" || req.Action == "narrateBook"
	if (req.Action == "saveReadingStyle") != (req.ReadingStyle != nil) {
		return nil, BadAuthRequest("请单独保存朗读风格")
	}
	if (req.Action == "setLineStart") != (req.StartMs != nil) {
		return nil, BadAuthRequest("请单独保存播放起点")
	}
	if (req.Action == "setLineStarts") != (req.Starts != nil) {
		return nil, BadAuthRequest("请单独提交批量优化的起点")
	}
	if req.SplitAt != nil && (req.Action != "narratePage" || !req.Multi || req.Page == 0 || req.Line == nil || len(req.SplitAt) == 0) {
		return nil, BadAuthRequest("按句修复须指定已录旁白和拆分位置")
	}
	if req.ReplacePending && (req.Action != "narratePage" || req.SplitAt != nil || req.Multi && req.Page != 0 && req.Line == nil) {
		return nil, BadAuthRequest("再录一次只能指定一条待选录音")
	}
	if req.EmphasizeEnding && (req.Action != "narratePage" || req.Line == nil || req.SplitAt != nil) {
		return nil, BadAuthRequest("调整句末语气仅适用于单段配音")
	}
	takeAction := req.Action == "keepTake" || req.Action == "useTake"
	if req.Line != nil && !takeAction && req.Action != "setLineStart" && (req.Page == 0 || req.Action != "narratePage" || !req.Multi) {
		return nil, BadAuthRequest("只有分段配音的正文页可以指定单段")
	}
	if (req.Action == "saveDialogue") != (req.Dialogue != nil) || req.Multi && !speech {
		return nil, BadAuthRequest("请核对分角色配音操作")
	}
	if speech != (req.NarratorID != "") {
		return nil, BadAuthRequest("旁白声音与操作不符")
	}
	if req.Action != "keepSelected" && req.Pages != nil {
		return nil, BadAuthRequest("只有批量保留才能指定多页")
	}
	if req.Page < 0 || req.Page >= max(len(d.Pages), 1) {
		return nil, BadAuthRequest("页码无效")
	}
	if req.Action != "redraw" && req.Action != "edit" && req.Text != "" {
		return nil, BadAuthRequest("只有修改页面时可以提交文字")
	}
	if req.Tone != "" && req.Action != "rewrite" || req.PauseBeforePublish && req.Action != "finish" {
		return nil, BadAuthRequest("制作选项与操作不符")
	}
	req.Text = strings.TrimSpace(req.Text)
	if utf8.RuneCountInString(req.Text) > 600 {
		return nil, BadAuthRequest("单页修改最多 600 字")
	}
	publish := false
	switch req.Action {
	case "keepTake", "useTake", "swapPageTake":
		if quote || req.MaxCost != nil || takeAction != (req.Line != nil) {
			return nil, BadAuthRequest("选择录音无需报价，请核对页码和台词段")
		}
		if takeAction {
			err = d.chooseTake(req.Page, *req.Line, req.Action == "useTake")
		} else {
			err = d.swapPageTake(req.Page)
		}
		if err != nil {
			return nil, err
		}
	case "setLineStart", "setLineStarts":
		batch := req.Action == "setLineStarts"
		if quote || req.MaxCost != nil || batch && req.Page != 0 {
			return nil, BadAuthRequest("请按录音分段免费保存播放起点")
		}
		if !batch {
			req.Starts = []bookLineStart{{Page: &req.Page, Line: req.Line, StartMs: *req.StartMs}}
		}
		if err = d.setLineStarts(req.Starts, batch); err != nil {
			return nil, err
		}
	case "saveReadingStyle":
		if quote || req.MaxCost != nil || req.Page != 0 || len(d.Pages) != d.Idea.Count+1 {
			return nil, BadAuthRequest("请在完整书稿中免费保存朗读风格")
		}
		if err = req.ReadingStyle.validate(len(d.Roles)); err != nil {
			return nil, err
		}
		if !d.ReadingStyle.equal(req.ReadingStyle) {
			d.ReadingStyle = req.ReadingStyle
			d.Dirty = true
		}
	case "saveDialogue":
		if quote || req.MaxCost != nil || req.Page != 0 {
			return nil, BadAuthRequest("保存分工无需报价")
		}
		voices, err := s.bookVoiceMap(user)
		if err != nil {
			return nil, err
		}
		if err = d.saveDialogue(req.Dialogue, voices); err != nil {
			return nil, err
		}
	case "keepSelected":
		if quote || req.MaxCost != nil || req.Page != 0 || len(req.Pages) == 0 || len(req.Pages) > len(d.Pages) {
			return nil, BadAuthRequest("请勾选要保留的页面")
		}
		for _, i := range req.Pages {
			if i < 0 || i >= len(d.Pages) {
				return nil, BadAuthRequest("页码无效")
			}
			p := &d.Pages[i]
			if p.SafetyHold || p.Review == nil || p.Review.Kept || p.Review.Issue == "" || p.Review.Severity == "critical" {
				return nil, BadAuthRequest("请选择未处理的普通建议，优先处理项请逐页核对")
			}
			p.Review.Kept = true
		}
	case "favorite", "unfavorite", "archive", "unarchive", "select", "unselect":
		if quote || req.Page != 0 || req.MaxCost != nil {
			return nil, BadAuthRequest("整理绘本无需报价或指定页面")
		}
		switch req.Action {
		case "select", "unselect":
			if asset.PrimaryVersionID == "" || d.Archived {
				return nil, BadAuthRequest("请选择未归档的成书")
			}
			if req.Action == "select" && d.PublishedHold {
				return nil, BadAuthRequest("请先处理适龄提示并复查")
			}
			d.Family = req.Action == "select"
		case "favorite", "unfavorite":
			d.Favorite = req.Action == "favorite"
		case "archive", "unarchive":
			d.Archived = req.Action == "archive"
			if d.Archived {
				d.Family = false
			}
		}
	case "edit", "wordless", "checked", "accept", "dismiss", "restore", "publish", "keep", "reopen":
		if req.MaxCost != nil {
			return nil, BadAuthRequest("免费编辑无需提交费用")
		}
		if quote || len(d.Pages) == 0 {
			return nil, BadAuthRequest("请先制作样张")
		}
		p := &d.Pages[req.Page]
		switch req.Action {
		case "checked":
			if !p.CheckImage || p.SafetyHold {
				return nil, BadAuthRequest("本页没有可确认的改字提示")
			}
			p.CheckImage = false
		case "wordless":
			if req.Page == 0 || p.Wordless {
				return nil, BadAuthRequest("只能将有正文的内页设为无字页")
			}
			p.Wordless = true
			p.Text = ""
			d.removeSpeech(req.Page)
			d.invalidatePageText(req.Page)
			d.Dirty = true
		case "keep", "reopen":
			if p.SafetyHold {
				return nil, BadAuthRequest("请先修改本页并重新检查适龄性")
			}
			if p.Review == nil || p.Review.Issue == "" || p.Review.Kept == (req.Action == "keep") {
				return nil, BadAuthRequest("本页没有对应的检查建议")
			}
			p.Review.Kept = req.Action == "keep"
		case "dismiss":
			if p.Proposal == "" {
				return nil, BadAuthRequest("暂无改写建议")
			}
			p.Proposal = ""
		case "accept", "edit":
			if req.Action == "accept" {
				req.Text = p.Proposal
			}
			if req.Text == "" {
				return nil, BadAuthRequest("请输入文字")
			}
			if d.speechText(req.Page) != req.Text && !d.retainOtherLines(req.Page, req.Text) {
				d.removeSpeech(req.Page)
			}
			if req.Page == 0 {
				if utf8.RuneCountInString(req.Text) > 60 {
					return nil, BadAuthRequest("书名最多 60 字")
				}
				d.Title = req.Text
			} else {
				p.Text = req.Text
				p.Wordless = false
			}
			d.invalidatePageText(req.Page)
			d.Dirty = true
		case "restore":
			if p.Previous == "" {
				return nil, BadAuthRequest("没有可用的上一张画")
			}
			p.Image, p.Previous = p.Previous, p.Image
			p.SafetyHold, p.PreviousUnsafe = p.SafetyHold || p.PreviousUnsafe, p.SafetyHold
			p.CheckImage = true
			p.Review = nil
			d.Dirty = true
		case "publish":
			if !d.Dirty && d.Version > 0 {
				return nil, BadAuthRequest("已是最新版本")
			}
			publish = true
		}
	case "sample", "voiceSample", "finish", "redraw", "rewrite", "review", "repair", "narratePage", "narrateBook":
		plan, err := s.planBookJob(user, d, req)
		if err != nil {
			return nil, err
		}
		if quote {
			if plan.Action == "narratePage" {
				for _, step := range plan.Speech.Steps {
					input, _ := plan.Speech.task(d, step)
					plan.Quote.SpeechLines = append(plan.Quote.SpeechLines, bookSpeechLineQuote{Line: step.Line, Text: input.Prompt, Amount: step.Limit})
				}
			}
			return plan.Quote, nil
		}
		if req.MaxCost == nil || *req.MaxCost != plan.Quote.Amount {
			return nil, NewAppError(409, "报价有变化，请重新确认费用")
		}
		if req.Action == "finish" {
			d.ImageRoute = req.ImageRoute
		}
		plan.Quote.ImageRoutes = nil
		if req.Action == "finish" || req.Action == "review" || plan.Speech != nil {
			plan.Batch = &bookBatch{Started: time.Now().UTC()}
		}
		if plan.Next != nil {
			plan.Batch.Total = plan.Quote.Images + plan.Quote.Checks + max(plan.Quote.AudioPages, plan.Quote.AudioSegments)
		}
		d.Job = plan
		d.Error = ""
		d.nextBookStep()
	default:
		return nil, BadAuthRequest("不支持的绘本操作")
	}
	if err = s.commitBook(asset, d, bookWrite{publish: publish}); err != nil {
		return nil, err
	}
	d.Work = d.productionProgress(time.Now())
	return &d.PictureBook, nil
}

func (d *bookDocument) snapshot() (*model.AssetVersion, error) {
	if d.Profile != nil {
		raw, err := json.Marshal(struct {
			*RoleProfile
			Link *characterLink `json:"characterLink,omitempty"`
		}{d.Profile, d.Link})
		if err != nil {
			return nil, err
		}
		return &model.AssetVersion{ID: newID(), AssetID: d.ID, Version: d.Version + 1, Status: model.AssetVersionStatusConfirmed, DefinitionJSON: string(raw)}, nil
	}
	if len(d.Pages) != d.Idea.Count+1 {
		return nil, BadAuthRequest("绘本页数不完整")
	}
	book := readingBook{Format: 1, ID: d.ID, Version: d.Version + 1, Title: d.Title, Language: "zh-CN", ReadingStyle: d.ReadingStyle}
	if d.speechNeedsReview(false) {
		return nil, BadAuthRequest("请先复听待确认的录音，再保存到书架")
	}
	if d.narrationComplete() {
		book.Narration = d.Narration
	}
	for i, p := range d.Pages {
		if p.SafetyHold {
			return nil, BadAuthRequest("请处理适龄提示并复查后再入库")
		}
		if p.Image == "" || (i > 0 && (strings.TrimSpace(p.Text) == "") != p.Wordless) || (i == 0 && p.Wordless) {
			return nil, BadAuthRequest("还有页面未完成")
		}
		page := readingPage{ID: p.ID, Text: p.Text, Image: p.Image, Wordless: p.Wordless}
		if book.Narration != nil && book.Narration.Parts != nil {
			page.Lines = d.Dialogue.Pages[i]
		}
		book.Pages = append(book.Pages, page)
	}
	raw, err := json.Marshal(book)
	if err != nil {
		return nil, err
	}
	return &model.AssetVersion{ID: newID(), AssetID: d.ID, Version: book.Version, Status: model.AssetVersionStatusConfirmed, DefinitionJSON: string(raw)}, nil
}

type bookWrite struct {
	character       *assets.CharacterSeed
	task            *model.Task
	order           *model.BillingOrder
	publish         bool
	link            *characterLink
	createCharacter bool
}

func (s *Service) commitBook(asset *model.Asset, d *bookDocument, write bookWrite) error {
	task, order, publish := write.task, write.order, write.publish
	policy, err := s.RuntimePolicy()
	if err != nil {
		return err
	}
	d.pruneSpeechNotes()
	previous := asset.PayloadJSON
	var version *model.AssetVersion
	if publish {
		version, err = d.snapshot()
		if err != nil {
			return err
		}
		asset.PrimaryVersionID = version.ID
		d.Version, d.Stage, d.Error, d.Dirty = version.Version, "ready", "", false
		if d.Profile == nil {
			d.PublishedCover = d.Pages[0].Image
		}
		d.Family = false
		d.PublishedHold = false
	}
	if asset.PrimaryVersionID == "" || publish {
		asset.Title = d.Title
	}
	asset.Status = model.AssetVersionStatusDraft
	if d.Version > 0 {
		asset.Status = model.AssetVersionStatusConfirmed
	}
	if d.Profile != nil && d.Archived {
		asset.Status = model.AssetVersionStatusDraft
	}
	if d.Job != nil {
		asset.Status = model.AssetVersionStatusReview
	}
	d.Revision++
	d.checkCopy()
	raw, err := json.Marshal(d)
	if err != nil {
		return err
	}
	asset.PayloadJSON = string(raw)
	asset.UpdatedAt = time.Now().UTC()
	s.storageMu.Lock()
	defer s.storageMu.Unlock()
	err = s.repo.Transaction(func(repo *repository.Repository) error {
		if delta := len(raw) - len(previous); delta > 0 {
			usage, err := repo.UserStructuredStorageUsage(asset.UserID)
			if err != nil {
				return err
			}
			if err = validateStructuredStorageQuotaWithPolicy(usage, "asset", previous == "" && d.Profile == nil, int64(delta), policy.Resource); err != nil {
				return err
			}
		}
		if previous == "" && d.Source != nil {
			if err := d.Source.checkRoleImport(repo, asset.UserID); err != nil {
				return err
			}
		}
		if write.link != nil {
			if err := write.link.validate(repo, asset.UserID, asset.ID); err != nil {
				return err
			}
		}
		if err := d.validateReferences(repo, asset.UserID, previous == ""); err != nil {
			return err
		}
		if d.Narration != nil {
			if err := d.Narration.validate(repo, asset.UserID, d.SpeechNotes, d.PageTakes); err != nil {
				return err
			}
		}
		if err := repo.SavePictureBook(asset, previous); err != nil {
			return err
		}
		if task != nil {
			if order != nil {
				task.BillingOrderID = order.ID
			}
			if err := createTaskWithStorageQuotaRepository(repo, task, order, policy); err != nil {
				return err
			}
		}
		if version != nil && d.Profile != nil {
			if c := write.character; c != nil {
				if err := repo.SaveCharacterVersion("", &c.Asset, &c.Version, c.Images, c.Voice); err != nil {
					return err
				}
			}
			if write.createCharacter {
				if err := d.createSharedCharacter(repo, asset.UserID, policy.Resource); err != nil {
					return err
				}
			}
			return repo.CreateAssetVersion(version)
		}
		if version != nil {
			ids := make([]string, 0, len(d.Pages))
			for _, page := range d.Pages {
				ids = append(ids, strings.TrimPrefix(page.Image, "resource:"))
			}
			images, err := repo.PictureBookResources(asset.UserID, ids)
			if err != nil {
				return err
			}
			if len(images) != len(ids) {
				return BadAuthRequest("有插画不存在或重复，请核对页面")
			}
			for _, image := range images {
				if image.Status != model.ResourceStatusReady || !strings.HasPrefix(image.MimeType, "image/") {
					return BadAuthRequest("有插画未就绪")
				}
			}
			return repo.CreateAssetVersion(version)
		}
		return nil
	})
	if errors.Is(err, repository.ErrBookChanged) {
		return WrapAppError(409, "绘本进度已变化，请重新打开", err)
	}
	return err
}
