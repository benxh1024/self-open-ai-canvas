package app

import (
	"context"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

type PictureBookSpeechCheck struct {
	Revision int  `json:"revision"`
	Page     *int `json:"page"`
	Line     *int `json:"line"`
}

type speechCheckResult struct {
	Available bool   `json:"available"`
	Text      string `json:"text,omitempty"`
	Issue     string `json:"issue,omitempty"`
	Minor     bool   `json:"minor,omitempty"`
}

// 绘本只允许本机校对，不能跟随重定向发送孩子的录音，也不回退到付费渠道。
func localBookWhisper() *whisperClient {
	u, err := url.Parse(strings.TrimSpace(os.Getenv(whisperLangEnv)))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return nil
	}
	if u.Hostname() == "localhost" {
		u.Host = strings.Replace(u.Host, "localhost", "127.0.0.1", 1)
	}
	if !net.ParseIP(u.Hostname()).IsLoopback() {
		return nil
	}
	client := newWhisperClient(u.String())
	client.http.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return client
}

func (s *Service) CheckPictureBookSpeech(ctx context.Context, user, id string, req PictureBookSpeechCheck) (*speechCheckResult, error) {
	_, d, err := s.bookForUser(user, id)
	if err != nil {
		return nil, err
	}
	if d.Job != nil || d.Revision != req.Revision {
		return nil, NewAppError(409, "绘本进度已变化，请重新打开")
	}
	if req.Page == nil || req.Line == nil {
		return nil, BadAuthRequest("请指定页码和台词段")
	}
	clip, err := d.recording(*req.Page, *req.Line)
	if err != nil {
		return nil, err
	}
	return s.transcribeBookClip(ctx, user, clip, d.clipWords(*req.Page, *req.Line))
}

func (d *bookDocument) clipWords(page, line int) string {
	if d.Narration.Parts != nil {
		return d.lineText(page, line)
	}
	return d.speechText(page)
}

func (s *Service) transcribeBookClip(ctx context.Context, user string, clip bookAudio, words string) (*speechCheckResult, error) {
	client := localBookWhisper()
	if client == nil {
		return &speechCheckResult{}, nil
	}
	resourceID, ok := strings.CutPrefix(clip.StorageKey, "resource:")
	if !ok {
		return nil, BadAuthRequest("录音引用无效")
	}
	resource, reader, err := s.OpenResource(user, resourceID)
	if err != nil {
		return nil, NotFound("无法读取本段录音")
	}
	defer reader.Close()
	if resource.Kind != "audio" {
		return nil, BadAuthRequest("本段资源不是录音")
	}
	binary, err := renderFfmpegBinary()
	if err != nil {
		return nil, NewAppError(503, "本机未安装音频处理工具")
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	wav, cleanup, err := prepareWhisperWav(ctx, reader, resource.MimeType, binary, clip.StartMs)
	if err != nil {
		return nil, NewAppError(422, "无法解码本段录音，请检查播放起点")
	}
	defer cleanup()
	segments, _, err := client.transcribe(ctx, wav, "zh")
	if err != nil {
		return nil, NewAppError(503, "本机未能识别这段录音，请复听或检查本机转写服务")
	}
	var transcript strings.Builder
	for _, segment := range segments {
		transcript.WriteString(segment.Text)
	}
	result := &speechCheckResult{Available: true, Text: transcript.String()}
	result.Issue, result.Minor = compareBookWords(words, result.Text)
	return result, nil
}

func (s *Service) reviewRecording(ctx context.Context, user string, d *bookDocument, step speechStep, clip bookAudio) {
	note := d.noteFor(clip.StorageKey)
	result, err := s.transcribeBookClip(ctx, user, clip, d.clipWords(step.Page, step.Line))
	switch {
	case err != nil:
		note.Status, note.Issue = "failed", "本机识别失败，请复听"
	case !result.Available:
		note.Status, note.Issue = "unavailable", "未配置本机识别，台词未核对"
	default:
		note.Status, note.Text, note.Issue = "matched", result.Text, result.Issue
		if result.Issue != "" {
			note.Status = "different"
		}
	}
}

func spokenChars(text string) []rune {
	return []rune(strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, norm.NFKC.String(text)))
}

// 只按差异程度安排复听顺序。人名与同音字交由作者判断。
func compareBookWords(words, transcript string) (string, bool) {
	a, b := spokenChars(words), spokenChars(transcript)
	if len(b) == 0 {
		return "未识别出正文", false
	}
	if string(a) == string(b) {
		return "", false
	}
	if len(b) >= len(a)+4 {
		return "可能多读", false
	}
	if len(a) >= len(b)+4 {
		return "可能漏读", false
	}
	row := make([]int, len(b)+1)
	for _, char := range a {
		prev := 0
		for j, r := range b {
			old := row[j+1]
			if char == r {
				row[j+1] = prev + 1
			} else {
				row[j+1] = max(row[j], old)
			}
			prev = old
		}
	}
	if row[len(b)]*10 <= max(len(a), len(b))*7 {
		return "与原文差异较大", false
	}
	return "个别字有差异", true
}
