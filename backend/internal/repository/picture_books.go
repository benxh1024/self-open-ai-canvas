package repository

import (
	"errors"

	"gorm.io/gorm/clause"
	"yingce/backend/internal/model"
)

var ErrBookChanged = errors.New("绘本已更新")

func (r *Repository) LockRoleSource(user, bookID string) (*model.Asset, error) {
	var book model.Asset
	err := r.db.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id=? AND kind=? AND id=?", user, model.PictureBookKind, bookID).First(&book).Error
	return &book, err
}

func (r *Repository) LockBookCharacter(user, id string) (*model.Asset, error) {
	var asset model.Asset
	err := r.db.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id=? AND id=? AND kind=? AND category=?", user, id, "entity", model.AssetCategoryCharacter).First(&asset).Error
	return &asset, err
}

func (r *Repository) BookProfile(user, characterID string) (*model.Asset, error) {
	var a model.Asset
	err := r.db.Where("user_id = ? AND kind = ? AND character_asset_id = ?", user, model.PictureBookRoleKind, characterID).First(&a).Error
	return &a, err
}

func (r *Repository) LinkedBookRoles(user, characterID string) ([]ResourceDirectReference, error) {
	var rows []model.Asset
	if err := r.db.Select("id", "title").Where("user_id = ? AND kind = ? AND character_asset_id = ?", user, model.PictureBookRoleKind, characterID).Find(&rows).Error; err != nil {
		return nil, err
	}
	var refs []ResourceDirectReference
	for _, a := range rows {
		refs = append(refs, ResourceDirectReference{Kind: "绘本设定", ID: a.ID, Title: a.Title})
	}
	return refs, nil
}

// 阅读进度独立于书稿的乐观锁和修改时间，翻页时不打断后台制作。
func (r *Repository) SaveReadingProgress(asset *model.Asset, progress string) error {
	result := r.db.Model(&model.Asset{}).
		Where("user_id = ? AND id = ? AND kind = ? AND primary_version_id = ?", asset.UserID, asset.ID, model.PictureBookKind, asset.PrimaryVersionID).
		UpdateColumn("reading_progress_json", progress)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrBookChanged
	}
	return nil
}

func (r *Repository) PictureBookAssets(userID string, kinds ...string) ([]model.Asset, error) {
	var books []model.Asset
	err := r.db.Where("user_id = ? AND kind IN ?", userID, kinds).Order("updated_at DESC").Find(&books).Error
	return books, err
}

type PublishedVoiceSource struct {
	PayloadJSON    string
	DefinitionJSON string
}

func (r *Repository) PublishedVoiceSources(user string) ([]PublishedVoiceSource, error) {
	var rows []PublishedVoiceSource
	err := r.db.Table("assets a").Select("a.payload_json, v.definition_json").
		Joins("JOIN asset_versions v ON v.id = a.primary_version_id AND v.asset_id = a.id").
		Where("a.user_id = ? AND a.kind = ? AND v.status = ?", user, model.PictureBookKind, model.AssetVersionStatusConfirmed).
		Order("a.updated_at DESC").Scan(&rows).Error
	return rows, err
}

func (r *Repository) RunningPictureBooks() ([]model.Asset, error) {
	var books []model.Asset
	err := r.db.Where("kind IN ? AND status = ?", []string{model.PictureBookKind, model.PictureBookRoleKind}, model.AssetVersionStatusReview).Find(&books).Error
	return books, err
}

// 调用方将书稿更新、扣费预留、任务绑定或成书版本放入同一事务。
// 两个 worker 同时处理一个结果时，只有持有原稿的一个能提交。
func (r *Repository) SavePictureBook(book *model.Asset, previous string) error {
	if previous == "" {
		return r.db.Create(book).Error
	}
	result := r.db.Model(&model.Asset{}).Where("user_id = ? AND id = ? AND kind = ? AND payload_json = ?", book.UserID, book.ID, book.Kind, previous).
		Select("title", "status", "payload_json", "primary_version_id", "updated_at").Updates(book)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrBookChanged
	}
	return nil
}

func (r *Repository) PictureBookResources(userID string, ids []string) ([]model.Resource, error) {
	var images []model.Resource
	err := r.db.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id = ? AND id IN ?", userID, ids).Order("id").Find(&images).Error
	return images, err
}
