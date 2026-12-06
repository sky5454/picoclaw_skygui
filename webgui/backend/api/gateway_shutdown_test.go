package api

import (
	"os"
	"os/exec"
	"testing"
	"time"
)

func TestWaitingGatewayHelper(t *testing.T) {
	if os.Args[len(os.Args)-1] == "wait-for-launcher" {
		time.Sleep(30 * time.Second)
	}
}

func TestShutdownRespectsGatewayOwnership(t *testing.T) {
	h := newGatewayStartTestHandler(t)
	newCommand := func() *exec.Cmd {
		return exec.Command(os.Args[0], "-test.run=^TestWaitingGatewayHelper$", "--", "wait-for-launcher")
	}
	gatewayExecCommand = func(string, ...string) *exec.Cmd { return newCommand() }

	gateway.mu.Lock()
	_, err := h.startGatewayLocked("starting", nil)
	child, exited := gateway.cmd, gateway.exited
	gateway.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = child.Process.Kill() })
	if err := h.Shutdown(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-exited:
	default:
		t.Fatal("shutdown returned before its gateway was reaped")
	}

	external := newCommand()
	applyLauncherProcAttrs(external)
	if err := external.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = external.Process.Kill(); _ = external.Wait() })
	gateway.mu.Lock()
	err = attachToGatewayProcessLocked(external.Process.Pid, nil)
	gateway.picoToken = "temporary-test-token"
	gateway.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if err := h.Shutdown(); err != nil {
		t.Fatal(err)
	}
	if !isCmdProcessAliveLocked(external) {
		t.Fatal("shutdown stopped the externally managed gateway")
	}
	gateway.mu.Lock()
	defer gateway.mu.Unlock()
	if gateway.picoToken != "" || gateway.cmd != nil {
		t.Fatal("closed core retained gateway credentials or process state")
	}
}
