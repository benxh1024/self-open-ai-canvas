package app

import (
	"strings"
	"testing"
	"yingce/backend/internal/model"
)

func TestPictureBookCharacterLibrary(t *testing.T) {
	s, db := pictureBookTestService(t)
	if err := db.AutoMigrate(&model.OfficialAssetRecommendation{}, &model.OfficialAsset{}, &model.DiscoverCanvas{}); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"water", "clay"} {
		if err := db.Create(&model.Resource{ID: id, UserID: "owner", Kind: "image", MimeType: "image/png", Status: model.ResourceStatusReady}).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, actor := range []string{"owner", "other"} {
		if err := db.Create(&model.VoiceProfile{ID: actor + "-voice", UserID: actor, Name: "松果", Status: "active", Provider: "test", VoiceKey: "pine"}).Error; err != nil {
			t.Fatal(err)
		}
	}
	p := RoleProfile{Name: "果果", Look: "长耳朵", Style: "watercolor", Image: "resource:water", Variants: rolePortraits{Clay: rolePortrait{Image: "resource:clay"}}, VoiceID: "owner-voice", VoiceName: "伪造名称"}
	bad := p
	bad.VoiceID = "other-voice"
	if _, err := s.SavePictureBookRole("owner", "", RoleSave{Profile: &bad}); err == nil {
		t.Fatal("foreign voice")
	}
	bad = p
	bad.Variants.Crayon.Image = "resource:missing"
	if _, err := s.SavePictureBookRole("owner", "", RoleSave{Profile: &bad}); err == nil {
		t.Fatal("unavailable variant")
	}
	role, err := s.SavePictureBookRole("owner", "", RoleSave{Profile: &p})
	if err != nil || role.Link == nil || role.ID != role.Link.ID || role.ProfileID == role.ID || role.Version != 1 || role.Profile.VoiceName != "松果" {
		t.Fatal(role, err)
	}
	linked, err := s.repo.AssetForUser("owner", role.ProfileID)
	if err != nil || linked.CharacterAssetID != role.ID || !documentReferencesResources(linked.PayloadJSON, map[string]struct{}{"clay": {}}) {
		t.Fatal("variant not retained", err)
	}
	if _, err = s.SavePictureBookRole("owner", role.ProfileID, RoleSave{Profile: &p, Revision: role.Revision}); err == nil {
		t.Fatal("accepted private profile id")
	}
	snapshot, err := s.repo.AssetVersion(linked.PrimaryVersionID)
	if err != nil || !strings.Contains(snapshot.DefinitionJSON, role.Link.VersionID) {
		t.Fatal("missing role source", err)
	}
	list, err := s.ListCharacters("owner", "", 1, 20, nil)
	if err != nil || len(list.Characters) != 1 {
		t.Fatal("unexpected number of character cards", list.Total, err)
	}
	card := list.Characters[0]
	if card.Asset.ID != role.Link.ID || card.Character.VersionID != role.Link.VersionID || card.Character.Voice == nil || card.Character.Voice.Profile.ID != p.VoiceID || len(card.Character.Representations) != 2 || card.Character.Definition["appearance"] != p.Look {
		t.Fatal("entity does not match role", card)
	}
	if _, err = s.SavePictureBookRole("owner", "", RoleSave{Profile: &p, Link: role.Link}); err == nil {
		t.Fatal("duplicate link")
	}
	if err = s.DeleteUserAsset("owner", role.Link.ID); err == nil || !strings.Contains(err.Error(), "果果") {
		t.Fatal("lost reference", err)
	}
	if err = s.DeleteUserAsset("owner", role.ProfileID); err == nil {
		t.Fatal("deleted the backing profile")
	}
	if _, err = s.ReplaceUserAssets("owner", AssetsSyncRequest{}); err == nil {
		t.Fatal("removed character in bulk")
	}
	idea := PictureBookIdea{Story: "踩雪", Count: 8, Style: "clay", Characters: []roleSelection{role.roleSelection}}
	draft, err := s.CreatePictureBook("owner", idea)
	if err != nil || draft.Profiles[0].Image != "resource:clay" || draft.Profiles[0].Variants != (rolePortraits{}) || draft.Profiles[0].VoiceID != "owner-voice" {
		t.Fatal(draft, err)
	}
	updated, err := s.UpdateCharacter("owner", role.Link.ID, UpdateProjectCharacterRequest{Name: "果果", Definition: map[string]any{"appearance": "短耳朵"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.SavePictureBookRole("owner", role.ID, RoleSave{Revision: role.Revision, Profile: &p, Link: role.Link}); err == nil {
		t.Fatal("stale character accepted")
	}
	p.Look = "短耳朵"
	role, err = s.SavePictureBookRole("owner", role.ID, RoleSave{Revision: role.Revision, Profile: &p, Link: &characterLink{ID: card.Asset.ID, VersionID: updated.Character.VersionID}})
	if err != nil || role.Version != 2 {
		t.Fatal(role, err)
	}
	old, err := s.PictureBookDraft("owner", draft.ID)
	if err != nil || old.Profiles[0].Look != "长耳朵" || old.Profiles[0].Image != "resource:clay" {
		t.Fatal("draft changed", err)
	}
	enabled := false
	hidden, err := s.SavePictureBookRole("owner", role.ID, RoleSave{Revision: role.Revision, Enabled: &enabled})
	if err != nil || !hidden.Disabled || hidden.Version != role.Version {
		t.Fatal(hidden, err)
	}
	if _, err = s.Character("owner", hidden.ID); err != nil {
		t.Fatal(err)
	}
	filter := UserAssetPageFilter{BookCharacters: true}
	if page, e := s.UserAssetsPage("owner", 1, 10, filter); e != nil || page.Total != 0 {
		t.Fatal("removed profile appears", page.Total, e)
	}
	if _, err = s.CreatePictureBook("owner", PictureBookIdea{Story: "踩雪", Count: 8, Style: "clay", Characters: []roleSelection{hidden.roleSelection}}); err == nil {
		t.Fatal("inactive selection")
	}
	enabled = true
	restored, err := s.SavePictureBookRole("owner", role.ID, RoleSave{Revision: hidden.Revision, Enabled: &enabled})
	if err != nil || restored.Disabled || restored.ID != role.ID || restored.ProfileID != role.ProfileID || restored.Version != role.Version {
		t.Fatal(restored, err)
	}
	bare := RoleProfile{Name: "小果", Look: "长耳朵", Style: "crayon"}
	if _, err = s.SavePictureBookRole("other", "", RoleSave{Profile: &bare, Link: role.Link}); err == nil {
		t.Fatal("foreign role")
	}
	second, err := s.CreateCharacter("owner", CreateCharacterRequest{Name: "小果", Definition: map[string]any{"appearance": "长耳朵"}})
	if err != nil {
		t.Fatal(err)
	}
	ref := &characterLink{ID: second.Asset.ID, VersionID: second.Character.VersionID}
	if _, err = s.SavePictureBookRole("owner", role.ID, RoleSave{Revision: restored.Revision, Profile: &bare, Link: ref}); err == nil {
		t.Fatal("changed identity")
	}
	imported, err := s.SavePictureBookRole("owner", "", RoleSave{Profile: &bare, Link: ref})
	if err != nil || imported.ID != second.Asset.ID {
		t.Fatal(imported, err)
	}
	if page, e := s.UserAssetsPage("owner", 1, 10, filter); e != nil || page.Total != 2 {
		t.Fatal("missing profiles", page.Total, e)
	}
	usage, e := s.repo.UserStructuredStorageUsage("owner")
	if e != nil || usage.AssetCount != 3 {
		t.Fatal("expected two identities and a book", usage.AssetCount, e)
	}
	if err = db.Create(&model.Project{ID: "drama", UserID: "owner", Name: "短剧", Status: model.ProjectStatusActive}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err = s.LinkProjectAsset("owner", "drama", LinkProjectAssetRequest{AssetID: role.ProfileID}); err == nil {
		t.Fatal("private profile linked to project")
	}
	if _, err = s.LinkProjectAsset("owner", "drama", LinkProjectAssetRequest{AssetID: role.ID}); err != nil {
		t.Fatal(err)
	}
	project, err := s.ProjectCharacter("owner", "drama", role.ID)
	if err != nil || project.Character.VersionID != updated.Character.VersionID {
		t.Fatal("project did not reuse identity", err)
	}
	node := map[string]any{"metadata": map[string]any{"characterAssetId": role.ID, "characterVersionId": card.Character.VersionID, "characterVersionPolicy": "pinned"}}
	actor, err := cloudAgentResolveCharacter(s.repo, "owner", node)
	if err != nil || actor.AssetID != role.ID || actor.Card.Definition["appearance"] != "长耳朵" {
		t.Fatal("pinned canvas version changed", err)
	}
}
