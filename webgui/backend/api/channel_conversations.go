package api

import (
	"bufio"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/memory"
	"github.com/sipeed/picoclaw/pkg/providers/messageutil"
	"github.com/sipeed/picoclaw/pkg/providers/protocoltypes"
	"github.com/sipeed/picoclaw/pkg/routing"
	"github.com/sipeed/picoclaw/pkg/session"
)

const channelHistoryPageSize = 50

type channelConversation struct {
	ID      string    `json:"id"`
	Peer    string    `json:"peer,omitempty"`
	Kind    string    `json:"kind,omitempty"`
	Agent   string    `json:"agent,omitempty"`
	Updated time.Time `json:"updated"`
}

type channelConversationFile struct {
	channelConversation
	dir, file string
	skip      int
}

type channelMessage struct {
	Line          int        `json:"line"`
	Role          string     `json:"role"`
	Content       string     `json:"content"`
	CreatedAt     *time.Time `json:"created_at,omitempty"`
	HasAttachment bool       `json:"has_attachment,omitempty"`
}

func (h *Handler) registerChannelConversationRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/channels/{name}/conversations", h.handleChannelConversations)
	mux.HandleFunc("GET /api/channels/{name}/conversations/{id}", h.handleChannelConversations)
}

func (h *Handler) handleChannelConversations(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if name != config.ChannelWeixin && name != config.ChannelFeishu {
		http.NotFound(w, r)
		return
	}
	var before int
	if raw := r.URL.Query().Get("before"); raw != "" {
		var err error
		before, err = strconv.Atoi(raw)
		if err != nil || before < 1 {
			http.Error(w, "Invalid conversation cursor", http.StatusBadRequest)
			return
		}
	}
	cfg, err := config.LoadConfig(h.configPath)
	if err != nil {
		http.Error(w, "Failed to load channel settings", http.StatusInternalServerError)
		return
	}
	files, err := discoverChannelConversations(cfg, name)
	if err != nil {
		http.Error(w, "Failed to read channel history", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if id := r.PathValue("id"); id != "" {
		for _, entry := range files {
			if entry.ID != id {
				continue
			}
			messages, cursor, err := readChannelConversation(entry, before)
			if errors.Is(err, os.ErrNotExist) {
				break
			}
			if err != nil {
				http.Error(w, "Failed to read channel conversation", http.StatusInternalServerError)
				return
			}
			writeJSON(w, struct {
				Messages   []channelMessage `json:"messages"`
				NextBefore int              `json:"next_before,omitempty"`
			}{messages, cursor})
			return
		}
		http.NotFound(w, r)
		return
	}
	conversations := make([]channelConversation, 0, len(files))
	for _, entry := range files {
		conversations = append(conversations, entry.channelConversation)
	}
	channel := cfg.Channels.Get(name)
	writeJSON(w, struct {
		Enabled       bool                  `json:"enabled"`
		Conversations []channelConversation `json:"conversations"`
	}{channel != nil && channel.Enabled, conversations})
}

func discoverChannelConversations(cfg *config.Config, channel string) ([]channelConversationFile, error) {
	defaultWorkspace := effectiveAgentWorkspace(cfg, nil)
	dirs := map[string]bool{filepath.Join(defaultWorkspace, "sessions"): true}
	agentIDs := []string{routing.DefaultAgentID}
	for i := range cfg.Agents.List {
		agent := &cfg.Agents.List[i]
		id := routing.NormalizeAgentID(agent.ID)
		agentIDs = append(agentIDs, id)
		workspace := effectiveAgentWorkspace(cfg, agent)
		dirs[filepath.Join(workspace, "sessions")] = true
	}
	// Longer configured names take precedence when legacy filenames use underscores.
	slices.SortFunc(agentIDs, func(a, b string) int { return len(b) - len(a) })
	var files []channelConversationFile
	for dir := range dirs {
		entries, err := readChannelConversationDirectory(dir, channel, agentIDs)
		if err != nil {
			return nil, err
		}
		files = append(files, entries...)
	}
	slices.SortFunc(files, func(a, b channelConversationFile) int {
		if order := b.Updated.Compare(a.Updated); order != 0 {
			return order
		}
		return strings.Compare(a.ID, b.ID)
	})
	return files, nil
}

func readChannelConversationDirectory(dir, channel string, agentIDs []string) ([]channelConversationFile, error) {
	root, err := os.OpenRoot(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer root.Close()
	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return nil, err
	}
	metadata := make(map[string]memory.SessionMeta)
	coveredAliases := make(map[string]bool)
	for _, entry := range entries {
		base, ok := strings.CutSuffix(entry.Name(), ".meta.json")
		if !ok || !entry.Type().IsRegular() {
			continue
		}
		var meta memory.SessionMeta
		data, err := root.ReadFile(entry.Name())
		if err != nil || json.Unmarshal(data, &meta) != nil {
			continue
		}
		metadata[base] = meta
		// An alias record can coexist with its promoted canonical history.
		// Suppress it only after the destination contains retained messages.
		if len(meta.Scope) == 0 || meta.Count <= meta.Skip {
			continue
		}
		if info, err := root.Lstat(base + ".jsonl"); err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
			continue
		}
		if _, ok := channelConversationFromMetadata(meta, channel); ok {
			for _, alias := range meta.Aliases {
				coveredAliases[sanitizeSessionKey(alias)] = true
			}
		}
	}

	var files []channelConversationFile
	for _, entry := range entries {
		if !entry.Type().IsRegular() || strings.HasSuffix(entry.Name(), ".meta.json") {
			continue
		}
		fileName := entry.Name()
		base, isJSONL := strings.CutSuffix(fileName, ".jsonl")
		if !isJSONL {
			var ok bool
			base, ok = strings.CutSuffix(fileName, ".json")
			if !ok {
				continue
			}
		}
		info, err := entry.Info()
		if err != nil || info.Size() == 0 {
			continue
		}
		meta, hasMeta := metadata[base]
		var ref channelConversation
		var matched bool
		switch {
		case isJSONL && hasMeta && (len(meta.Scope) != 0 || meta.Key != ""):
			if len(meta.Scope) == 0 && coveredAliases[base] {
				continue
			}
			if meta.Count > 0 && meta.Skip >= meta.Count {
				continue
			}
			ref, matched = channelConversationFromMetadata(meta, channel)
		case isJSONL:
			if !coveredAliases[base] {
				ref, matched = channelConversationFromLegacyFilename(base, channel, agentIDs)
			}
		default:
			if coveredAliases[base] || hasMeta || info.Size() > maxSessionJSONLLineSize {
				continue
			}
			legacy, err := readLegacyChannelConversation(root, fileName)
			if err != nil || len(legacy.Messages) == 0 {
				continue
			}
			ref, matched = channelConversationFromLegacyKey(legacy.Key, channel)
			if legacy.Key == "" {
				ref, matched = channelConversationFromLegacyFilename(base, channel, agentIDs)
			}
			ref.Updated = legacy.Updated
		}
		if !matched {
			continue
		}
		if ref.Updated.IsZero() {
			ref.Updated = info.ModTime()
		}
		ref.ID = fmt.Sprintf("%x", sha256.Sum256([]byte(dir+"\x00"+base)))
		files = append(files, channelConversationFile{ref, dir, fileName, meta.Skip})
	}
	return files, nil
}

func channelConversationFromMetadata(meta memory.SessionMeta, channel string) (channelConversation, bool) {
	if strings.HasPrefix(meta.Key, cronSessionKeyPrefix) || meta.ForkedFrom != "" {
		return channelConversation{}, false
	}
	if len(meta.Scope) == 0 {
		return channelConversationFromLegacyKey(meta.Key, channel)
	}
	var scope session.SessionScope
	if json.Unmarshal(meta.Scope, &scope) != nil || scope.Channel != channel {
		return channelConversation{}, false
	}
	kind, peer, _ := strings.Cut(scope.Values["chat"], ":")
	if peer == "" {
		peer = strings.TrimPrefix(scope.Values["sender"], channel+":")
	}
	return channelConversation{Peer: peer, Kind: kind, Agent: scope.AgentID, Updated: meta.UpdatedAt}, true
}

func channelConversationFromLegacyKey(key, channel string) (channelConversation, bool) {
	parts := strings.SplitN(key, ":", 4)
	if len(parts) != 4 || parts[0] != "agent" || parts[2] != channel || strings.HasPrefix(key, cronSessionKeyPrefix) {
		return channelConversation{}, false
	}
	kind, peer, _ := strings.Cut(parts[3], ":")
	if !isChannelPeerKind(kind) {
		kind, peer, _ = strings.Cut(peer, ":")
	}
	return channelConversation{Peer: peer, Kind: kind, Agent: parts[1]}, isChannelPeerKind(kind) && peer != ""
}

func channelConversationFromLegacyFilename(base, channel string, agentIDs []string) (channelConversation, bool) {
	for _, agent := range agentIDs {
		value, ok := strings.CutPrefix(base, "agent_"+agent+"_")
		if !ok {
			continue
		}
		value, ok = strings.CutPrefix(value, channel+"_")
		if !ok {
			return channelConversation{}, false
		}
		kind, peer, _ := strings.Cut(value, "_")
		// Without metadata an account with underscores is indistinguishable
		// from the peer. Only recognize the unambiguous channel:kind form.
		return channelConversation{Peer: peer, Kind: kind, Agent: agent}, isChannelPeerKind(kind) && peer != ""
	}
	return channelConversation{}, false
}

func isChannelPeerKind(kind string) bool {
	return kind == "direct" || kind == "group" || kind == "channel"
}

func readLegacyChannelConversation(root *os.Root, name string) (sessionFile, error) {
	var legacy sessionFile
	data, err := root.ReadFile(name)
	if err == nil {
		err = json.Unmarshal(data, &legacy)
	}
	return legacy, err
}

func readChannelConversation(entry channelConversationFile, before int) ([]channelMessage, int, error) {
	root, err := os.OpenRoot(entry.dir)
	if err != nil {
		return nil, 0, err
	}
	defer root.Close()
	var messages []channelMessage
	appendMessage := func(line int, msg protocoltypes.Message) {
		if msg.Role != "user" && msg.Role != "assistant" || messageutil.IsTransientAssistantThoughtMessage(msg) ||
			(msg.Role == "assistant" && (len(msg.ToolCalls) != 0 || assistantMessageInternalOnly(msg))) {
			return
		}
		hasAttachment := len(msg.Media) != 0 || len(msg.Attachments) != 0
		if strings.TrimSpace(msg.Content) == "" && !hasAttachment {
			return
		}
		if len(messages) == channelHistoryPageSize+1 {
			copy(messages, messages[1:])
			messages = messages[:channelHistoryPageSize]
		}
		messages = append(messages, channelMessage{line, msg.Role, msg.Content, msg.CreatedAt, hasAttachment})
	}
	if strings.HasSuffix(entry.file, ".jsonl") {
		file, err := root.Open(entry.file)
		if err != nil {
			return nil, 0, err
		}
		defer file.Close()
		scanner := bufio.NewScanner(file)
		scanner.Buffer(make([]byte, 0, 64*1024), maxSessionJSONLLineSize)
		for line := 1; (before == 0 || line < before) && scanner.Scan(); line++ {
			if line <= entry.skip {
				continue
			}
			var msg protocoltypes.Message
			if json.Unmarshal(scanner.Bytes(), &msg) == nil {
				appendMessage(line, msg)
			}
		}
		if err := scanner.Err(); err != nil {
			return nil, 0, err
		}
	} else {
		legacy, err := readLegacyChannelConversation(root, entry.file)
		if err != nil {
			return nil, 0, err
		}
		for index, msg := range legacy.Messages {
			if before != 0 && index+1 >= before {
				break
			}
			appendMessage(index+1, msg)
		}
	}
	if len(messages) > channelHistoryPageSize {
		return messages[1:], messages[1].Line, nil
	}
	if messages == nil {
		messages = []channelMessage{}
	}
	return messages, 0, nil
}
