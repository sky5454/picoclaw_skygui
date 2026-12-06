package api

import (
	"encoding/xml"
	"strings"
)

const launchAgentLabel = "io.picoclaw.launcher"

func buildDarwinPlist(executable string, args []string) string {
	var out strings.Builder
	out.WriteString(xml.Header)
	out.WriteString(`<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>` + launchAgentLabel + `</string>
  <key>ProgramArguments</key>
  <array>
`)
	for _, arg := range append([]string{executable}, args...) {
		out.WriteString("    <string>")
		_ = xml.EscapeText(&out, []byte(arg))
		out.WriteString("</string>\n")
	}
	out.WriteString(`  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
</dict>
</plist>
`)
	return out.String()
}

func buildLinuxDesktopEntry(executable string, args []string) string {
	// The Desktop Entry specification applies general string unescaping before
	// interpreting Exec quoting. Escape for both layers and escape literal percent.
	escape := strings.NewReplacer(
		"\\", "\\\\\\\\", "\"", "\\\\\"", "`", "\\\\`", "$", "\\\\$", "%", "%%",
		"\n", "\\n", "\r", "\\r", "\t", "\\t",
	)
	parts := append([]string{executable}, args...)
	for i, part := range parts {
		parts[i] = "\"" + escape.Replace(part) + "\""
	}
	return strings.Join([]string{
		"[Desktop Entry]",
		"Type=Application",
		"Version=1.0",
		"Name=PicoClaw",
		"Exec=" + strings.Join(parts, " "),
		"Terminal=false",
		"X-GNOME-Autostart-enabled=true",
		"NoDisplay=true",
		"",
	}, "\n")
}
