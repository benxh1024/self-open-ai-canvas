package app

import (
	"testing"
	"yingce/backend/internal/model"
)

func TestPictureBookIndependentDraft(t *testing.T) {
	s, db := pictureBookTestService(t)
	book, err := s.CreatePictureBook("owner", PictureBookIdea{Story: "跳水坑", Style: "watercolor", Count: 8})
	if err != nil {
		t.Fatal(err)
	}
	a, d, err := s.bookForUser("owner", book.ID)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i <= 8; i++ {
		id := newID()
		if err = db.Create(&model.Resource{ID: id, UserID: "owner", Kind: "image", MimeType: "image/png", Width: 1024, Height: 1024, Size: 100, Status: model.ResourceStatusReady}).Error; err != nil {
			t.Fatal(err)
		}
		p := bookPage{ID: newID(), Image: "resource:" + id, Scene: "院子", Review: &bookReview{}}
		if i > 0 {
			p.Text = "跳呀"
		}
		if i == 1 || i == 2 || i == 3 {
			p.Review = &bookReview{Issue: "位置", Suggestion: "移动", Severity: "minor"}
		}
		if i == 3 {
			p.Review.Severity = "critical"
		}
		d.Pages = append(d.Pages, p)
	}
	d.Spent = 90
	d.ReadingStyle = &bookReadingStyle{Preset: "warm", NarratorRate: 95, CharacterRate: 100}
	if err = s.commitBook(a, d, bookWrite{publish: true}); err != nil {
		t.Fatal(err)
	}
	req := PictureBookCopy{Mode: "copy", Revision: d.Revision}
	if _, err = s.CopyPictureBook("other", d.ID, req); err == nil {
		t.Fatal("foreign copy")
	}
	for _, invalid := range []PictureBookCopy{{Mode: "copy", Revision: 1}, {Mode: "restyle", Revision: d.Revision, Style: d.Idea.Style}, {Mode: "replan", Revision: d.Revision, Story: " "}, {Mode: "copy", Revision: d.Revision, Style: "clay"}} {
		if _, err = s.CopyPictureBook("owner", d.ID, invalid); err == nil {
			t.Fatal(invalid)
		}
	}
	copy, err := s.CopyPictureBook("owner", d.ID, req)
	if err != nil || copy.ID == d.ID || copy.Version != 0 || copy.Spent != 0 || copy.Stage != "proof" || copy.Pages[2].ID == d.Pages[2].ID || copy.Pages[2].Image != d.Pages[2].Image {
		t.Fatal("copy", err)
	}
	if !copy.ReadingStyle.equal(d.ReadingStyle) {
		t.Fatal("copied draft lost reading settings")
	}
	apply := func(r PictureBookAction, valid bool) {
		t.Helper()
		r.Revision = copy.Revision
		result, e := s.ApplyPictureBookAction("owner", copy.ID, r, false)
		if valid != (e == nil) {
			t.Fatal(r, e)
		}
		if valid {
			copy = result.(*PictureBook)
		}
	}
	for _, pages := range [][]int{{1, 1}, {1, 3}, {1, 9}, {1, -1}, nil} {
		apply(PictureBookAction{Action: "keepSelected", Pages: pages}, false)
	}
	apply(PictureBookAction{Action: "keepSelected", Pages: []int{1, 2}}, true)
	if !copy.Pages[1].Review.Kept || !copy.Pages[2].Review.Kept || copy.Pages[3].Review.Kept {
		t.Fatal("bulk keep")
	}
	apply(PictureBookAction{Action: "wordless"}, false)
	apply(PictureBookAction{Action: "edit", Page: 2, Text: " "}, false)
	apply(PictureBookAction{Action: "wordless", Page: 2}, true)
	for i, p := range copy.Pages {
		affected := i >= 1 && i <= 3
		if p.CheckImage != affected || (p.Review == nil) != affected {
			t.Fatal("affected pages", i)
		}
	}
	if _, err = s.ApplyPictureBookAction("owner", copy.ID, PictureBookAction{Revision: copy.Revision, Action: "rewrite", Tone: "short", Page: 2}, true); err == nil {
		t.Fatal("wordless rewrite")
	}
	apply(PictureBookAction{Action: "checked", Page: 2}, true)
	if copy.Pages[2].CheckImage || !copy.Pages[1].CheckImage {
		t.Fatal("acknowledged wrong page")
	}
	apply(PictureBookAction{Action: "publish"}, true)
	read, err := s.ReadPictureBook("owner", copy.ID, false)
	if err != nil || !read.Pages[2].Wordless || read.Pages[2].Text != "" {
		t.Fatal("wordless publication", err)
	}
	apply(PictureBookAction{Action: "select"}, true)
	review := func(raw string) {
		t.Helper()
		asset, doc, e := s.bookForUser("owner", copy.ID)
		if e != nil {
			t.Fatal(e)
		}
		doc.Job = &bookJob{Action: "review"}
		doc.Page = 2
		if e = doc.applyBookEditorial(raw); e != nil {
			t.Fatal(e)
		}
		doc.endBookEdit()
		if e = s.commitBook(asset, doc, bookWrite{}); e != nil {
			t.Fatal(e)
		}
		copy = &doc.PictureBook
	}
	review(`{"unsafe":true,"issue":"危险模仿","suggestion":"移除"}`)
	if _, err = s.ReadPictureBook("owner", copy.ID, true); err == nil {
		t.Fatal("unsafe family version")
	}
	cards, err := s.PictureBookList("owner", true, false)
	if err != nil {
		t.Fatal(err)
	}
	marked := false
	for _, card := range cards {
		if card.ID == copy.ID {
			marked = card.PublishedHold && !card.Family
		}
	}
	if !marked {
		t.Fatal("published shelf must show age warning and clear family selection")
	}
	apply(PictureBookAction{Action: "select"}, false)
	apply(PictureBookAction{Action: "keep", Page: 2}, false)
	apply(PictureBookAction{Action: "edit", Page: 2, Text: "回家了"}, true)
	if copy.Pages[2].Wordless || !copy.Pages[2].SafetyHold {
		t.Fatal("edit bypass")
	}
	apply(PictureBookAction{Action: "checked", Page: 2}, false)
	apply(PictureBookAction{Action: "publish"}, false)
	review(`{"ok":true}`)
	apply(PictureBookAction{Action: "select"}, false)
	apply(PictureBookAction{Action: "publish"}, true)
	apply(PictureBookAction{Action: "select"}, true)
	original, e := s.PictureBookDraft("owner", d.ID)
	if e != nil || original.Revision != d.Revision || original.Pages[2].Text != "跳呀" || original.Pages[2].Review.Kept {
		t.Fatal("source changed", e)
	}
	restyle, e := s.CopyPictureBook("owner", d.ID, PictureBookCopy{Revision: d.Revision, Mode: "restyle", Style: "clay"})
	if e != nil || restyle.Idea.Style != "clay" || restyle.Stage != "draft" || restyle.Pages[2].Text != "跳呀" {
		t.Fatal("style copy", e)
	}
	for _, p := range restyle.Pages {
		if p.Image != "" || p.Review != nil || p.Previous != "" {
			t.Fatal("inherited art")
		}
	}
	q, e := s.ApplyPictureBookAction("owner", restyle.ID, PictureBookAction{Revision: restyle.Revision, Action: "redraw", Page: 1}, true)
	if e != nil || q.(bookQuote).Images != 1 || q.(bookQuote).Remaining == 0 {
		t.Fatal("sample quote", e)
	}
	replan, e := s.CopyPictureBook("owner", d.ID, PictureBookCopy{Revision: d.Revision, Mode: "replan", Story: " 新故事 ", Original: true})
	if e != nil || replan.Idea.Story != "新故事" || !replan.Idea.Original || len(replan.Pages) != 0 || replan.Spent != 0 {
		t.Fatal("replan", e)
	}
}
