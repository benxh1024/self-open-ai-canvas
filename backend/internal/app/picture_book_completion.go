package app

import (
	"math"
	"slices"
)

type bookProduction struct {
	Mode       string            `json:"mode"`
	Review     bool              `json:"review,omitempty"`
	Audition   bool              `json:"audition,omitempty"`
	NarratorID string            `json:"narratorId,omitempty"`
	Style      *bookReadingStyle `json:"style,omitempty"`
	Dialogue   *bookDialogue     `json:"dialogue,omitempty"`
}

func (s *Service) productionVoices(user string, d *bookDocument, opt *bookProduction, sampleOnly bool) (map[string]bookVoiceOption, error) {
	if opt.Mode != "single" && opt.Mode != "cast" || opt.Style == nil || opt.NarratorID == "" || (opt.Mode == "cast") != (opt.Dialogue != nil && !opt.Dialogue.Solo) {
		return nil, BadAuthRequest("请确认讲述方式、音色和朗读风格")
	}
	if err := opt.Style.validate(len(d.Roles)); err != nil {
		return nil, err
	}
	voices, err := s.bookVoiceMap(user)
	if err != nil {
		return nil, err
	}
	if opt.Dialogue != nil {
		if err = d.validateDialogue(opt.Dialogue, voices, sampleOnly); err != nil {
			return nil, err
		}
	}
	return voices, nil
}

func (d *bookDocument) sameSampleVoice(opt *bookProduction) bool {
	n := d.Narration
	if n == nil || n.Narrator.ID != opt.NarratorID || (n.Parts != nil) != (opt.Dialogue != nil) {
		return false
	}
	if opt.Dialogue == nil {
		return true
	}
	if d.Dialogue.Solo != opt.Dialogue.Solo || !slices.Equal(d.Dialogue.Pages[1], opt.Dialogue.Pages[1]) {
		return false
	}
	for _, line := range opt.Dialogue.Pages[1] {
		if d.Dialogue.Voices[line.Speaker] != opt.Dialogue.Voices[line.Speaker] {
			return false
		}
	}
	return true
}

func (d *bookDocument) validateVoiceSample() error {
	if d.Version != 0 || d.PublishedHold || len(d.Pages) != d.Idea.Count+1 || len(d.Pages) < 2 || d.Pages[1].Image == "" || d.Pages[1].Wordless {
		return BadAuthRequest("请先完成有正文的第 1 页样张")
	}
	for i, p := range d.Pages {
		if p.SafetyHold || i != 1 && p.Image != "" {
			return BadAuthRequest("仅可在样张阶段制作试听，且不能有适龄风险")
		}
	}
	return nil
}

func (s *Service) planSampleVoice(user string, d *bookDocument, opt *bookProduction) (*bookJob, error) {
	if err := d.validateVoiceSample(); err != nil {
		return nil, err
	}
	voices, err := s.productionVoices(user, d, opt, true)
	if err != nil {
		return nil, err
	}
	if d.Narration != nil {
		for _, clip := range d.Narration.recordings(d.Pages[1].ID) {
			if note := d.SpeechNotes[clip.StorageKey]; note != nil && note.Pending {
				return nil, BadAuthRequest("请先选择要保留的样张录音")
			}
		}
	}
	sample := *d
	sample.Dialogue, sample.ReadingStyle = opt.Dialogue, opt.Style
	req := PictureBookAction{Action: "narratePage", Page: 1, NarratorID: opt.NarratorID, Multi: opt.Dialogue != nil}
	job, err := s.quoteBookSpeech(user, &sample, req, &bookJob{Action: req.Action, Page: 1}, voices, d.sameSampleVoice(opt))
	if err != nil {
		return nil, err
	}
	job.Speech.Sample = opt
	job.Quote.AuditionPage = 1
	job.Quote.AudioAmount = job.Quote.Amount
	return job, nil
}

