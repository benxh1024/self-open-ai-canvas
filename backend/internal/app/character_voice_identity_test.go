package app

import (
	"testing"
	"time"

	"yingce/backend/internal/model"
)

func TestPictureBookVoiceIdentity(t *testing.T) {
	s, db := pictureBookTestService(t)
	if err := db.AutoMigrate(&model.OfficialAssetRecommendation{}, &model.OfficialAsset{}, &model.DiscoverCanvas{}); err != nil {
		t.Fatal(err)
	}
	const user = "owner"
	for _, id := range []string{"a", "b"} {
		if err := db.Create(&model.VoiceProfile{ID: id, UserID: user, Name: "声音" + id, VoiceKey: id, Provider: "openai_compatible", Status: "active"}).Error; err != nil {
			t.Fatal(err)
		}
	}
	role, err := s.SavePictureBookRole(user, "", RoleSave{Profile: &RoleProfile{Name: "松鼠", Look: "蓝围巾", Style: "clay", VoiceID: "a"}})
	if err != nil {
		t.Fatal(err)
	}
	idea := PictureBookIdea{Story: "摘果子", Count: 8, Style: "clay", Characters: []roleSelection{role.roleSelection}}
	oldBook, err := s.CreatePictureBook(user, idea)
	if err != nil {
		t.Fatal(err)
	}
	p := role.Profile
	p.VoiceID = "b"
	p.Look = "绘本里戴绿帽"
	if _, err = s.SavePictureBookRole(user, role.ID, RoleSave{Revision: role.Revision, Profile: &p}); err == nil {
		t.Fatal("changed voice without a voice version")
	}
	saved, err := s.SavePictureBookRole(user, role.ID, RoleSave{Revision: role.Revision, VoiceVersionID: role.VoiceVersionID, Profile: &p})
	if err != nil || saved.Profile.VoiceName != "声音b" || saved.VoiceVersionID == role.VoiceVersionID {
		t.Fatal(saved, err)
	}
	base, err := s.Character(user, role.ID)
	if err != nil || base.Character.Voice.Profile.ID != "b" || base.Character.Definition["appearance"] != "蓝围巾" || base.Character.VersionID != saved.VoiceVersionID {
		t.Fatal("base was overwritten", err)
	}
	old, err := s.repo.CharacterVoiceBinding(role.Link.VersionID)
	if err != nil || old.VoiceProfileID != "a" {
		t.Fatal("changed pinned voice", err)
	}
	oldBook, err = s.PictureBookDraft(user, oldBook.ID)
	if err != nil || oldBook.Profiles[0].VoiceID != "a" {
		t.Fatal("changed draft", err)
	}
	bound, err := s.BindCharacterVoice(user, role.ID, BindCharacterVoiceRequest{VoiceProfileID: "a"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.SavePictureBookRole(user, role.ID, RoleSave{Revision: saved.Revision, Profile: &p, VoiceVersionID: saved.VoiceVersionID}); err == nil {
		t.Fatal("stale edit overwrote newer voice")
	}
	list, err := s.PictureBookRoles(user)
	if err != nil || len(list) != 1 || list[0].Profile.VoiceID != "a" || list[0].VoiceVersionID != bound.Character.VersionID || list[0].Profile.Look != p.Look {
		t.Fatal(list, err)
	}
	idea.Characters[0] = saved.roleSelection
	fresh, err := s.CreatePictureBook(user, idea)
	if err != nil || fresh.Profiles[0].VoiceID != "a" {
		t.Fatal("new book missed current voice", err)
	}
	p.VoiceID = ""
	updated, err := s.SavePictureBookRole(user, role.ID, RoleSave{Revision: saved.Revision, Profile: &p, VoiceVersionID: list[0].VoiceVersionID})
	if err != nil || updated.Profile.VoiceName != "" {
		t.Fatal("unbind from book", err)
	}
	base, err = s.Character(user, role.ID)
	if err != nil || base.Character.Voice != nil {
		t.Fatal("still bound", err)
	}
	if _, err = s.BindCharacterVoice(user, role.ID, BindCharacterVoiceRequest{VoiceProfileID: "b"}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.UnbindCharacterVoice(user, role.ID); err != nil {
		t.Fatal(err)
	}
	list, err = s.PictureBookRoles(user)
	if err != nil || list[0].Profile.VoiceID != "" {
		t.Fatal("removed voice returned", err)
	}
}

func TestPictureBookManagedVoice(t *testing.T) {
	s, db := pictureBookTestService(t)
	t.Setenv("AI_MODE", "live")
	const user = "owner"
	if err := db.AutoMigrate(&model.VoiceProviderBinding{}); err != nil {
		t.Fatal(err)
	}
	m := model.ChannelModel{ID: "minimax", ChannelID: "agent-text-channel", ModelKey: "speech-2.8-hd", ProviderModelKey: "speech-2.8-hd", Capability: "audio", Protocol: model.ChannelInterfaceMiniMaxSpeech, Enabled: true, PriceConfigured: true}
	if err := s.repo.SaveChannelModel(&m); err != nil {
		t.Fatal(err)
	}
	tier := newSelectionPriceTier(newID(), "{}", m.ModelKey, "fixed_request")
	tier.ChannelModelID = m.ID
	if err := db.Create(&tier).Error; err != nil {
		t.Fatal(err)
	}
	target, err := s.resolveVoiceTarget(user, VoiceSelection{ChannelID: m.ChannelID, Model: m.ModelKey}, m.ID)
	if err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-time.Hour)
	for _, id := range []string{"mine", "other", "expired", "changed"} {
		p := model.VoiceProfile{ID: id, UserID: user, Name: id, Provider: "managed", VoiceKey: "profile:" + id, Status: "active"}
		remote := "external-" + id
		b := model.VoiceProviderBinding{ProfileID: id, ChannelID: m.ChannelID, Provider: target.meta.ID, ConnectionRef: target.connection, RemoteID: &remote}
		switch id {
		case "other":
			p.UserID = "other"
		case "expired":
			b.ActivateBefore = &past
		case "changed":
			b.ConnectionRef = "old"
		}
		if err := db.Create(&p).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&b).Error; err != nil {
			t.Fatal(err)
		}
	}
	voices, err := s.bookVoiceMap(user)
	option := voices[m.ID+":profile:mine"]
	if err != nil || len(voices) != 4 || !option.Managed || option.ProfileID != "mine" || option.Voice != "profile:mine" {
		t.Fatal("expected three system voices and only the matching personal voice", len(voices), err)
	}
}

func TestPictureBookVoiceCatalog(t *testing.T) {
	s, db := pictureBookTestService(t)
	t.Setenv("AI_MODE", "live")
	const user = "owner"
	for _, id := range []string{"first", "second"} {
		m := model.ChannelModel{ID: id, ChannelID: "agent-text-channel", ModelKey: id, ProviderModelKey: id, Capability: "audio", Protocol: model.ChannelInterfaceDoubaoStreamingTTS, Enabled: true, PriceConfigured: true}
		if err := s.repo.SaveChannelModel(&m); err != nil {
			t.Fatal(err)
		}
		tier := newSelectionPriceTier(newID(), "{}", id, "fixed_request")
		tier.ChannelModelID = id
		if err := db.Create(&tier).Error; err != nil {
			t.Fatal(err)
		}
	}
	key := bookSystemVoices(model.ChannelInterfaceDoubaoStreamingTTS)[0][0]
	if err := db.Create(&model.VoiceProfile{ID: "other", UserID: "other", Provider: "doubao-streaming-tts", VoiceKey: key, Status: "active"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.VoiceProfile{ID: "different", UserID: user, Provider: "openai_compatible", VoiceKey: key, Status: "active"}).Error; err != nil {
		t.Fatal(err)
	}
	first, err := s.PictureBookNarrators(user, false)
	if err != nil || len(first) != 8 {
		t.Fatal(len(first), err)
	}
	second, err := s.PictureBookNarrators(user, false)
	if err != nil || len(second) != 8 {
		t.Fatal(err)
	}
	for i, v := range first[:4] {
		if v.ProfileID == "" || v.ProfileID == "other" || v.ProfileID == "different" || v.ProfileID != first[i+4].ProfileID || v.ProfileID != second[i].ProfileID || v.ID == first[i+4].ID {
			t.Fatal("unstable provider identity", i)
		}
	}
	var count int64
	if err = db.Model(&model.VoiceProfile{}).Where("user_id=? AND provider=?", user, "doubao-streaming-tts").Count(&count).Error; err != nil || count != 4 {
		t.Fatal(count, err)
	}
	if _, err = s.SavePictureBookRole(user, "", RoleSave{Profile: &RoleProfile{Name: "果果", Look: "小熊", Style: "clay", SpeechVoiceID: first[0].ID}}); err == nil {
		t.Fatal("accepted second default")
	}
	card, err := s.SavePictureBookRole(user, "", RoleSave{Profile: &RoleProfile{Name: "果果", Look: "小熊", Style: "clay"}})
	if err != nil {
		t.Fatal(err)
	}
	asset, d, err := s.roleForUser(user, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	d.Profile.SpeechVoiceID = first[0].ID
	if err = s.commitBook(asset, d, bookWrite{}); err != nil {
		t.Fatal(err)
	}
	rows, err := s.PictureBookRoles(user)
	if err != nil || rows[0].Profile.SpeechVoiceID != "" || rows[0].Profile.VoiceID != first[0].ProfileID {
		t.Fatal("legacy role", err)
	}
	migrated, err := s.SavePictureBookRole(user, card.ID, RoleSave{Profile: &rows[0].Profile, Revision: rows[0].Revision, VoiceVersionID: rows[0].VoiceVersionID})
	if err != nil {
		t.Fatal(err)
	}
	binding, err := s.repo.CharacterVoiceBinding(migrated.Link.VersionID)
	if err != nil || binding.VoiceProfileID != first[0].ProfileID {
		t.Fatal("missing migrated binding", err)
	}
}
