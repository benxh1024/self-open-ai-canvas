package handler

import (
	"yingce/backend/internal/model"
	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
)

func registerPictureBookRoutes(r *gin.RouterGroup, svc *service.Service) {
	roles := r.Group("/picture-book-roles")
	roles.GET("", withUser(svc, func(c *gin.Context, user *model.User) {
		cards, err := svc.PictureBookRoles(user.ID)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, cards)
	}))
	save := withUser(svc, func(c *gin.Context, user *model.User) {
		var req service.RoleSave
		if err := decodeStrictJSON(c, &req, 16<<10); err != nil {
			failBind(c, err)
			return
		}
		role, err := svc.SavePictureBookRole(user.ID, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, role)
	})
	roles.POST("", save)
	roles.PUT("/:id", save)
	for _, path := range []string{"/:id/quote", "/:id/actions"} {
		roles.POST(path, withUser(svc, func(c *gin.Context, user *model.User) {
			var req service.RoleAction
			if err := decodeStrictJSON(c, &req, 1024); err != nil {
				failBind(c, err)
				return
			}
			result, err := svc.ApplyRoleAction(user.ID, c.Param("id"), req, path == "/:id/quote")
			if err != nil {
				failService(c, err)
				return
			}
			ok(c, result)
		}))
	}
	books := r.Group("/picture-books")
	books.GET("/narrators", withUser(svc, func(c *gin.Context, user *model.User) {
		voices, err := svc.PictureBookNarrators(user.ID, c.Query("previews") == "true")
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, voices)
	}))
	books.GET("", withUser(svc, func(c *gin.Context, user *model.User) {
		list, err := svc.PictureBookList(user.ID, c.Query("published") == "true", c.Query("family") == "true")
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, list)
	}))
	books.POST("", withUser(svc, func(c *gin.Context, user *model.User) {
		var req service.PictureBookIdea
		if err := decodeStrictJSON(c, &req, 32<<10); err != nil {
			failBind(c, err)
			return
		}
		book, err := svc.CreatePictureBook(user.ID, req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, book)
	}))
	books.GET("/:id", withUser(svc, func(c *gin.Context, user *model.User) {
		book, err := svc.PictureBookDraft(user.ID, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, book)
	}))
	books.POST("/:id/copies", withUser(svc, func(c *gin.Context, user *model.User) {
		var req service.PictureBookCopy
		if err := decodeStrictJSON(c, &req, 32<<10); err != nil {
			failBind(c, err)
			return
		}
		book, err := svc.CopyPictureBook(user.ID, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, book)
	}))
	books.GET("/:id/read", withUser(svc, func(c *gin.Context, user *model.User) {
		book, err := svc.ReadPictureBook(user.ID, c.Param("id"), c.Query("family") == "true")
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, book)
	}))
	books.POST("/:id/speech-check", withUser(svc, func(c *gin.Context, user *model.User) {
		var req service.PictureBookSpeechCheck
		if err := decodeStrictJSON(c, &req, 1024); err != nil {
			failBind(c, err)
			return
		}
		result, err := svc.CheckPictureBookSpeech(c.Request.Context(), user.ID, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, result)
	}))
	books.PUT("/:id/progress", withUser(svc, func(c *gin.Context, user *model.User) {
		var req service.PictureBookPosition
		if err := decodeStrictJSON(c, &req, 1024); err != nil {
			failBind(c, err)
			return
		}
		progress, err := svc.SavePictureBookPosition(user.ID, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, progress)
	}))
	for _, path := range []string{"/:id/quote", "/:id/actions"} {
		books.POST(path, withUser(svc, func(c *gin.Context, user *model.User) {
			var req service.PictureBookAction
			if err := decodeStrictJSON(c, &req, 16<<10); err != nil {
				failBind(c, err)
				return
			}
			result, err := svc.ApplyPictureBookAction(user.ID, c.Param("id"), req, path == "/:id/quote")
			if err != nil {
				failService(c, err)
				return
			}
			ok(c, result)
		}))
	}
}