// 每个阶段沿用自己的模型、任务和费用上限。next 随当前任务一起保存，不依赖浏览器推进。
func (s *Service) planBookCompletion(user string, d *bookDocument, opt *bookProduction, first *bookJob) (*bookJob, error) {
	if len(d.Pages) != d.Idea.Count+1 || d.PublishedHold {
		return nil, BadAuthRequest("请先核对书稿和现有录音")
	}
	q := &first.Quote
	last := first
	if opt.Review {
		// 尚未生成的页面只借用已确认样张预估单图检查费，执行时使用各页实际插画并核对限额。
		probe := *d
		probe.Pages = slices.Clone(d.Pages)
		for i := range probe.Pages {
			if probe.Pages[i].Image == "" {
				probe.Pages[i].Image = d.Pages[1].Image
			}
		}
		review, err := s.planBookEditorial(user, &probe, &bookJob{Action: "review", PauseBeforePublish: first.PauseBeforePublish})
		if err != nil {
			return nil, err
		}
		q.Checks, q.ReviewAmount = review.Quote.Checks, review.Quote.Amount
		if q.ReviewAmount < 0 || q.Amount > math.MaxInt64-q.ReviewAmount {
			return nil, BadAuthRequest("图文检查费用超出范围")
		}
		q.Amount += q.ReviewAmount
		last.Next = review
		last = review
	}
	if opt.Mode == "read" {
		if opt.Style != nil || opt.Dialogue != nil || opt.Audition || opt.NarratorID != "" {
			return nil, BadAuthRequest("亲子共读无需配音选项")
		}
		if d.Narration == nil {
			d.PlannedNarrator, d.Dialogue = "", nil
		}
		return first, nil
	}
	voices, err := s.productionVoices(user, d, opt, false)
	if err != nil {
		return nil, err
	}
	reuse := d.Narration != nil
	if reuse && (opt.Audition || !d.sameSampleVoice(opt)) {
		return nil, BadAuthRequest("请先确认样张录音，换声或调整第 1 页分工请重新制作有声样张")
	}
	d.PlannedNarrator, d.ReadingStyle, d.Dialogue = opt.NarratorID, opt.Style, opt.Dialogue
	req := PictureBookAction{Action: "narrateBook", NarratorID: opt.NarratorID, Multi: opt.Dialogue != nil}
	audio, err := s.quoteBookSpeech(user, d, req, &bookJob{Action: req.Action, PauseBeforePublish: first.PauseBeforePublish}, voices, reuse)
	if err != nil {
		return nil, err
	}
	if opt.Audition {
		page := 0
		for i, p := range d.Pages {
			if i > 0 && !p.Wordless {
				page = i
				break
			}
		}
		// 只授权试听页。其余费用供展示，后续必须按最新稿件重新报价、确认。
		audio.Action = "narratePage"
		audio.Page = page
		audio.Speech.Remaining = nil
		audio.Speech.Steps = slices.DeleteFunc(audio.Speech.Steps, func(step speechStep) bool {
			if step.Page == page {
				return false
			}
			q.Remaining += step.Limit
			return true
		})
		audio.Quote.Amount -= q.Remaining
		audio.Quote.AudioPages = 1
		if req.Multi {
			audio.Quote.AudioSegments = len(audio.Speech.Steps)
		}
		q.AuditionPage = page
	}
	q.AudioPages, q.AudioSegments, q.AudioAmount = audio.Quote.AudioPages, audio.Quote.AudioSegments, audio.Quote.Amount
	if q.AudioAmount < 0 || q.Amount > math.MaxInt64-q.AudioAmount {
		return nil, BadAuthRequest("配音费用超出范围")
	}
	q.Amount += q.AudioAmount
	last.Next = audio
	return first, nil
}

func (d *bookDocument) nextBookJob() {
	next := d.Job.Next
	next.Batch = d.Job.Batch
	d.Job = next
	d.nextBookStep()
}

func (d *bookDocument) finishIllustrations() {
	if d.checkCopy() || slices.ContainsFunc(d.Pages, func(p bookPage) bool {
		return p.SafetyHold || p.CheckImage || p.Review != nil && !p.Review.Kept && p.Review.Issue != ""
	}) {
		d.endBookEdit()
		return
	}
	if d.Job.Next != nil {
		d.nextBookJob()
	} else if d.Job.PauseBeforePublish {
		d.endBookEdit()
	} else {
		d.Stage = "binding"
	}
}
