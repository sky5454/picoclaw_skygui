//go:build !windows

package main

func getSystemLocale() string { return "en" }

func showStartupError(error) {}
