package app

import (
	"encoding/json"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

type bookReadingStyle struct {
	Preset        string `json:"preset"`
	NarratorRate  int    `json:"narratorRate"`
	CharacterRate int    `json:"characterRate"`
	RoleRates     []int  `json:"roleRates,omitempty"`
	Pause         string `json:"pause,omitempty"`
}

func newBookReadingStyle() *bookReadingStyle {
	return &bookReadingStyle{Preset: "warm", NarratorRate: 115, CharacterRate: 115}
}

func (style *bookReadingStyle) equal(other *bookReadingStyle) bool {
	return style == other || style != nil && other != nil && style.Preset == other.Preset &&
		style.NarratorRate == other.NarratorRate && style.CharacterRate == other.CharacterRate &&
		style.Pause == other.Pause && slices.Equal(style.RoleRates, other.RoleRates)
}

func (style *bookReadingStyle) rate(speaker int) int {
	if style == nil {
		return 100
	}
	if speaker == 0 {
		return style.NarratorRate
	}
	if len(style.RoleRates) != 0 {
		return style.RoleRates[speaker-1]
	}
	return style.CharacterRate
}

func (style bookReadingStyle) validate(roles int) error {
	switch style.Preset {
	case "warm", "bedtime", "lively", "immersive":
	default:
		return BadAuthRequest("请选择可用的朗读风格")
	}
	if style.Pause != "" && style.Pause != "short" && style.Pause != "natural" && style.Pause != "long" {
		return BadAuthRequest("请选择有效的段间停顿")
	}
	if len(style.RoleRates) != 0 && len(style.RoleRates) != roles {
		return BadAuthRequest("请按本书的角色顺序设置语速")
	}
	for _, rate := range append([]int{style.NarratorRate, style.CharacterRate}, style.RoleRates...) {
		if rate < 80 || rate > 150 {
			return BadAuthRequest("旁白和角色语速应在 80% 至 150% 之间")
		}
	}
	return nil
}

type bookNarrator struct {
	Managed           bool   `json:"managed,omitempty"`
	PreviewStorageKey string `json:"previewStorageKey,omitempty"`
	PreviewTitle      string `json:"previewTitle,omitempty"`
	ProfileID         string `json:"profileId,omitempty"`
	ID                string `json:"id"`
	Name              string `json:"name"`
	Model             string `json:"model"`
}

type bookAudio struct {
	StartMs       int64  `json:"startMs,omitempty"`
	SynthesisRate int    `json:"synthesisRate,omitempty"`
	StorageKey    string `json:"storageKey"`
	DurationMs    int64  `json:"durationMs,omitempty"`
}

func (d *bookDocument) setLineStart(page, line int, start int64) error {
	if d.Narration == nil || d.PublishedHold || d.Pages[page].SafetyHold {
		return BadAuthRequest("本页录音不可用")
	}
	parts := d.Narration.Parts[d.Pages[page].ID]
	if line < 0 || line >= len(parts) || parts[line].StorageKey == "" {
		return BadAuthRequest("请选择已录好的台词段")
	}
	clip := &parts[line]
	if start < 0 || start >= clip.DurationMs {
		return BadAuthRequest("播放起点必须在原录音时长内")
	}
	if start != clip.StartMs {
		clip.StartMs = start
		if d.narrationComplete() {
			d.Dirty = true
		}
	}
	return nil
}

// 只有完整的一套旁白会进入阅读清单，试听与中断的进度留在书稿。
type bookNarration struct {
	Narrator bookNarrator           `json:"narrator"`
	Parts    map[string][]bookAudio `json:"parts,omitempty"`
	Clips    map[string]bookAudio   `json:"clips"`
}

func (d *bookDocument) removeSpeech(i int) {
	if d.Dialogue != nil {
		d.Dialogue.Pages[i] = nil
	}
	if d.Narration != nil {
		delete(d.Narration.Clips, d.Pages[i].ID)
		delete(d.Narration.Parts, d.Pages[i].ID)
		if len(d.Narration.Clips) == 0 && len(d.Narration.Parts) == 0 {
			d.Narration = nil
		}
	}
}

func (d *bookDocument) narrationComplete() bool {
	if d.Narration == nil {
		return false
	}
	for _, p := range d.Pages {
		if !p.Wordless && !d.Narration.hasPage(p.ID) {
			return false
		}
	}
	return true
}

type bookVoiceOption struct {
	bookNarrator
	Choice   DramaModelChoice `json:"choice"`
	Provider string           `json:"-"`
	Voice    string           `json:"voice"`
	ModelID  string           `json:"modelId"`
}
type speechStep struct {
	SynthesisRate int   `json:"synthesisRate,omitempty"`
	Line          int   `json:"line,omitempty"`
	Speaker       int   `json:"speaker,omitempty"`
	Page          int   `json:"page"`
	Limit         int64 `json:"limit"`
}
type bookSpeechPlan struct {
	// 只有新确认的整书任务可以共用额度。已排队的旧任务仍按原单段上限执行。
	Remaining *int64            `json:"remaining,omitempty"`
	Single    bool              `json:"single,omitempty"`
	Cast      []bookVoiceOption `json:"cast,omitempty"`
	Voice     bookVoiceOption   `json:"voice"`
	Steps     []speechStep      `json:"steps"`
}

// 仅使用对应语音合成协议的系统音色，不接受客户端提供的供应商参数或私人声音标识。
func bookSystemVoices(protocol model.ChannelInterfaceType) [][2]string {
	switch protocol {
	case model.ChannelInterfaceOpenAIAudio, model.ChannelInterfaceAsyncAudio:
		return [][2]string{{"nova", "Nova"}, {"alloy", "Alloy"}, {"fable", "Fable"}, {"shimmer", "Shimmer"}, {"echo", "Echo"}, {"onyx", "Onyx"}}
	case model.ChannelInterfaceMiniMaxSpeech:
		return [][2]string{{"female-tianmei", "甜美女性"}, {"female-chengshu", "成熟女性"}, {"male-qn-qingse", "青涩青年"}}
	case model.ChannelInterfaceDoubaoStreamingTTS:
		// seed-audio-1.0 的 /api/v3/tts/create 要求系统音色使用语音合成 2.0 的编号。
		return [][2]string{
			{"zh_female_xiaoxue_uranus_bigtts", "儿童绘本 2.0"},
			{"zh_male_shaonianzixin_uranus_bigtts", "少年梓辛 2.0"},
			{"zh_female_linjianvhai_uranus_bigtts", "邻家女孩 2.0"},
			{"zh_female_wenroumama_uranus_bigtts", "温柔妈妈 2.0"},
		}
	case model.ChannelInterfaceEvoLinkQwenAudioTTS:
		return [][2]string{{"anmingyuan_v3.1", "安明远 · 自然旁白"}, {"yuxiaoyun_v3.1", "于小云 · 亲切自然"}, {"longsanshu_v3.1", "龙三叔 · 沉稳有声书"}}
	}
	return nil
}

func systemVoiceProvider(protocol model.ChannelInterfaceType) string {
	if protocol == model.ChannelInterfaceOpenAIAudio || protocol == model.ChannelInterfaceAsyncAudio {
		return "openai_compatible"
	}
	return string(protocol)
}

func (s *Service) bookVoices(user string) ([]bookVoiceOption, error) {
	access, err := s.userGroupAccess(user)
	if err != nil {
		return nil, err
	}
	catalog, err := s.ModelCatalog(access, nil)
	if err != nil {
		return nil, err
	}
	profiles, err := s.repo.VoiceProfiles(user)
	if err != nil {
		return nil, err
	}
	hasManaged := slices.ContainsFunc(profiles, func(p model.VoiceProfile) bool { return p.Provider == "managed" })
	var voices []bookVoiceOption
	for _, ch := range catalog.Channels {
		for _, m := range ch.Models {
			if !m.Available || normalizeCapability(m.Capability) != "audio" {
				continue
			}
			name := firstNonEmpty(m.DisplayName, m.ModelKey)
			choice := DramaModelChoice{ChannelID: ch.ID, ModelKey: m.ModelKey}
			for _, pair := range bookSystemVoices(m.Protocol) {
				voices = append(voices, bookVoiceOption{bookNarrator: bookNarrator{ID: m.ID + ":" + pair[0], Name: pair[1], Model: name}, Choice: choice, Provider: systemVoiceProvider(m.Protocol), Voice: pair[0], ModelID: m.ID})
			}
			if !hasManaged || m.Protocol != model.ChannelInterfaceMiniMaxSpeech {
				continue
			}
			target, err := s.resolveVoiceTarget(user, VoiceSelection{ChannelID: ch.ID, Model: m.ModelKey}, "")
			if err != nil {
				return nil, err
			}
			if target == nil || target.item.ID != m.ID {
				continue
			}
			rows, err := s.repo.ManagedVoices(user, ch.ID, target.meta.ID, target.connection)
			if err != nil {
				return nil, err
			}
			for _, row := range rows {
				if !voiceExpired(row) {
					key := "profile:" + row.ID
					voices = append(voices, bookVoiceOption{bookNarrator: bookNarrator{ID: m.ID + ":" + key, ProfileID: row.ID, Managed: true, Name: row.Name, Model: name}, Choice: choice, Voice: key, ModelID: m.ID})
				}
			}
		}
	}
	return s.matchVoiceProfiles(user, profiles, voices)
}

// 角色只绑定本人声音档案。相同系统音色可经多个模型合成，具体渠道由作品选定。
func (s *Service) matchVoiceProfiles(user string, profiles []model.VoiceProfile, voices []bookVoiceOption) ([]bookVoiceOption, error) {
	type key struct{ provider, voice string }
	ids := make(map[key]string)
	index := func(rows []model.VoiceProfile) {
		for _, p := range rows {
			if p.SampleResourceID == "" && p.Provider != "managed" {
				ids[key{p.Provider, p.VoiceKey}] = p.ID
			}
		}
	}
	index(profiles)
	var missing []model.VoiceProfile
	now := time.Now()
	for _, v := range voices {
		if v.ProfileID != "" {
			continue
		}
		k := key{v.Provider, v.Voice}
		if _, found := ids[k]; !found {
			ids[k] = ""
			missing = append(missing, model.VoiceProfile{ID: newID(), UserID: user, Provider: v.Provider, VoiceKey: v.Voice, Name: v.Name, Status: "active", CompatibleModelsJSON: "[]", CreatedAt: now, UpdatedAt: now})
		}
	}
	if len(missing) > 0 {
		if err := s.repo.EnsureVoiceProfiles(missing); err != nil {
			return nil, err
		}
		stored, err := s.repo.VoiceProfiles(user)
		if err != nil {
			return nil, err
		}
		index(stored)
	}
	result := voices[:0]
	for _, v := range voices {
		if v.ProfileID == "" {
			v.ProfileID = ids[key{v.Provider, v.Voice}]
		}
		if v.ProfileID != "" {
			result = append(result, v)
		}
	}
	return result, nil
}

func (s *Service) PictureBookNarrators(user string, previews bool) ([]bookNarrator, error) {
	voices, err := s.bookVoices(user)
	if err != nil {
		return nil, err
	}
	list := make([]bookNarrator, 0, len(voices))
	for _, v := range voices {
		list = append(list, v.bookNarrator)
	}
	if previews && len(list) > 0 {
		rows, err := s.repo.PublishedVoiceSources(user)
		if err != nil {
			return nil, err
		}
		if err = attachBookVoicePreviews(list, rows); err != nil {
			return nil, err
		}
	}
	return list, nil
}

// 只从已确认的成书取音频。旧版本的配音分工保存在书稿中，书稿改过后就不能用它推断成书的音色。
func attachBookVoicePreviews(list []bookNarrator, rows []repository.PublishedVoiceSource) error {
	remaining := make(map[string]*bookNarrator, len(list))
	for i := range list {
		remaining[list[i].ID] = &list[i]
	}
	for _, row := range rows {
		var d bookDocument
		if err := json.Unmarshal([]byte(row.PayloadJSON), &d); err != nil {
			return err
		}
		if d.Archived || d.PublishedHold || d.Dirty || d.Stage != "ready" || d.Version == 0 || !d.narrationComplete() {
			continue
		}
		var book readingBook
		if err := json.Unmarshal([]byte(row.DefinitionJSON), &book); err != nil {
			return err
		}
		n := book.Narration
		if n == nil || book.Version != d.Version {
			continue
		}
		offer := func(id string, clip bookAudio) {
			v := remaining[id]
			if v == nil || clip.StartMs != 0 || clip.DurationMs > 10000 || !strings.HasPrefix(clip.StorageKey, "resource:") {
				return
			}
			v.PreviewStorageKey, v.PreviewTitle = clip.StorageKey, book.Title
			delete(remaining, id)
		}
		for _, page := range book.Pages {
			if n.Parts == nil {
				offer(n.Narrator.ID, n.Clips[page.ID])
			} else if d.Dialogue != nil {
				for j, clip := range n.Parts[page.ID] {
					if j >= len(page.Lines) {
						break
					}
					speaker := page.Lines[j].Speaker
					if speaker >= 0 && speaker < len(d.Dialogue.Voices) {
						offer(d.Dialogue.Voices[speaker], clip)
					}
				}
			}
			if len(remaining) == 0 {
				return nil
			}
		}
	}
	return nil
}

func (s *Service) bookVoiceMap(user string) (map[string]bookVoiceOption, error) {
	voices, err := s.bookVoices(user)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]bookVoiceOption, len(voices))
	for _, v := range voices {
		byID[v.ID] = v
	}
	return byID, nil
}

