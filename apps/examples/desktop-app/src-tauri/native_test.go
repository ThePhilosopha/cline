package main

import (
	"slices"
	"testing"
)

func TestPackagedBuildReplacesOlderHub(t *testing.T) {
	if got := hubBuildEnv(""); got != nil {
		t.Fatalf("development builds must not claim a build time: %v", got)
	}
	env := hubBuildEnv("1798000000000")
	if !slices.Contains(env, "CLINE_HUB_BUILD_EPOCH_MS=1798000000000") {
		t.Fatalf("build time missing: %v", env)
	}
	// Hubs from earlier builds have no time, so the ids are compared as text.
	if id := "source-nimble-1798000000000"; !slices.Contains(env, "CLINE_HUB_BUILD_ID="+id) || id <= "source-0.2.3" {
		t.Fatalf("id does not outrank earlier builds: %v", env)
	}
}
