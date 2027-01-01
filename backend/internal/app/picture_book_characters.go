package app

import (
	"errors"

	"gorm.io/gorm"
	"yingce/backend/internal/assets"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

// 同一个通用角色只保留一份绘本设定。锁住来源后再核对版本和关联，避免两个入口同时建档。
func (link characterLink) validate(repo *repository.Repository, user, roleID string) error {
	a, err := repo.LockBookCharacter(user, link.ID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return NotFound("角色不存在")
	}
	if err != nil {
		return err
	}
	if a.Status != model.AssetVersionStatusConfirmed || a.PrimaryVersionID != link.VersionID {
		return NewAppError(409, "素材库角色已更新或不可用，请重新选择")
	}
	version, err := repo.AssetVersion(link.VersionID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return NotFound("角色版本不存在")
	}
	if err != nil {
		return err
	}
	if version.AssetID != a.ID || version.Status != model.AssetVersionStatusConfirmed {
		return BadAuthRequest("角色版本不可用")
	}
	refs, err := repo.LinkedBookRoles(user, link.ID)
	if err != nil {
		return err
	}
	for _, ref := range refs {
		if ref.ID != roleID {
			return NewAppError(409, "已有绘本设定「"+ref.Title+"」，请重新打开角色库")
		}
	}
	return nil
}

func (d *bookDocument) createSharedCharacter(repo *repository.Repository, user string, policy RuntimeResourcePolicy) error {
	seed, err := assets.NewBookCharacter(user, d.Link.ID, d.Link.VersionID, assets.RoleProfile(*d.Profile))
	if err != nil {
		return err
	}
	usage, err := repo.UserStructuredStorageUsage(user)
	if err != nil {
		return err
	}
	if err = validateStructuredStorageQuotaWithPolicy(usage, "asset", true, int64(len(seed.Asset.PayloadJSON)), policy); err != nil {
		return err
	}
	return repo.CreateUserCharacter(&seed.Asset, &seed.Version, seed.Images, seed.Voice)
}
