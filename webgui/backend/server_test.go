package backend

import (
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"testing/fstest"
	"time"
)

func TestHostCanCloseAndReopenBackend(t *testing.T) {
	dataDir := t.TempDir()
	t.Setenv("PICOCLAW_HOME", dataDir)
	configPath := filepath.Join(dataDir, "config.json")
	if err := os.WriteFile(configPath, []byte(`{"version":3,"model_list":[],"channel_list":{},"agents":{"defaults":{"model_name":"unconfigured"}}}`), 0600); err != nil {
		t.Fatal(err)
	}
	host := "127.0.0.1"
	occupied, err := net.Listen("tcp4", host+":0")
	if err != nil {
		t.Fatal(err)
	}
	defer occupied.Close()
	port := occupied.Addr().(*net.TCPAddr).Port
	opts := Options{
		ConfigPath: configPath, Host: &host, Port: &port,
		Frontend: fstest.MapFS{"index.html": {Data: []byte("test dashboard")}},
	}
	if service, err := Start(opts); err == nil {
		_ = service.Close()
		t.Fatal("started on an occupied port")
	}
	if err := occupied.Close(); err != nil {
		t.Fatal(err)
	}

	client := &http.Client{Timeout: 3 * time.Second}
	for range 2 {
		service, err := Start(opts)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = service.Close() })
		if !service.NeedsSetup || service.LaunchURL != service.URL+"/launcher-setup" {
			t.Fatal("fresh home must open the setup view")
		}
		if _, err := Start(opts); err == nil {
			t.Fatal("started two gateway controllers in one process")
		}
		resp, err := client.Get(service.LaunchURL)
		if err != nil {
			t.Fatal(err)
		}
		body, readErr := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if readErr != nil || resp.StatusCode != http.StatusOK || string(body) != "test dashboard" {
			t.Fatalf("setup view: status %d, read %v", resp.StatusCode, readErr)
		}
		resp, err = client.Get(service.URL + "/api/config")
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("private API returned %d", resp.StatusCode)
		}
		var closing sync.WaitGroup
		for range 2 {
			closing.Go(func() {
				if err := service.Close(); err != nil {
					t.Errorf("close: %v", err)
				}
			})
		}
		closing.Wait()
		<-service.Done()
		if _, err := service.RestartGateway(); err == nil {
			t.Fatal("gateway restart after close")
		}
	}
}
