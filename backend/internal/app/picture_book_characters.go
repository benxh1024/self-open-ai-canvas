package app

import (
	"errors"

	"gorm.io/gorm"
	"yingce/backend/internal/assets"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

// 角色的造型版本由家长核对，默认声音则跟随通用角色当前版本。书稿只在新建时取一次。
func (s *Service) loadRoleVoices(user string, docs []*bookDocument) error {
	ids := make([]string, len(docs))
	for i, d := range docs {
		ids[i] = d.Link.ID
	}
	current, err := s.repo.CharacterVoiceDefaults(user, ids)
	if err != nil {
		return err
	}
	var old map[string]bookVoiceOption
	for _, d := range docs {
		v, ok := current[d.Link.ID]
		if !ok {
			return NotFound("角色基础档案不存在")
		}
		d.voiceVersionID = v.VersionID
		// 已有旧音色的角色在首次保存前沿用原选择。历史作品不参与转换。
		if d.Profile.SpeechVoiceID != "" && v.VersionID == d.Link.VersionID {
			if old == nil {
				old, err = s.bookVoiceMap(user)
				if err != nil {
					return err
				}
			}
			option, found := old[d.Profile.SpeechVoiceID]
			if !found {
				continue
			}
			v.ProfileID, v.Name = option.ProfileID, option.Name
		}
		for _, p := range []*RoleProfile{d.Profile, d.Suggestion} {
			if p != nil {
				p.SpeechVoiceID, p.SpeechVoiceName = "", ""
				p.VoiceID, p.VoiceName = v.ProfileID, v.Name
			}
		}
	}
	return nil
}

func (s *Service) prepareRoleVoice(user string, d *bookDocument, expected string, write *bookWrite) error {
	a, err := s.repo.UserCharacterAsset(user, d.Link.ID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return NotFound("角色不存在")
	}
	if err != nil {
		return err
	}
	explicit := expected != ""
	if !explicit {
		expected = d.Link.VersionID
	}
	if expected != a.PrimaryVersionID || write.link != nil && write.link.VersionID != expected {
		return NewAppError(409, "角色档案已更新，请重新打开后确认声音")
	}
	d.voiceVersionID = expected
	binding, err := s.repo.CharacterVoiceBinding(expected)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	id := d.Profile.VoiceID
	if binding == nil && id == "" || binding != nil && binding.VoiceProfileID == id {
		return nil
	}
	if !explicit {
		return NewAppError(409, "请重新打开角色并确认要更换的声音")
	}
	// 复用通用角色的版本写入路径，保留形象和设定。提交时在同一事务内锁定并复核来源。
	write.link = &characterLink{ID: a.ID, VersionID: expected}
	var voice *model.CharacterVoiceBinding
	if id != "" {
		voice = &model.CharacterVoiceBinding{VoiceProfileID: id}
		if binding != nil {
			voice.Instructions = binding.Instructions
		}
	}
	next, version, images, voice, err := s.prepareNextCharacterVersion(a, a.Title, "", nil, voice, id == "")
	if err != nil {
		return err
	}
	write.character = &assets.CharacterSeed{Asset: next, Version: version, Images: images, Voice: voice}
	d.voiceVersionID = version.ID
	if d.Link.VersionID == expected {
		d.Link = &characterLink{ID: a.ID, VersionID: version.ID}
	}
	return nil
}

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
