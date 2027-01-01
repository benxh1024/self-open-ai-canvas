package database

import (
	"encoding/json"
	"testing"
	"yingce/backend/internal/model"
)

func TestBookCharacterIdentityMigration(t *testing.T) {
	db, err := Open(Config{Driver: "sqlite", DSN: ":memory:"})
	if err != nil {
		t.Fatal(err)
	}
	if err = db.AutoMigrate(&model.Asset{}, &model.AssetVersion{}); err != nil {
		t.Fatal(err)
	}
	rows := []model.Asset{
		{ID: "base", UserID: "owner", Kind: "entity", Category: model.AssetCategoryCharacter, PrimaryVersionID: "v3"},
		{ID: "linked", UserID: "owner", Kind: model.PictureBookRoleKind, PayloadJSON: `{"id":"linked","characterLink":{"id":"base","versionId":"v2"},"profile":{"name":"圆圆","look":"围巾","style":"clay"}}`},
		{ID: "solo", UserID: "owner", Kind: model.PictureBookRoleKind, PayloadJSON: `{"id":"solo","profile":{"name":"圆圆","look":"雨靴","style":"clay"},"suggestion":{"name":"小熊"}}`},
		{ID: "book", UserID: "owner", Kind: model.PictureBookKind, ReadingProgressJSON: "progress", PayloadJSON: `{"id":"book","idea":{"characters":[{"id":"linked","version":1},{"id":"solo","version":1}]},"profiles":[{"look":"围巾"}],"spent":9007199254740993}`},
	}
	if err = db.Create(&rows).Error; err != nil {
		t.Fatal(err)
	}
	versions := []model.AssetVersion{{ID: "v2", AssetID: "base", Version: 2}, {ID: "v3", AssetID: "base", Version: 3}, {ID: "l", AssetID: "linked", Version: 1}, {ID: "s", AssetID: "solo", Version: 1}}
	if err = db.Create(&versions).Error; err != nil {
		t.Fatal(err)
	}
	if err = db.Model(&rows[3]).UpdateColumn("user_id", "other").Error; err != nil {
		t.Fatal(err)
	}
	if err = db.Transaction(migrateBookCharacterIdentity); err == nil {
		t.Fatal("cross-owner reference accepted")
	}
	var count int64
	if err = db.Model(&model.Asset{}).Count(&count).Error; err != nil || count != 4 {
		t.Fatal("partial migration", err)
	}
	if err = db.Model(&rows[3]).UpdateColumn("user_id", "owner").Error; err != nil {
		t.Fatal(err)
	}
	if err = db.Transaction(migrateBookCharacterIdentity); err != nil {
		t.Fatal(err)
	}
	var solo, linked, book model.Asset
	for id, dst := range map[string]*model.Asset{"solo": &solo, "linked": &linked, "book": &book} {
		if err = db.First(dst, "id=?", id).Error; err != nil {
			t.Fatal(err)
		}
	}
	if solo.CharacterAssetID == "" || solo.CharacterAssetID == "base" || linked.CharacterAssetID != "base" || linked.PayloadJSON != rows[1].PayloadJSON {
		t.Fatal("identity not preserved")
	}
	var saved struct {
		Idea struct {
			Characters []struct {
				ID      string
				Version int
			}
		}
		Profiles []struct{ Look string }
		Spent    int64
	}
	if err = json.Unmarshal([]byte(book.PayloadJSON), &saved); err != nil || saved.Idea.Characters[0].ID != "base" || saved.Idea.Characters[1].ID != solo.CharacterAssetID || saved.Idea.Characters[0].Version != 1 || saved.Profiles[0].Look != "围巾" || saved.Spent != 9007199254740993 || book.ReadingProgressJSON != "progress" {
		t.Fatal(saved, err)
	}
	linked.ID = "duplicate"
	if err = db.Create(&linked).Error; err == nil {
		t.Fatal("duplicate profile accepted")
	}
}