func (plan *bookSpeechPlan) task(d *bookDocument, step speechStep) (CreateTaskRequest, string) {
	v := plan.Voice
	text := d.speechText(step.Page)
	if plan.Cast != nil {
		v = plan.Cast[step.Speaker]
		text = d.lineText(step.Page, step.Line)
	}
	// 慢读按每秒两字加两秒停顿估算预留，短句至少十秒。
	seconds := max(10, (utf8.RuneCountInString(text)+1)/2+2)
	config := map[string]any{
		"audioMode": "tts", "audioVoice": v.Voice, "audioFormat": "mp3", "audioSeconds": seconds,
	}
	if step.SynthesisRate != 0 {
		config["audioSpeed"] = strconv.FormatFloat(float64(step.SynthesisRate)/100, 'f', -1, 64)
	}
	return bookTaskRequest(d, v.Choice, "audio", "tts", text, config), v.ModelID
}

func (s *Service) planBookSpeech(user string, d *bookDocument, req PictureBookAction, job *bookJob) (*bookJob, error) {
	if len(d.Pages) != d.Idea.Count+1 || d.PublishedHold {
		return nil, BadAuthRequest("请先完成图文并处理适龄提示")
	}
	for _, p := range d.Pages {
		if p.Image == "" || p.SafetyHold {
			return nil, BadAuthRequest("请先完成插画并处理适龄提示")
		}
	}
	all := req.Action == "narrateBook"
	n := d.Narration
	same := n != nil && (n.Parts != nil) == req.Multi && n.Narrator.ID == req.NarratorID
	if !all && d.Pages[req.Page].Wordless {
		return nil, BadAuthRequest("无字页不需要配音")
	}
	tried := false
	if same {
		for _, p := range d.Pages {
			if n.hasPage(p.ID) {
				tried = true
				break
			}
		}
	}
	if all && (req.Page != 0 || !tried) {
		return nil, BadAuthRequest("请先用所选声音制作一页试听")
	}
	voices, err := s.bookVoiceMap(user)
	if err != nil {
		return nil, err
	}
	return s.quoteBookSpeech(user, d, req, job, voices, same)
}

