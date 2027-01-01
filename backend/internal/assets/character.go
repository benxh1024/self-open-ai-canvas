package assets

import (
	"encoding/json"
	"strings"
	"time"

	"yingce/backend/internal/kernel"
	"yingce/backend/internal/model"
)

func CharacterPayload(assetID string, versionID string, name string, definition json.RawMessage, createdAt time.Time, updatedAt time.Time) (string, error) {
	var value map[string]any
	if err := json.Unmarshal(definition, &value); err != nil {
		return "", err
	}
	payload, err := json.Marshal(map[string]any{
		"id": assetID, "kind": "entity", "category": model.AssetCategoryCharacter, "status": model.AssetVersionStatusConfirmed,
		"primaryVersionId": versionID, "title": name, "coverUrl": "", "tags": []string{}, "data": map[string]any{"definition": value},
		"createdAt": createdAt.Format(time.RFC3339Nano), "updatedAt": updatedAt.Format(time.RFC3339Nano),
	})
	return string(payload), err
}

type RolePortrait struct {
	Image string `json:"storageKey"`
}
type RolePortraits struct {
	Watercolor RolePortrait `json:"watercolor,omitzero"`
	Clay       RolePortrait `json:"clay,omitzero"`
	Crayon     RolePortrait `json:"crayon,omitzero"`
}

func (v RolePortraits) ImageFor(style string) string {
	switch style {
	case "watercolor":
		return v.Watercolor.Image
	case "clay":
		return v.Clay.Image
	case "crayon":
		return v.Crayon.Image
	}
	return ""
}

type RoleProfile struct {
	SpeechVoiceID   string        `json:"speechVoiceId,omitempty"`
	SpeechVoiceName string        `json:"speechVoiceName,omitempty"`
	Variants        RolePortraits `json:"variants,omitzero"`
	VoiceID         string        `json:"voiceProfileId,omitempty"`
	VoiceName       string        `json:"voiceName,omitempty"`
	Name            string        `json:"name"`
	Look            string        `json:"look"`
	Traits          string        `json:"traits"`
	Relations       string        `json:"relations"`
	Style           string        `json:"style"`
	Image           string        `json:"storageKey"`
}

type CharacterSeed struct {
	Asset   model.Asset
	Version model.AssetVersion
	Images  []model.AssetRepresentation
	Voice   *model.CharacterVoiceBinding
}

// 新建与旧档迁移沿用相同的基础档案格式，只引用原有形象和声音。
func NewBookCharacter(user, id, versionID string, p RoleProfile) (*CharacterSeed, error) {
	now := time.Now().UTC()
	definition, err := json.Marshal(map[string]string{"appearance": p.Look, "personality": p.Traits, "relations": p.Relations, "pictureBookStyle": p.Style})
	if err != nil {
		return nil, err
	}
	raw, err := CharacterPayload(id, versionID, p.Name, definition, now, now)
	if err != nil {
		return nil, err
	}
	a := model.Asset{ID: id, UserID: user, CreatedBy: user, Kind: "entity", Category: model.AssetCategoryCharacter, Title: p.Name, PrimaryVersionID: versionID, Status: model.AssetVersionStatusConfirmed, PayloadJSON: raw, CreatedAt: now, UpdatedAt: now}
	version := model.AssetVersion{ID: a.PrimaryVersionID, AssetID: a.ID, Version: 1, Status: a.Status, DefinitionJSON: string(definition), CreatedAt: now, UpdatedAt: now}
	var images []model.AssetRepresentation
	operation := kernel.NewID()
	for _, style := range []string{"watercolor", "crayon", "clay"} {
		image, role := p.Variants.ImageFor(style), "outfit:book-"+style
		if p.Style == style {
			image, role = p.Image, "primary"
		}
		if image != "" {
			images = append(images, model.AssetRepresentation{ID: kernel.NewID(), TaskID: operation, AssetVersionID: version.ID, ResourceID: strings.TrimPrefix(image, "resource:"), MediaType: "image", Role: role, MetadataJSON: "{}", CreatedAt: now})
		}
	}
	var binding *model.CharacterVoiceBinding
	if p.VoiceID != "" {
		binding = &model.CharacterVoiceBinding{ID: kernel.NewID(), AssetVersionID: version.ID, VoiceProfileID: p.VoiceID, CreatedAt: now, UpdatedAt: now}
	}
	return &CharacterSeed{a, version, images, binding}, nil
}
