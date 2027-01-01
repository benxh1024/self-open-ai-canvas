package handler

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestPictureBookRoutes(t *testing.T) {
	router, _, cookie := profileHandlerFixture(t)
	RegisterUserDataRoutes(router.Group("/api"), runtimeService)
	const roles = "/api/picture-book-roles"
	const profile = `{"profile":{"name":"圆圆","look":"绿色围巾","style":"watercolor"}}`
	if rec := profileRequest(router, http.MethodPost, roles, profile, ""); rec.Code != 401 {
		t.Fatal(rec.Code)
	}
	if rec := profileRequest(router, http.MethodPost, roles, `{"profile":{"name":"圆圆","look":"绿色围巾","style":"watercolor","id":"other"}}`, cookie); rec.Code != 400 {
		t.Fatal(rec.Code)
	}
	created := profileRequest(router, http.MethodPost, roles, profile, cookie)
	var role struct {
		Data struct {
			ID      string
			Version int
		}
	}
	if err := json.Unmarshal(created.Body.Bytes(), &role); err != nil || role.Data.ID == "" || role.Data.Version != 1 {
		t.Fatal(created.Body.String(), err)
	}
	if rec := profileRequest(router, http.MethodPut, roles+"/"+role.Data.ID, profile, cookie); rec.Code != 409 {
		t.Fatal(rec.Code)
	}
	if rec := profileRequest(router, http.MethodGet, roles, "", cookie); rec.Code != 200 {
		t.Fatal(rec.Code)
	}
	if rec := profileRequest(router, http.MethodPut, roles+"/"+role.Data.ID, `{"revision":1,"unlink":true}`, cookie); rec.Code != 400 {
		t.Fatal(rec.Code)
	}
	if rec := profileRequest(router, http.MethodPut, roles+"/"+role.Data.ID, `{"revision":1,"enabled":false}`, cookie); rec.Code != 200 {
		t.Fatal(rec.Code)
	}
	if rec := profileRequest(router, http.MethodPut, roles+"/"+role.Data.ID, `{"revision":2,"enabled":true}`, cookie); rec.Code != 200 {
		t.Fatal(rec.Code)
	}
	const path = "/api/picture-books"
	if rec := profileRequest(router, http.MethodPost, path+"/missing/actions", `{"action":"saveDialogue","dialogue":{"voices":["x"],"pages":[[{"end":1,"speaker":0,"text":"替换书稿"}]]}}`, cookie); rec.Code != 400 {
		t.Fatal("text injection into a voice assignment", rec.Code)
	}
	if rec := profileRequest(router, http.MethodGet, path+"/narrators", "", ""); rec.Code != 401 {
		t.Fatal(rec.Code)
	}
	const idea = `{"story":"小恐龙","count":8,"style":"watercolor"}`
	if rec := profileRequest(router, http.MethodPost, path, idea, ""); rec.Code != http.StatusUnauthorized {
		t.Fatal(rec.Code)
	}
	for _, raw := range []string{`{"story":"小恐龙","count":9,"style":"clay"}`, `{"story":"小恐龙","count":8,"style":"clay","userId":"other"}`} {
		if rec := profileRequest(router, http.MethodPost, path, raw, cookie); rec.Code != http.StatusBadRequest {
			t.Fatal(rec.Code, rec.Body.String())
		}
	}
	rec := profileRequest(router, http.MethodPost, path, idea, cookie)
	var draft struct {
		Code int
		Data struct {
			ID       string
			Stage    string
			Revision int
		}
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &draft); err != nil || rec.Code != 200 || draft.Code != 0 || draft.Data.Stage != "draft" || draft.Data.ID == "" || draft.Data.Revision != 1 {
		t.Fatal(rec.Code, rec.Body.String(), err)
	}
	id := draft.Data.ID
	for _, tc := range []struct {
		method, url, body string
		status            int
	}{
		{"GET", path + "/" + id, "", 200},
		{"POST", path + "/" + id + "/quote", `{"revision":1,"action":"narratePage","page":1}`, 400},
		{"POST", path + "/" + id + "/copies", `{"revision":1,"mode":"replan","story":"再见","userId":"other"}`, 400},
		{"POST", path + "/" + id + "/copies", `{"revision":0,"mode":"replan","story":"再见"}`, 409},
		{"POST", path + "/" + id + "/copies", `{"revision":1,"mode":"copy"}`, 400},
		{"POST", path + "/" + id + "/copies", `{"revision":1,"mode":"replan","story":"再见"}`, 200},
		{"GET", path + "/" + id + "/read", "", 404},
		{"PUT", path + "/" + id + "/progress", `{"version":1,"pageId":"1"}`, 404},
		{"PUT", path + "/" + id + "/progress", `{"userId":"other"}`, 400},
		{"POST", path + "/" + id + "/actions", `{"revision":1,"action":"select"}`, 400},
		{"POST", path + "/" + id + "/actions", `{"revision":0,"action":"sample"}`, 409},
		{"POST", path + "/" + id + "/actions", `{"revision":1,"action":"publish"}`, 400},
		{"POST", path + "/" + id + "/quote", `{"revision":1,"action":"edit"}`, 400},
		{"POST", path + "/" + id + "/quote", `{"revision":1,"action":"repair","text":"自定义修改"}`, 400},
		{"POST", path + "/" + id + "/actions", `{"revision":1,"action":"keep","page":1}`, 400},
		{"DELETE", "/api/assets/" + id, "", 200},
		{"GET", path + "/" + id, "", 404},
	} {
		rec = profileRequest(router, tc.method, tc.url, tc.body, cookie)
		if rec.Code != tc.status {
			t.Fatalf("%s %s: %d %s", tc.method, tc.url, rec.Code, rec.Body.String())
		}
	}
}