func (s *Service) quoteBookSpeech(user string, d *bookDocument, req PictureBookAction, job *bookJob, voices map[string]bookVoiceOption, same bool) (*bookJob, error) {
	all := req.Action == "narrateBook"
	n := d.Narration
	plan := &bookSpeechPlan{Voice: voices[req.NarratorID], Single: req.Line != nil}
	if plan.Voice.ID == "" {
		return nil, BadAuthRequest("旁白声音不可用，请重新选择已定价的语音合成模型和音色")
	}
	if req.Multi {
		if d.Dialogue == nil || d.Dialogue.Voices[0] != req.NarratorID {
			return nil, BadAuthRequest("请先保存角色分工和音色")
		}
		if plan.Single {
			if *req.Line < 0 || *req.Line >= len(d.Dialogue.Pages[req.Page]) {
				return nil, BadAuthRequest("请选择本页已有的台词段")
			}
			if n != nil && !same {
				return nil, BadAuthRequest("单段制作不能替换整套配音，请先确认配音模式和旁白")
			}
		}
		for _, id := range d.Dialogue.Voices {
			plan.Cast = append(plan.Cast, voices[id])
		}
	}
	for i, p := range d.Pages {
		if p.Wordless || !all && i != req.Page {
			continue
		}
		complete := same && n.hasPage(p.ID)
		if all && complete {
			continue
		}
		lines := []bookLine{{}}
		if req.Multi {
			lines = d.Dialogue.Pages[i]
			if len(lines) == 0 {
				return nil, BadAuthRequest("正文已修改，请重新核对并保存配音分工")
			}
		}
		for j, line := range lines {
			if plan.Single && j != *req.Line {
				continue
			}
			if !plan.Single && req.Multi && same && !complete && len(n.Parts[p.ID]) > 0 && n.Parts[p.ID][j].StorageKey != "" {
				continue
			}
			if req.Multi && plan.Cast[line.Speaker].ID == "" {
				return nil, BadAuthRequest("角色音色已不可用，请重新分配声音")
			}
			step := speechStep{Page: i, Line: j, Speaker: line.Speaker, SynthesisRate: d.ReadingStyle.rate(line.Speaker)}
			probe, modelID := plan.task(d, step)
			prepared := &creationTaskPreparation{}
			probe.creationPrepare = prepared
			if _, err := s.CreateTask(user, probe); err != nil {
				return nil, err
			}
			if prepared.Order == nil || prepared.Order.ChannelModelID != modelID {
				return nil, BadAuthRequest("配音模型或计费配置有变，请重新选择")
			}
			cost := prepared.Order.AmountMicrocredits
			if cost < 0 || cost > math.MaxInt64-job.Quote.Amount {
				return nil, BadAuthRequest("配音报价无效")
			}
			job.Quote.Amount += cost
			step.Limit = cost
			plan.Steps = append(plan.Steps, step)
		}
		job.Quote.AudioPages++
	}
	if len(plan.Steps) == 0 {
		return nil, BadAuthRequest("全书配音已完成，无需重复生成")
	}
	if req.Multi {
		job.Quote.AudioSegments = len(plan.Steps)
	}
	if all {
		remaining := job.Quote.Amount
		plan.Remaining = &remaining
	}
	job.Speech = plan
	return job, nil
}

