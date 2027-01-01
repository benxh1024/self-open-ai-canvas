package database

import (
	"encoding/json"
	"fmt"
	"gorm.io/gorm"
	"yingce/backend/internal/assets"
	"yingce/backend/internal/kernel"
	"yingce/backend/internal/model"
)

type bookIdentity struct {
	ID        string `json:"id"`
	VersionID string `json:"versionId"`
}

// 保留设定资产及其全部版本的主键。书稿只改选角 ID，不更新正文、快照和阅读状态。
func migrateBookCharacterIdentity(tx *gorm.DB) error {
	if err := ensureColumns(tx, &model.Asset{}, "CharacterAssetID"); err != nil {
		return err
	}
	if err := tx.Exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_book_character_identity ON assets(character_asset_id) WHERE kind = 'picture_book_role' AND character_asset_id <> ''").Error; err != nil {
		return err
	}
	var roles []model.Asset
	if err := tx.Where("kind = ?", model.PictureBookRoleKind).Find(&roles).Error; err != nil {
		return err
	}
	type ownedID struct{ user, id string }
	mapping := map[ownedID]string{}
	for _, role := range roles {
		id, err := migrateBookProfile(tx, role)
		if err != nil {
			return fmt.Errorf("迁移绘本设定 %s: %w", role.ID, err)
		}
		mapping[ownedID{role.UserID, role.ID}] = id
	}
	var books []model.Asset
	return tx.Where("kind = ?", model.PictureBookKind).FindInBatches(&books, 100, func(batch *gorm.DB, _ int) error {
		for _, book := range books {
			var doc map[string]json.RawMessage
			if err := json.Unmarshal([]byte(book.PayloadJSON), &doc); err != nil {
				return err
			}
			var idea map[string]json.RawMessage
			if err := json.Unmarshal(doc["idea"], &idea); err != nil {
				return err
			}
			if idea["characters"] == nil {
				continue
			}
			var selections []struct {
				ID      string `json:"id"`
				Version int    `json:"version"`
			}
			if err := json.Unmarshal(idea["characters"], &selections); err != nil {
				return err
			}
			for i, sel := range selections {
				id, ok := mapping[ownedID{book.UserID, sel.ID}]
				if !ok {
					return fmt.Errorf("书稿 %s 的角色归属无效", book.ID)
				}
				var version model.AssetVersion
				if err := batch.Select("id").Where("asset_id=? AND version=?", sel.ID, sel.Version).First(&version).Error; err != nil {
					return fmt.Errorf("书稿 %s 的角色版本无效: %w", book.ID, err)
				}
				selections[i].ID = id
			}
			raw, err := json.Marshal(selections)
			if err != nil {
				return err
			}
			idea["characters"] = raw
			doc["idea"], err = json.Marshal(idea)
			if err != nil {
				return err
			}
			payload, err := json.Marshal(doc)
			if err != nil {
				return err
			}
			if err = batch.Model(&book).UpdateColumn("payload_json", string(payload)).Error; err != nil {
				return err
			}
		}
		return nil
	}).Error
}

func migrateBookProfile(tx *gorm.DB, role model.Asset) (string, error) {
	var doc struct {
		ID            string
		Profile       *assets.RoleProfile
		CharacterLink *bookIdentity
	}
	if err := json.Unmarshal([]byte(role.PayloadJSON), &doc); err != nil {
		return "", err
	}
	if doc.ID != role.ID || doc.Profile == nil || role.UserID == "" || doc.Profile.Name == "" {
		return "", fmt.Errorf("角色资料不完整")
	}
	link := doc.CharacterLink
	payload := role.PayloadJSON
	if link == nil {
		link = &bookIdentity{kernel.NewID(), kernel.NewID()}
		seed, err := assets.NewBookCharacter(role.UserID, link.ID, link.VersionID, *doc.Profile)
		if err != nil {
			return "", err
		}
		if err = insertBookCharacter(tx, seed); err != nil {
			return "", err
		}
		var fields map[string]json.RawMessage
		if err = json.Unmarshal([]byte(payload), &fields); err != nil {
			return "", err
		}
		fields["characterLink"], err = json.Marshal(link)
		if err != nil {
			return "", err
		}
		raw, err := json.Marshal(fields)
		if err != nil {
			return "", err
		}
		payload = string(raw)
	} else {
		var base model.Asset
		if err := tx.Where("id=? AND user_id=? AND kind=? AND category=?", link.ID, role.UserID, "entity", model.AssetCategoryCharacter).First(&base).Error; err != nil {
			return "", err
		}
		var version model.AssetVersion
		if err := tx.Where("id=? AND asset_id=?", link.VersionID, base.ID).First(&version).Error; err != nil {
			return "", err
		}
	}
	return link.ID, tx.Model(&role).UpdateColumns(map[string]any{"character_asset_id": link.ID, "payload_json": payload}).Error
}

func insertBookCharacter(tx *gorm.DB, seed *assets.CharacterSeed) error {
	if err := tx.Create(&seed.Asset).Error; err != nil {
		return err
	}
	if err := tx.Create(&seed.Version).Error; err != nil {
		return err
	}
	for i := range seed.Images {
		img := &seed.Images[i]
		var resource model.Resource
		if err := tx.Select("id").Where("id=? AND user_id=? AND status=?", img.ResourceID, seed.Asset.UserID, model.ResourceStatusReady).First(&resource).Error; err != nil {
			return err
		}
		if err := tx.Create(img).Error; err != nil {
			return err
		}
	}
	if seed.Voice != nil {
		var v model.VoiceProfile
		if err := tx.Select("id").Where("id=? AND user_id=?", seed.Voice.VoiceProfileID, seed.Asset.UserID).First(&v).Error; err != nil {
			return err
		}
		return tx.Create(seed.Voice).Error
	}
	return nil
}
