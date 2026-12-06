package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/middleware"
)

func TestLauncherAuthSetupRejectsCrossSiteFirstRun(t *testing.T) {
	store := &fakePasswordStore{}
	mux := http.NewServeMux()
	RegisterLauncherAuthRoutes(mux, LauncherAuthRouteOpts{
		SessionCookie: "session-cookie-value",
		PasswordStore: store,
	})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(
		http.MethodPost,
		"http://127.0.0.1:18800/api/auth/setup",
		strings.NewReader(`{"password":"CrossSitePwn123!","confirm":"CrossSitePwn123!"}`),
	)
	req.Header.Set("Origin", "https://evil.example")
	req.Header.Set("Referer", "https://evil.example/attack")
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	req.Header.Set("Content-Type", "application/json")
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-site setup code = %d body=%s", rec.Code, rec.Body.String())
	}
	if store.initialized || store.password != "" {
		t.Fatalf("cross-site setup mutated store: initialized=%v password=%q", store.initialized, store.password)
	}
}

func TestLauncherAuthSetupAllowsSameOriginFirstRun(t *testing.T) {
	store := &fakePasswordStore{}
	mux := http.NewServeMux()
	RegisterLauncherAuthRoutes(mux, LauncherAuthRouteOpts{
		SessionCookie: "session-cookie-value",
		PasswordStore: store,
	})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(
		http.MethodPost,
		"http://127.0.0.1:18800/api/auth/setup",
		strings.NewReader(`{"password":"LocalSetup123!","confirm":"LocalSetup123!"}`),
	)
	req.Header.Set("Origin", "http://127.0.0.1:18800")
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	req.Header.Set("Content-Type", "application/json")
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("same-origin setup code = %d body=%s", rec.Code, rec.Body.String())
	}
	if !store.initialized || store.password != "LocalSetup123!" {
		t.Fatalf("same-origin setup store: initialized=%v password=%q", store.initialized, store.password)
	}
}

func TestLauncherAuthSetupCannotProvisionServerPassword(t *testing.T) {
	store := &fakePasswordStore{}
	mux := http.NewServeMux()
	RegisterLauncherAuthRoutes(mux, LauncherAuthRouteOpts{
		SessionCookie:       "session-cookie-value",
		PasswordStore:       store,
		DisableInitialSetup: true,
	})
	const requestBody = `{"password":"fixture-http-password","confirm":"fixture-http-password"}`
	setup := func(cookie string) int {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/setup", strings.NewReader(requestBody))
		req.Header.Set("Content-Type", "application/json")
		if cookie != "" {
			req.AddCookie(&http.Cookie{Name: middleware.LauncherDashboardCookieName, Value: cookie})
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec.Code
	}
	if status := setup(""); status != http.StatusForbidden || store.initialized {
		t.Fatalf("uninitialized server allowed HTTP provisioning: status %d", status)
	}
	store.initialized = true
	if status := setup(""); status != http.StatusUnauthorized {
		t.Fatalf("unauthenticated password change returned %d", status)
	}
	if status := setup("session-cookie-value"); status != http.StatusOK || store.password != "fixture-http-password" {
		t.Fatalf("authenticated password change returned %d", status)
	}
}
