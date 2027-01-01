package app

import (
	"strings"
	"testing"
)

func TestPictureBookPropContinuity(t *testing.T) {
	const raw = `{"title":"小红伞","character":"雨天","roles":[{"name":"栗栗","look":"蓝背带裤"},{"name":"咚咚","look":"绿围巾"}],"cover":"一起回家","coverCast":["栗栗","咚咚"],
 "props":[{"name":"红伞","states":[
 {"holder":"栗栗","state":"撑开","visible":true},
 {"holder":"栗栗","state":"撑开","visible":true},
 {"holder":"咚咚","state":"合拢","visible":true},
 {"holder":"咚咚","state":"合拢","visible":false},
 {"holder":"咚咚","state":"撑开","visible":false}
 ]}],
 "pages":[{"text":"出门","scene":"出门","cast":["栗栗"]},{"text":"借给你","scene":"交接","cast":["栗栗","咚咚"]},{"text":"到家了","scene":"关门","cast":["栗栗"]},{"text":"谁呀","scene":"听敲门声","cast":["栗栗"]}]}`
	d := bookDocument{PictureBook: PictureBook{Idea: PictureBookIdea{Count: 4}}}
	for _, bad := range []string{
		strings.Replace(raw, `"props"`, `"missing"`, 1),
		strings.Replace(raw, `"holder":"栗栗"`, `"holder":"陌生人"`, 1),
		strings.Replace(raw, `"visible":false`, `"visible":true`, 1),
		strings.Replace(raw, `,"visible":false`, "", 1),
		strings.Replace(raw, `{"holder":"咚咚","state":"合拢","visible":false},`, "", 1),
	} {
		if err := d.applyStory(bad); err == nil || len(d.Pages) > 0 {
			t.Fatal("invalid state accepted", bad)
		}
	}
	if err := d.applyStory(raw); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(d.storyboard(), "红伞（完全不入画，咚咚持有，撑开）") || d.Pages[2].Props[0].State != "合拢" {
		t.Fatal(d.storyboard())
	}
	d.Page = 4
	d.Pages[1].Image = "with"
	d.Pages[3].Image = "without"
	if got := d.bookReference(); got != "without" {
		t.Fatal("preferred conflicting reference", got)
	}
	d.Job = &bookJob{Action: "review"}
	for _, invalid := range []string{
		`{"ok":true,"severity":"minor"}`,
		`{"ok":false,"issue":"朝向","suggestion":"转身"}`,
		`{"ok":false,"severity":"unknown","issue":"朝向","suggestion":"转身"}`,
	} {
		if d.applyBookEditorial(invalid) == nil || d.Pages[4].Review != nil {
			t.Fatal("accepted invalid review", invalid)
		}
	}
	for _, severity := range []string{"minor", "major", "critical"} {
		if err := d.applyBookEditorial(`{"ok":false,"severity":"` + severity + `","issue":"道具提前出现","suggestion":"移除红伞"}`); err != nil || d.Pages[4].Review.Severity != severity {
			t.Fatal(severity, err)
		}
	}
}
