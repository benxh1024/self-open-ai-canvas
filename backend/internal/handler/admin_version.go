package handler

import (
	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
)

func RegisterAdminVersionRoutes(r *gin.RouterGroup, svc *service.Service) {
	version := func(refresh bool) gin.HandlerFunc {
		return func(c *gin.Context) {
			c.Header("Cache-Control", "private, no-store")
			actor, err := currentUser(c, svc)
			if err != nil {
				failService(c, err)
				return
			}
			result, err := svc.AdminVersion(c.Request.Context(), actor, refresh)
			if err != nil {
				failService(c, err)
				return
			}
			ok(c, result)
		}
	}
	r.GET("/admin/version", version(false))
	r.POST("/admin/version/check", version(true))
}