func (s *Service) applyBookSpeech(user string, d *bookDocument, task *model.Task) error {
	id, err := dramaTaskResource(task)
	if err != nil || id == "" {
		return BadAuthRequest("旁白任务未返回音频，请检查任务结果")
	}
	resource, err := s.repo.ResourceForUser(user, id)
	if err != nil || !readyBookAudio(*resource) {
		return BadAuthRequest("旁白音频不可用，请检查任务结果")
	}
	d.PlannedNarrator = ""
	plan := d.Job.Speech
	narrator := plan.Voice.bookNarrator
	multi := plan.Cast != nil
	if d.Narration == nil || d.Narration.Narrator.ID != narrator.ID || (d.Narration.Parts != nil) != multi {
		d.Narration = &bookNarration{Narrator: narrator, Clips: map[string]bookAudio{}}
	}
	page := d.Pages[d.Page].ID
	clip := bookAudio{SynthesisRate: plan.Steps[0].SynthesisRate, StorageKey: "resource:" + id, DurationMs: resource.DurationMs}
	if multi {
		n := d.Narration
		if n.Parts == nil {
			n.Parts = map[string][]bookAudio{}
		}
		step := plan.Steps[0]
		if len(n.Parts[page]) == 0 || !plan.Single && n.hasPage(page) {
			n.Parts[page] = make([]bookAudio, len(d.Dialogue.Pages[d.Page]))
		}
		n.Parts[page][step.Line] = clip
	} else {
		d.Narration.Clips[page] = clip
	}
	if d.narrationComplete() {
		d.Dirty = true
	}
	return nil
}

func readyBookAudio(r model.Resource) bool {
	return r.Status == model.ResourceStatusReady && r.Kind == "audio" && strings.HasPrefix(r.MimeType, "audio/")
}

func (n *bookNarration) validate(repo *repository.Repository, user string) error {
	ids := make([]string, 0, len(n.Clips))
	seen := map[string]bool{}
	collect := func(clip bookAudio) {
		if clip.StorageKey == "" {
			return
		}
		id := strings.TrimPrefix(clip.StorageKey, "resource:")
		if !seen[id] {
			ids = append(ids, id)
			seen[id] = true
		}
	}
	for _, clip := range n.Clips {
		collect(clip)
	}
	for _, parts := range n.Parts {
		for _, clip := range parts {
			collect(clip)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	resources, err := repo.PictureBookResources(user, ids)
	if err != nil {
		return err
	}
	if len(resources) != len(ids) {
		return BadAuthRequest("旁白音频缺失")
	}
	for _, r := range resources {
		if !readyBookAudio(r) {
			return BadAuthRequest("旁白音频未就绪")
		}
	}
	return nil
}
