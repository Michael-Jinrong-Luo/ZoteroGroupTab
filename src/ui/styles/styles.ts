export const UI_CSS = `
/* Group Tab UI — namespaced (#grouptab-* / .gt-*). Uses Zotero theme tokens
   with light-mode fallbacks so light/dark themes adapt automatically. */
:root {
  --gt-bg: var(--color-sidepane, #f2f2f2);
  --gt-bg-elevated: var(--material-background, #ffffff);
  --gt-bg-sunken: var(--fill-quinary, rgba(15, 23, 42, 0.05));
  --gt-surface: var(--material-background, #ffffff);
  --gt-fg: var(--fill-primary, #1f2328);
  --gt-muted: var(--fill-secondary, rgba(31, 35, 40, 0.58));
  --gt-faint: var(--fill-tertiary, rgba(31, 35, 40, 0.3));
  --gt-border: var(--color-border, rgba(15, 23, 42, 0.14));
  --gt-border-soft: var(--color-border50, rgba(15, 23, 42, 0.08));
  --gt-accent: var(--color-accent, #4072e5);
  --gt-accent-fg: #ffffff;
  --gt-danger: #c93c3c;
  --gt-success: #2e9e5b;
  --gt-hover: var(--fill-quinary, rgba(15, 23, 42, 0.055));
  --gt-active: color-mix(in srgb, var(--gt-accent) 14%, transparent);
  --gt-selected-bg: color-mix(in srgb, var(--gt-accent) 13%, transparent);
  --gt-shadow: 0 14px 38px rgba(15, 23, 42, 0.24), 0 2px 8px rgba(15, 23, 42, 0.12);
  --gt-radius: 9px;
  --gt-chip-height: 22px;
}

#grouptab-panel,
#grouptab-launcher,
#grouptab-context-menu,
#grouptab-toast,
#grouptab-root,
#grouptab-hub,
#grouptab-tab-preview {
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, "Noto Sans", sans-serif;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--gt-fg);
  -webkit-font-smoothing: antialiased;
}
#grouptab-panel *,
#grouptab-launcher *,
#grouptab-context-menu *,
#grouptab-toast *,
#grouptab-root *,
#grouptab-hub *,
#grouptab-tab-preview * {
  box-sizing: border-box;
}
#grouptab-panel button,
#grouptab-launcher button,
#grouptab-context-menu button,
#grouptab-toast button,
#grouptab-hub button {
  font: inherit;
  color: inherit;
  background: transparent;
  border: 0;
  cursor: pointer;
}
#grouptab-panel button:focus-visible,
#grouptab-hub button:focus-visible,
#grouptab-context-menu button:focus-visible,
#grouptab-launcher:focus-visible,
#grouptab-panel input:focus-visible,
#grouptab-panel select:focus-visible,
#grouptab-hub input:focus-visible,
#grouptab-hub select:focus-visible {
  outline: 2px solid var(--gt-accent);
  outline-offset: 1px;
}
.gt-icon {
  display: block;
  flex: 0 0 auto;
}

/* ---------------------------------------------------------------- panel shell */
#grouptab-panel {
  display: flex !important;
  flex-direction: column;
  width: 320px;
  min-width: 220px;
  max-width: 46%;
  align-self: stretch;
  min-height: 0;
  background: var(--gt-bg);
  color: var(--gt-fg);
  border-left: 1px solid var(--gt-border-soft);
  overflow: hidden;
  position: relative;
  z-index: 2;
  user-select: none;
}
#grouptab-panel[hidden] {
  display: none !important;
}
[data-gt-dock="left"] #grouptab-panel {
  order: -1;
  border-left: 0;
  border-right: 1px solid var(--gt-border-soft);
}
[data-gt-dock="right"] #grouptab-panel {
  order: 99;
}
[data-gt-dock="bottom"] #browser {
  flex-direction: column !important;
}
[data-gt-dock="bottom"] #grouptab-panel {
  order: 99;
  width: auto !important;
  max-width: none;
  height: 240px;
  min-height: 140px;
  border-left: 0;
  border-top: 1px solid var(--gt-border-soft);
}

.gt-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 10px 7px;
  flex: 0 0 auto;
}
.gt-brand {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-weight: 650;
  font-size: 13px;
  letter-spacing: 0.005em;
}
.gt-brand img {
  width: 20px;
  height: 20px;
  display: block;
  flex: 0 0 auto;
  border-radius: 5px;
}
.gt-brand-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gt-header-actions {
  display: flex;
  align-items: center;
  gap: 1px;
  flex: 0 0 auto;
}
.gt-icon-btn {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  color: var(--gt-muted);
  padding: 0;
  transition: background 0.12s ease, color 0.12s ease;
}
.gt-icon-btn:hover {
  background: var(--gt-hover);
  color: var(--gt-fg);
}
.gt-icon-btn:active {
  background: var(--gt-active);
}
.gt-icon-btn.gt-active {
  background: var(--gt-active);
  color: var(--gt-accent);
}
.gt-icon-btn.gt-danger:hover,
.gt-icon-btn.gt-delete-group:hover {
  background: color-mix(in srgb, var(--gt-danger) 14%, transparent);
  color: var(--gt-danger);
}
.gt-icon-btn[disabled] {
  opacity: 0.32;
  cursor: default;
  background: transparent;
}

/* search */
.gt-search-row {
  position: relative;
  padding: 0 10px 7px;
  flex: 0 0 auto;
}
.gt-search-icon {
  position: absolute;
  left: 19px;
  top: 8px;
  color: var(--gt-faint);
  pointer-events: none;
  display: inline-flex;
}
.gt-search {
  width: 100%;
  height: 30px;
  padding: 4px 28px 4px 29px;
  border-radius: 8px;
  border: 1px solid var(--gt-border-soft);
  background: var(--gt-surface);
  color: var(--gt-fg);
  font: inherit;
  font-size: 12px;
  outline: none;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
  appearance: none;
  -moz-appearance: none;
}
.gt-search::-webkit-search-cancel-button {
  display: none;
}
.gt-search::placeholder {
  color: var(--gt-faint);
}
.gt-search:focus {
  border-color: var(--gt-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--gt-accent) 16%, transparent);
}
.gt-search-clear {
  position: absolute;
  right: 15px;
  top: 5px;
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  color: var(--gt-muted);
  padding: 0;
}
.gt-search-clear:hover {
  background: var(--gt-hover);
  color: var(--gt-fg);
}
.gt-search-clear[hidden] {
  display: none !important;
}

/* selection action bar */
.gt-sel-bar {
  position: relative;
  margin: 0 8px 7px;
  padding: 6px 7px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--gt-accent) 28%, var(--gt-border-soft));
  background: color-mix(in srgb, var(--gt-accent) 9%, var(--gt-surface));
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 0 0 auto;
  animation: gt-slide-in 0.14s ease;
}
.gt-sel-bar[hidden] {
  display: none !important;
}
@keyframes gt-slide-in {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.gt-sel-info {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.gt-sel-count {
  font-weight: 650;
  font-size: 11.5px;
  color: var(--gt-accent);
}
.gt-sel-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.gt-sel-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 8px !important;
  border-radius: 6px !important;
  border: 1px solid var(--gt-border-soft) !important;
  background: var(--gt-surface) !important;
  color: var(--gt-fg) !important;
  font-size: 11.5px !important;
  font-weight: 500;
  white-space: nowrap;
  transition: background 0.1s ease, border-color 0.1s ease;
}
.gt-sel-btn:hover {
  background: var(--gt-hover) !important;
}
.gt-sel-add {
  background: var(--gt-accent) !important;
  border-color: transparent !important;
  color: var(--gt-accent-fg) !important;
  font-weight: 600;
}
.gt-sel-add:hover {
  filter: brightness(1.06);
  background: var(--gt-accent) !important;
}
.gt-sel-close:hover {
  color: var(--gt-danger) !important;
  border-color: color-mix(in srgb, var(--gt-danger) 40%, transparent) !important;
}
.gt-sel-clear {
  width: 20px;
  height: 20px;
}
.gt-sel-popover {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% + 4px);
  z-index: 20;
  padding: 4px;
  border-radius: 9px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  box-shadow: var(--gt-shadow);
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 240px;
  overflow-y: auto;
}
.gt-sel-group {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  text-align: left;
  font-size: 12px;
  color: var(--gt-fg);
}
.gt-sel-group:hover:not([disabled]) {
  background: var(--gt-hover);
}
.gt-sel-group[disabled] {
  opacity: 0.45;
  cursor: default;
}
.gt-sel-group-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex: 0 0 auto;
}
.gt-sel-group-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gt-sel-group-hint {
  flex: 0 0 auto;
  display: inline-flex;
  color: var(--gt-muted);
  font-size: 10.5px;
}
.gt-sel-popover-empty {
  padding: 7px 8px;
  color: var(--gt-muted);
  font-size: 11.5px;
}
.gt-sel-group-new {
  margin-top: 2px;
  border-top: 1px solid var(--gt-border-soft);
  border-radius: 0 0 6px 6px;
  padding-top: 7px;
  color: var(--gt-accent);
  font-weight: 600;
}

/* body */
.gt-panel-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 1px 8px 10px;
  scrollbar-width: thin;
  scrollbar-color: var(--gt-faint) transparent;
}
.gt-panel-body::-webkit-scrollbar {
  width: 8px;
}
.gt-panel-body::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--gt-faint) 50%, transparent);
  border-radius: 4px;
  border: 2px solid transparent;
  background-clip: padding-box;
}

/* empty state */
.gt-sidebar-empty {
  margin: 8px 2px 12px;
  padding: 20px 16px;
  border-radius: 11px;
  border: 1px dashed var(--gt-border);
  background: color-mix(in srgb, var(--gt-surface) 65%, transparent);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.gt-sidebar-empty-icon {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--gt-active);
  color: var(--gt-accent);
  margin-bottom: 4px;
}
.gt-sidebar-empty-title {
  font-weight: 650;
  font-size: 13px;
}
.gt-sidebar-empty-desc {
  color: var(--gt-muted);
  font-size: 11.5px;
  line-height: 1.45;
  max-width: 220px;
}
.gt-sidebar-empty-cta {
  margin-top: 8px;
}

/* group sections */
.gt-group {
  --gt-group-color: #3b73d9;
  --gt-group-fg: #ffffff;
  position: relative;
  margin: 0 0 6px;
  border-radius: 10px;
  border: 1px solid var(--gt-border-soft);
  border-left: 3px solid var(--gt-group-color);
  background: color-mix(in srgb, var(--gt-group-color) 5%, var(--gt-surface));
  overflow: visible;
  transition: border-color 0.12s ease, box-shadow 0.12s ease, background 0.12s ease;
}
.gt-group:hover {
  border-color: color-mix(in srgb, var(--gt-group-color) 32%, var(--gt-border-soft));
  border-left-color: var(--gt-group-color);
}
.gt-group.gt-drop-target {
  background: color-mix(in srgb, var(--gt-group-color) 10%, var(--gt-surface));
  box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--gt-group-color) 55%, transparent);
}
.gt-group-header {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 34px;
  padding: 4px 5px 4px 4px;
  border-radius: 9px 9px 0 0;
}
.gt-group-chevron {
  width: 22px !important;
  height: 22px !important;
}
.gt-group-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: var(--gt-group-color);
  border: 1px solid color-mix(in srgb, var(--gt-group-color) 65%, #000);
  padding: 0;
  cursor: pointer;
  transition: transform 0.12s ease;
  margin-right: 1px;
}
.gt-group-dot:hover {
  transform: scale(1.18);
}
.gt-group-name {
  flex: 1 1 auto;
  min-width: 0;
  font-weight: 620;
  font-size: 12.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 2px 4px;
  border-radius: 5px;
  cursor: default;
}
.gt-group-name:hover {
  background: var(--gt-hover);
}
.gt-group-count {
  flex: 0 0 auto;
  min-width: 19px;
  height: 18px;
  padding: 0 6px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--gt-group-color) 15%, transparent);
  color: var(--gt-fg);
  font-size: 10.5px;
  font-weight: 650;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.gt-group-header-slot {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  flex: 0 0 auto;
}
.gt-group-header .gt-slot,
.gt-chip .gt-slot {
  display: inline-flex;
  align-items: center;
  gap: 1px;
}
.gt-group-header .gt-slot-item,
.gt-chip .gt-slot-item {
  display: inline-flex;
  align-items: center;
}
.gt-group-header .gt-icon-btn {
  width: 22px;
  height: 22px;
}
.gt-group-header .gt-icon-btn.gt-active {
  background: var(--gt-active);
  color: var(--gt-accent);
}
.gt-group-header .gt-lock-btn.gt-locked {
  color: var(--gt-accent);
}
.gt-group-edit,
.gt-group-close,
.gt-group-delete {
  width: 22px !important;
  height: 22px !important;
  opacity: 0;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}
.gt-group-header:hover .gt-group-edit,
.gt-group-header:hover .gt-group-close,
.gt-group-header:hover .gt-group-delete,
.gt-group-header:focus-within .gt-group-edit,
.gt-group-header:focus-within .gt-group-close,
.gt-group-header:focus-within .gt-group-delete {
  opacity: 1;
}
.gt-rename-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 25px;
  padding: 1px 6px;
  border-radius: 5px;
  border: 1px solid var(--gt-accent);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  font: inherit;
  font-weight: 600;
  outline: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--gt-accent) 15%, transparent);
}
.gt-color-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 2px 9px 8px 32px;
}
.gt-swatch {
  width: 17px;
  height: 17px;
  border-radius: 50%;
  border: 2px solid transparent;
  padding: 0;
  cursor: pointer;
  transition: transform 0.1s ease;
}
.gt-swatch:hover {
  transform: scale(1.15);
}
.gt-swatch.gt-selected {
  border-color: var(--gt-fg);
  box-shadow: 0 0 0 1px var(--gt-bg-elevated);
}
.gt-collapsed-hint {
  display: flex;
  align-items: center;
  gap: 4px;
  width: calc(100% - 10px);
  margin: 0 5px 5px;
  padding: 3px 7px 3px 30px;
  border-radius: 6px;
  color: var(--gt-muted);
  font-size: 11px;
  text-align: left;
  background: transparent;
}
.gt-group.gt-collapsed .gt-group-slot {
  display: none !important;
}
.gt-collapsed-hint:hover {
  background: var(--gt-hover);
  color: var(--gt-fg);
}
.gt-collapsed-hint[hidden] {
  display: none !important;
}
.gt-members {
  padding: 0 4px 4px 5px;
}
.gt-members[hidden] {
  display: none !important;
}
.gt-group-empty {
  padding: 4px 8px 7px 28px;
  color: var(--gt-muted);
  font-size: 11px;
  font-style: italic;
}
.gt-group-slot {
  padding: 0 6px 5px 7px;
}
.gt-group-slot:empty {
  display: none;
}

/* tab rows */
.gt-tab-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 30px;
  padding: 3px 3px 3px 7px;
  margin: 1px 0;
  border-radius: 7px;
  cursor: default;
  transition: background 0.1s ease, box-shadow 0.1s ease;
}
.gt-tab-item:hover {
  background: var(--gt-hover);
}
.gt-tab-item.gt-selected {
  background: var(--gt-selected-bg);
}
.gt-tab-item.gt-selected::before {
  content: "";
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 2.5px;
  border-radius: 2px;
  background: var(--gt-accent);
}
.gt-tab-item.gt-selected .gt-tab-title {
  font-weight: 600;
}
.gt-tab-item.gt-multi {
  background: color-mix(in srgb, var(--gt-accent) 17%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--gt-accent) 48%, transparent);
}
.gt-tab-item.gt-multi.gt-selected {
  background: color-mix(in srgb, var(--gt-accent) 22%, transparent);
}
.gt-tab-item.gt-dragging {
  opacity: 0.4;
}
.gt-tab-item[draggable="true"] {
  cursor: grab;
}
.gt-tab-item[draggable="true"]:active {
  cursor: grabbing;
}
.gt-tab-item.gt-drop-before {
  box-shadow: inset 0 2px 0 0 var(--gt-accent);
}
.gt-tab-item.gt-drop-after {
  box-shadow: inset 0 -2px 0 0 var(--gt-accent);
}
.gt-tab-kind {
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--gt-muted);
}
.gt-tab-kind.gt-kind-reader {
  color: #4072e5;
}
.gt-tab-kind.gt-kind-note {
  color: #c2871c;
}
.gt-tab-kind.gt-kind-library {
  color: var(--gt-muted);
}
.gt-tab-title {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gt-tab-reading-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--gt-faint);
}
.gt-tab-reading-dot.gt-reading-status-reading {
  background: var(--gt-accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--gt-accent) 22%, transparent);
}
.gt-tab-reading-dot.gt-reading-status-done {
  background: var(--gt-success);
}
.gt-tab-actions {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 1px;
  opacity: 0;
  transition: opacity 0.1s ease;
}
.gt-tab-item:hover .gt-tab-actions,
.gt-tab-item:focus-within .gt-tab-actions {
  opacity: 1;
}
.gt-tab-actions .gt-icon-btn {
  width: 20px;
  height: 20px;
  border-radius: 5px;
}
.gt-tab-actions .gt-icon-btn .gt-icon {
  width: 12px;
  height: 12px;
}
.gt-tab-actions .gt-close-tab:hover {
  color: var(--gt-danger);
  background: color-mix(in srgb, var(--gt-danger) 14%, transparent);
}

/* ungrouped / pinned sections */
.gt-section {
  margin-top: 8px;
  border-radius: 9px;
}
.gt-section-head {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding: 5px 7px;
  border-radius: 7px;
  color: var(--gt-muted);
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: 0.055em;
  text-transform: uppercase;
  text-align: left;
}
.gt-section-head:hover {
  background: var(--gt-hover);
  color: var(--gt-fg);
}
.gt-section-count {
  margin-left: auto;
  font-weight: 550;
  letter-spacing: 0;
  opacity: 0.85;
}
.gt-section-body {
  padding: 1px 0 3px;
}
.gt-section-body[hidden] {
  display: none !important;
}
.gt-section.gt-drop-target {
  background: var(--gt-active);
  box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--gt-accent) 50%, transparent);
}
.gt-empty {
  margin: 3px 4px 6px;
  padding: 9px 10px;
  border: 1px dashed var(--gt-border);
  border-radius: 8px;
  color: var(--gt-muted);
  font-size: 11.5px;
  text-align: center;
}
.gt-search-empty {
  padding: 22px 10px;
  text-align: center;
  color: var(--gt-muted);
  font-size: 12px;
}
.gt-search-empty[hidden] {
  display: none !important;
}

/* footer */
.gt-panel-footer {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 8px 5px 11px;
  border-top: 1px solid var(--gt-border-soft);
  color: var(--gt-muted);
  font-size: 10.5px;
  background: color-mix(in srgb, var(--gt-bg) 80%, var(--gt-surface));
}
.gt-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gt-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--gt-success);
  flex: 0 0 auto;
}
.gt-status.gt-status-degraded {
  color: var(--gt-danger);
}
.gt-status.gt-status-degraded .gt-status-dot {
  background: var(--gt-danger);
}
.gt-footer-actions {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  flex: 0 0 auto;
}
.gt-footer-actions .gt-icon-btn {
  width: 24px;
  height: 24px;
}

/* resize handle */
.gt-panel-resize {
  position: absolute;
  z-index: 3;
  background: transparent;
  transition: background 0.12s ease;
}
[data-gt-dock="right"] .gt-panel-resize {
  left: 0;
  top: 0;
  bottom: 0;
  width: 5px;
  cursor: col-resize;
}
[data-gt-dock="left"] .gt-panel-resize {
  right: 0;
  top: 0;
  bottom: 0;
  width: 5px;
  cursor: col-resize;
}
[data-gt-dock="bottom"] .gt-panel-resize {
  left: 0;
  right: 0;
  top: 0;
  height: 5px;
  cursor: row-resize;
}
.gt-panel-resize:hover,
.gt-panel-resize.gt-resizing {
  background: color-mix(in srgb, var(--gt-accent) 60%, transparent);
}

/* launcher when panel hidden */
#grouptab-launcher {
  position: fixed;
  right: 14px;
  top: 86px;
  z-index: 1200;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px 0 8px;
  border-radius: 15px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
  cursor: pointer;
  -moz-window-dragging: no-drag;
  touch-action: none;
  font-weight: 600;
  font-size: 11.5px;
  transition: border-color 0.12s ease, transform 0.12s ease;
}
#grouptab-launcher[hidden] {
  display: none !important;
}
#grouptab-launcher img {
  width: 17px;
  height: 17px;
  border-radius: 4px;
}
#grouptab-launcher:hover {
  border-color: var(--gt-accent);
  transform: translateY(-1px);
}
#grouptab-launcher.gt-launcher-dragging {
  cursor: grabbing;
  transform: none !important;
  transition: none !important;
  opacity: 0.92;
}

/* ------------------------------------------------------------ overlay layer */
#grouptab-root {
  position: fixed;
  inset: 0;
  z-index: 900;
  pointer-events: none;
  overflow: hidden;
}
#grouptab-root[hidden] {
  display: none !important;
}
.gt-chip {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 3px;
  height: var(--gt-chip-height);
  padding: 0 7px 0 5px;
  border-radius: 999px;
  background: var(--gt-group-color);
  color: var(--gt-group-fg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
  pointer-events: auto;
  /*
   * The new-tab-bar container is a native window-drag region
   * (moz-window-dragging: drag). The overlay is a sibling of that
   * container, not a child, so on Windows the OS still classified the
   * chip's pixels as HTCAPTION and swallowed real mouse clicks as window
   * drags (synthetic .click()/sendMouseEvent tests bypass that hit-testing).
   * Explicitly subtract the chip from the drag region so a real click lands.
   */
  -moz-window-dragging: no-drag;
  cursor: pointer;
  user-select: none;
  overflow: hidden;
  white-space: nowrap;
  transition: filter 0.12s ease, box-shadow 0.12s ease;
}
.gt-chip * {
  -moz-window-dragging: no-drag;
}
.gt-chip:hover {
  filter: brightness(1.07);
}
.gt-chip.gt-chip-collapsed {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--gt-group-color) 32%, transparent), 0 1px 3px rgba(0, 0, 0, 0.2);
}
.gt-chip.gt-chip-more {
  background: var(--gt-bg-elevated);
  color: var(--gt-muted);
  border: 1px solid var(--gt-border);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
  justify-content: center;
  padding: 0 6px;
}
.gt-chip-chevron {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  opacity: 0.9;
}
.gt-chip-name {
  flex: 1 1 auto;
  min-width: 0;
  max-width: none;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.005em;
}
.gt-chip-count {
  flex: 0 0 auto;
  font-size: 9.5px;
  font-weight: 600;
  opacity: 0.82;
}
.gt-chip .gt-slot-item button,
.gt-chip button.gt-chip-btn {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  padding: 0;
  line-height: 1;
  color: var(--gt-group-fg);
  background: transparent;
  opacity: 0.86;
}
.gt-chip .gt-slot-item button .gt-icon {
  width: 11px;
  height: 11px;
}
.gt-chip .gt-slot-item button:hover,
.gt-chip button.gt-chip-btn:hover {
  background: rgba(255, 255, 255, 0.24);
  opacity: 1;
}
.gt-chip-lock {
  display: inline-flex;
  align-items: center;
  opacity: 0.9;
}

/* native multi-selection highlight */
.tabs-wrapper .tab.gt-tab-multiselected {
  box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.92), inset 0 0 0 4px var(--color-accent, #4072e5) !important;
  border-radius: 7px;
}

/* -------------------------------------------------------------- context menu */
#grouptab-context-menu {
  position: fixed;
  z-index: 2147483000;
  min-width: 184px;
  max-width: 290px;
  padding: 4px;
  border-radius: 9px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  box-shadow: var(--gt-shadow);
  user-select: none;
  -moz-window-dragging: no-drag;
  animation: gt-pop 0.1s ease;
}
#grouptab-context-menu * {
  -moz-window-dragging: no-drag;
}
@keyframes gt-pop {
  from {
    opacity: 0;
    transform: translateY(-2px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.gt-menu-item {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 6px 9px;
  border-radius: 6px;
  text-align: left;
  font-size: 12px !important;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--gt-fg);
}
.gt-menu-item[disabled] {
  opacity: 0.45;
  cursor: default;
}
.gt-menu-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.gt-menu-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gt-menu-meta {
  flex: 0 0 auto;
  font-size: 10.5px;
  font-weight: 600;
  opacity: 0.6;
}
.gt-menu-item:hover {
  background: var(--gt-hover);
}
.gt-menu-item.gt-danger {
  color: var(--gt-danger);
}
.gt-menu-item.gt-danger:hover {
  background: color-mix(in srgb, var(--gt-danger) 13%, transparent);
}
.gt-menu-separator {
  height: 1px;
  margin: 4px 5px;
  background: var(--gt-border-soft);
}

/* -------------------------------------------------------------- toast */
#grouptab-toast {
  position: fixed;
  left: 50%;
  bottom: 28px;
  transform: translate(-50%, 8px);
  z-index: 2147483000;
  max-width: 70vw;
  padding: 8px 14px;
  border-radius: 9px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  box-shadow: var(--gt-shadow);
  font-size: 12px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.16s ease, transform 0.16s ease;
}
#grouptab-toast.gt-show {
  opacity: 1;
  transform: translate(-50%, 0);
}
#grouptab-toast.gt-toast-error {
  border-color: var(--gt-danger);
  color: var(--gt-danger);
}
#grouptab-toast.gt-toast-warn {
  border-color: color-mix(in srgb, #cc8b1a 55%, var(--gt-border));
}

/* ---------------------------------------------------------------- hub dialog */
.gt-hub-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147482400;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 24px;
  background: rgba(15, 23, 42, 0.38);
  backdrop-filter: blur(2px);
  animation: gt-fade 0.14s ease;
}
@keyframes gt-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
.gt-hub {
  width: min(880px, calc(100vw - 48px));
  height: min(640px, calc(100vh - 80px));
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  box-shadow: var(--gt-shadow);
  overflow: hidden;
  animation: gt-hub-in 0.16s ease;
}
@keyframes gt-hub-in {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.99);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.gt-hub-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--gt-border-soft);
  background: color-mix(in srgb, var(--gt-bg-elevated) 85%, var(--gt-bg));
  flex: 0 0 auto;
}
.gt-hub-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.gt-hub-brand-icon {
  width: 20px;
  height: 20px;
  border-radius: 5px;
  display: block;
}
.gt-hub-title {
  font-size: 14px;
  font-weight: 650;
  letter-spacing: 0.005em;
}
.gt-hub-close {
  width: 28px;
  height: 28px;
  border-radius: 7px;
}
.gt-hub-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}
.gt-hub-nav {
  flex: 0 0 188px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 8px;
  border-right: 1px solid var(--gt-border-soft);
  background: var(--gt-bg);
  overflow-y: auto;
}
.gt-hub-tab {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border-radius: 7px;
  text-align: left;
  color: var(--gt-muted);
  font-size: 12.5px;
  font-weight: 500;
  transition: background 0.1s ease, color 0.1s ease;
}
.gt-hub-tab:hover {
  background: var(--gt-hover);
  color: var(--gt-fg);
}
.gt-hub-tab.gt-active {
  background: var(--gt-selected-bg);
  color: var(--gt-accent);
  font-weight: 650;
}
.gt-hub-tab-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gt-hub-content {
  flex: 1 1 auto;
  min-width: 0;
  overflow-y: auto;
  padding: 16px 18px 20px;
  background: var(--gt-bg-elevated);
}
.gt-hub-panel {
  display: block;
}
.gt-hub-empty {
  padding: 40px 16px;
  text-align: center;
  color: var(--gt-muted);
  font-size: 12.5px;
}
.gt-hub-details > summary {
  display: none !important;
}
.gt-hub-details {
  margin: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  padding: 0 !important;
}
.gt-hub-content .gt-details-body {
  padding: 0 !important;
}

/* -------------------------------------------------------------- preview card */
#grouptab-tab-preview,
.gt-tab-preview {
  position: fixed;
  z-index: 2147481500;
  width: 340px;
  max-width: calc(100vw - 16px);
  border-radius: 12px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  box-shadow: var(--gt-shadow);
  pointer-events: none;
  user-select: none;
  overflow: hidden;
  animation: gt-preview-in 0.12s ease;
}
@keyframes gt-preview-in {
  from {
    opacity: 0;
    transform: translateY(3px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.gt-preview-thumb {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 10;
  background: var(--gt-bg-sunken);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  border-bottom: 1px solid var(--gt-border-soft);
}
.gt-preview-thumb-canvas {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top center;
  background: #ffffff;
}
.gt-preview-thumb-canvas[hidden] {
  display: none !important;
}
.gt-preview-thumb-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--gt-muted);
  font-size: 11.5px;
}
.gt-preview-thumb-placeholder[hidden] {
  display: none !important;
}
.gt-preview-body {
  padding: 11px 12px 9px;
}
.gt-preview-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.gt-preview-kind {
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--gt-bg-sunken);
  color: var(--gt-muted);
}
.gt-preview-kind.gt-kind-reader {
  color: #4072e5;
  background: color-mix(in srgb, #4072e5 12%, transparent);
}
.gt-preview-kind.gt-kind-note {
  color: #c2871c;
  background: color-mix(in srgb, #c2871c 14%, transparent);
}
.gt-preview-title {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12.5px;
  font-weight: 650;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.gt-preview-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 8px;
}
.gt-preview-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--gt-bg-sunken);
  color: var(--gt-muted);
  font-size: 10.5px;
  font-weight: 550;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}
.gt-preview-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: 0 0 auto;
}
.gt-preview-badge.gt-reading-status-reading {
  color: var(--gt-accent);
  background: var(--gt-active);
}
.gt-preview-badge.gt-reading-status-done {
  color: var(--gt-success);
  background: color-mix(in srgb, var(--gt-success) 12%, transparent);
}
.gt-preview-detail {
  margin-top: 8px;
  color: var(--gt-muted);
  font-size: 11.5px;
  line-height: 1.45;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.gt-preview-line + .gt-preview-line {
  margin-top: 1px;
}
.gt-preview-muted {
  font-style: italic;
  color: var(--gt-faint);
}
.gt-preview-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 8px;
}
.gt-preview-tag {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--gt-bg-sunken);
  color: var(--gt-muted);
  font-size: 10.5px;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}
.gt-preview-tag-more {
  opacity: 0.8;
}
.gt-preview-footer {
  margin-top: 9px;
  padding-top: 6px;
  border-top: 1px solid var(--gt-border-soft);
  color: var(--gt-faint);
  font-size: 10px;
  text-align: right;
}

/* Held large preview: a pointer-transparent, centred high-resolution card. */
.gt-tab-preview-large {
  position: fixed;
  inset: 0;
  z-index: 2147481600;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  box-sizing: border-box;
  pointer-events: none;
}
.gt-tab-preview-large[hidden] {
  display: none !important;
}
.gt-preview-large-card {
  display: flex;
  flex-direction: column;
  max-width: calc(100vw - 48px);
  max-height: calc(100vh - 48px);
  overflow: hidden;
  border-radius: 14px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.38), 0 2px 8px rgba(0, 0, 0, 0.2);
  pointer-events: none;
  -moz-window-dragging: no-drag;
}
.gt-preview-large-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 10px 14px;
  border-bottom: 1px solid var(--gt-border-soft);
  background: var(--gt-bg-elevated);
  font-size: 12px;
}
.gt-preview-large-kind {
  flex: 0 0 auto;
  display: flex;
  color: var(--gt-muted);
}
.gt-preview-large-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 650;
}
.gt-preview-large-hint {
  flex: 0 0 auto;
  margin-left: auto;
  color: var(--gt-faint);
  font-size: 10px;
  white-space: nowrap;
}
.gt-preview-large-body {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: #ffffff;
}
.gt-preview-large-canvas {
  display: block;
  max-width: 100%;
  object-fit: contain;
  background: #ffffff;
}
.gt-preview-large-canvas[hidden] {
  display: none !important;
}
.gt-preview-large-placeholder {
  min-width: 320px;
  padding: 70px 60px;
  text-align: center;
  color: var(--gt-muted);
  background: var(--gt-bg-sunken);
  font-size: 12px;
}
.gt-preview-large-placeholder[hidden] {
  display: none !important;
}

/* -------------------------------------------------------------- modal */
.gt-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147482000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(15, 23, 42, 0.42);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, "Noto Sans", sans-serif;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--gt-fg);
}
.gt-modal-backdrop * {
  box-sizing: border-box;
}
.gt-modal {
  width: min(440px, calc(100vw - 48px));
  padding: 18px;
  border-radius: 12px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  box-shadow: var(--gt-shadow);
}
.gt-modal-title {
  font-size: 14px;
  font-weight: 650;
  margin-bottom: 6px;
}
.gt-modal-message {
  color: var(--gt-muted);
  margin-bottom: 12px;
  white-space: pre-wrap;
}
.gt-modal-input {
  box-sizing: border-box;
  width: 100%;
  height: 32px;
  margin-bottom: 12px;
  padding: 0 10px;
  border: 1px solid var(--gt-border);
  border-radius: 7px;
  background: var(--gt-bg);
  color: var(--gt-fg);
  font: inherit;
  font-size: 13px;
  outline: none;
}
.gt-modal-input:focus {
  border-color: var(--gt-accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--gt-accent) 22%, transparent);
}
.gt-archive-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 4px;
  border-top: 1px solid var(--gt-border-soft);
}
.gt-archive-dot {
  flex: 0 0 auto;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}
.gt-archive-info {
  flex: 1 1 auto;
  min-width: 0;
}
.gt-archive-name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.gt-archive-meta,
.gt-archive-preview,
.gt-archive-hint {
  color: var(--gt-muted);
  font-size: 11px;
}
.gt-archive-preview {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gt-archive-actions {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}
.gt-archive-hint {
  margin-top: 10px;
  white-space: pre-wrap;
}
.gt-archive-search {
  box-sizing: border-box;
  width: 100%;
  height: 28px;
  margin-bottom: 6px;
  padding: 0 8px;
  border: 1px solid var(--gt-border);
  border-radius: 7px;
  background: var(--gt-bg);
  color: var(--gt-fg);
  font: inherit;
  font-size: 12px;
  outline: none;
}
.gt-archive-search:focus {
  border-color: var(--gt-accent);
}
.gt-archive-note {
  margin-top: 3px;
  padding-left: 6px;
  border-left: 2px solid var(--gt-border);
  color: var(--gt-fg);
  font-size: 11px;
  white-space: pre-wrap;
}
.gt-sync-folder {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-bottom: 4px;
}
.gt-sync-folder-label {
  flex: 0 0 auto;
  font-weight: 600;
}
.gt-sync-folder-path {
  min-width: 0;
  font-size: 11px;
  overflow-wrap: anywhere;
  color: var(--gt-muted);
}
.gt-sync-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin: 4px 0 8px;
  color: var(--gt-muted);
  font-size: 11px;
}
.gt-sync-actions {
  margin: 4px 0 8px;
}
.gt-sync-hint {
  margin-bottom: 10px;
  color: var(--gt-muted);
  font-size: 11px;
  white-space: pre-wrap;
}
.gt-sync-conflicts-title {
  margin-top: 8px;
  font-weight: 600;
}
.gt-sync-conflict {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
  border-top: 1px solid var(--gt-border-soft);
}
.gt-sync-conflict-info {
  flex: 1 1 160px;
  min-width: 0;
}
.gt-sync-conflict-name {
  font-size: 12px;
  overflow-wrap: anywhere;
}
.gt-sync-conflict-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.gt-guide-intro {
  color: var(--gt-muted);
  font-size: 12px;
  margin-bottom: 10px;
}
.gt-guide-section-title {
  margin-top: 12px;
  margin-bottom: 4px;
  font-weight: 650;
}
.gt-guide-text {
  color: var(--gt-muted);
  font-size: 12px;
  white-space: pre-wrap;
}
.gt-guide-list {
  margin: 0;
  padding-left: 18px;
  color: var(--gt-muted);
  font-size: 12px;
  line-height: 1.55;
}
.gt-guide-list li {
  margin-bottom: 3px;
}
.gt-guide-actions {
  margin-top: 10px;
}
.gt-modal-remember {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
  color: var(--gt-muted);
}
.gt-modal-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
.gt-modal .gt-btn,
.gt-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font: inherit;
  color: var(--gt-fg);
  padding: 5px 11px;
  border-radius: 6px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  cursor: pointer;
  transition: background 0.1s ease, border-color 0.1s ease;
}
.gt-modal .gt-btn:hover,
.gt-btn:hover {
  background: var(--gt-hover);
}
.gt-modal .gt-btn.gt-primary,
.gt-btn.gt-primary {
  border-color: var(--gt-accent);
  background: var(--gt-accent);
  color: var(--gt-accent-fg);
  font-weight: 600;
}
.gt-modal .gt-btn.gt-primary:hover,
.gt-btn.gt-primary:hover {
  filter: brightness(1.06);
  background: var(--gt-accent);
}
.gt-btn.gt-danger,
.gt-modal .gt-btn.gt-danger {
  color: var(--gt-danger);
}

/* ------------------------------------------------------- command palette */
.gt-palette-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147482500;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 12vh;
  background: rgba(15, 23, 42, 0.32);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, "Noto Sans", sans-serif;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--gt-fg);
}
.gt-palette-backdrop * {
  box-sizing: border-box;
}
.gt-palette {
  width: min(580px, calc(100vw - 64px));
  max-height: 62vh;
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  box-shadow: var(--gt-shadow);
  overflow: hidden;
}
.gt-palette-input {
  width: 100%;
  padding: 11px 14px;
  border: 0;
  border-bottom: 1px solid var(--gt-border-soft);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  font: inherit;
  font-size: 13px;
  outline: none;
}
.gt-palette-list {
  flex: 1;
  overflow-y: auto;
  padding: 5px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.gt-palette-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.gt-palette-item:hover,
.gt-palette-item.gt-active {
  background: var(--gt-hover);
}
.gt-palette-kind {
  flex-shrink: 0;
  min-width: 48px;
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--gt-bg-sunken);
  color: var(--gt-muted);
  font-size: 10px;
  text-align: center;
}
.gt-palette-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.gt-palette-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.gt-palette-subtitle {
  color: var(--gt-muted);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gt-palette-empty {
  padding: 16px;
  color: var(--gt-muted);
  text-align: center;
}
.gt-palette-hint {
  padding: 6px 11px;
  border-top: 1px solid var(--gt-border-soft);
  color: var(--gt-muted);
  font-size: 10.5px;
  background: var(--gt-bg);
}

/* ------------------------------------------------------------ feature panels */
.gt-details {
  border-radius: 9px;
}
.gt-details > summary {
  list-style: none;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 650;
  font-size: 13px;
  color: var(--gt-fg);
  padding: 2px 0 8px;
}
.gt-details > summary::-webkit-details-marker {
  display: none;
}
.gt-summary-label {
  flex: 1 1 auto;
  min-width: 0;
}
.gt-details-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.gt-hub-content .gt-details > summary {
  display: none;
}
.gt-hub-content input,
.gt-hub-content select,
.gt-hub-content textarea {
  font: inherit;
  font-size: 12px;
}
.gt-input,
.gt-select,
.gt-ws-input,
.gt-recovery-search {
  min-width: 0;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  font: inherit;
  font-size: 12px;
  outline: none;
}
.gt-input:focus,
.gt-select:focus,
.gt-ws-input:focus,
.gt-recovery-search:focus {
  border-color: var(--gt-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--gt-accent) 14%, transparent);
}
.gt-field-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
}
.gt-section-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  align-items: center;
}
.gt-details-body .gt-btn,
.gt-rule-form .gt-btn,
.gt-rules-list .gt-btn,
.gt-wizard-list .gt-btn,
.gt-recovery-actions .gt-btn,
.gt-ws-actions .gt-btn,
.gt-reading-actions .gt-btn,
.gt-dup-actions .gt-btn,
.gt-focus-actions .gt-btn,
.gt-group-notes .gt-btn,
.gt-collection-sync .gt-btn,
.gt-group-reading .gt-btn,
.gt-rule-actions .gt-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font: inherit;
  font-size: 11.5px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.1s ease, border-color 0.1s ease;
}
.gt-details-body .gt-btn:hover,
.gt-rule-form .gt-btn:hover,
.gt-rules-list .gt-btn:hover,
.gt-wizard-list .gt-btn:hover,
.gt-recovery-actions .gt-btn:hover,
.gt-ws-actions .gt-btn:hover,
.gt-reading-actions .gt-btn:hover,
.gt-dup-actions .gt-btn:hover,
.gt-focus-actions .gt-btn:hover,
.gt-group-notes .gt-btn:hover,
.gt-collection-sync .gt-btn:hover,
.gt-group-reading .gt-btn:hover,
.gt-rule-actions .gt-btn:hover {
  background: var(--gt-hover);
}
.gt-details-body .gt-btn.gt-primary {
  border-color: var(--gt-accent);
  background: var(--gt-accent);
  color: var(--gt-accent-fg);
  font-weight: 600;
}
.gt-details-body .gt-btn.gt-danger,
.gt-rule-actions .gt-btn.gt-danger,
.gt-ws-actions .gt-btn.gt-danger,
.gt-reading-actions .gt-btn.gt-danger,
.gt-recovery-actions .gt-btn.gt-danger,
.gt-group-notes .gt-btn.gt-danger,
.gt-collection-sync .gt-btn.gt-danger {
  color: var(--gt-danger);
}

/* workspaces */
.gt-ws-form {
  display: flex;
  gap: 6px;
  margin-bottom: 2px;
}
.gt-ws-input {
  flex: 1;
}
.gt-ws-list,
.gt-reading-list,
.gt-recovery-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.gt-ws-row,
.gt-reading-row,
.gt-recovery-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--gt-border-soft);
  background: color-mix(in srgb, var(--gt-bg) 35%, var(--gt-bg-elevated));
  transition: border-color 0.1s ease, background 0.1s ease;
}
.gt-ws-row:hover,
.gt-reading-row:hover,
.gt-recovery-row:hover {
  border-color: var(--gt-border);
  background: var(--gt-bg-elevated);
}
.gt-ws-main,
.gt-reading-main,
.gt-recovery-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.gt-ws-name,
.gt-reading-title,
.gt-recovery-title {
  font-weight: 620;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gt-ws-meta,
.gt-recovery-meta,
.gt-reading-meta {
  color: var(--gt-muted);
  font-size: 11px;
}
.gt-ws-readonly-badge {
  display: inline-block;
  margin-left: 4px;
  padding: 0 5px;
  border: 1px solid var(--gt-border-soft);
  border-radius: 999px;
  background: var(--gt-bg-sunken);
  color: var(--gt-muted);
  font-size: 9.5px;
  font-weight: 600;
  vertical-align: middle;
}
.gt-ws-actions,
.gt-reading-actions,
.gt-recovery-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.gt-ws-rename-input {
  flex: 1;
  min-width: 0;
  padding: 3px 6px;
  border-radius: 5px;
  border: 1px solid var(--gt-accent);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  font: inherit;
}

/* reading queue */
.gt-reading-summary {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 2px;
}
.gt-reading-progress {
  display: flex;
  align-items: center;
  gap: 8px;
}
.gt-reading-bar {
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: var(--gt-bg-sunken);
  overflow: hidden;
}
.gt-reading-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--gt-accent);
  transition: width 0.2s ease;
}
.gt-reading-summary-text {
  color: var(--gt-muted);
  font-size: 11.5px;
}
.gt-reading-status-to-read {
  color: var(--gt-muted);
}
.gt-reading-status-reading {
  color: var(--gt-accent);
  font-weight: 600;
}
.gt-reading-status-done {
  color: var(--gt-success);
  font-weight: 600;
}
.gt-reading-toolbar {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  align-items: center;
}
.gt-reading-status-select {
  padding: 2px 5px;
  border-radius: 5px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  font-size: 11px;
}
.gt-group-reading {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 1px 1px;
  color: var(--gt-muted);
  font-size: 11px;
}
.gt-group-reading .gt-reading-bar {
  height: 4px;
  min-width: 40px;
}
.gt-group-reading .gt-btn {
  padding: 1px 6px !important;
  font-size: 10.5px !important;
}

/* recovery center */
.gt-recovery-crash {
  margin-bottom: 2px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--gt-danger) 45%, transparent);
  background: color-mix(in srgb, var(--gt-danger) 9%, transparent);
  color: var(--gt-danger);
  font-size: 12px;
}
.gt-recovery-search {
  width: 100%;
}
.gt-recovery-subtitle {
  margin: 8px 0 2px;
  color: var(--gt-muted);
  font-weight: 650;
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: 0.055em;
}
.gt-recovery-kind {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--gt-bg-sunken);
  color: var(--gt-muted);
  font-size: 10px;
  margin-right: 4px;
  font-weight: 600;
}
.gt-recovery-limit {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--gt-muted);
}
.gt-recovery-no-matches {
  padding: 10px;
  text-align: center;
  color: var(--gt-muted);
  font-size: 11.5px;
}

/* rules */
.gt-rule-form {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-bottom: 4px;
  padding: 10px;
  border-radius: 9px;
  border: 1px solid var(--gt-border-soft);
  background: color-mix(in srgb, var(--gt-bg) 40%, var(--gt-bg-elevated));
}
.gt-rule-conditions {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.gt-rule-condition-row {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.gt-rule-condition-row .gt-select,
.gt-rule-condition-row .gt-input {
  font-size: 11.5px;
  padding: 3px 5px;
  max-width: 150px;
}
.gt-rule-value-holder {
  display: inline-flex;
  flex: 1;
  min-width: 90px;
}
.gt-rule-value-holder .gt-input,
.gt-rule-value-holder .gt-select {
  flex: 1;
  max-width: none;
}
.gt-rule-combinator,
.gt-rule-action {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 11.5px;
}
.gt-rules-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.gt-rule-row,
.gt-wizard-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--gt-border-soft);
  background: color-mix(in srgb, var(--gt-bg) 35%, var(--gt-bg-elevated));
}
.gt-rule-main,
.gt-wizard-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.gt-rule-row-name,
.gt-wizard-title {
  font-weight: 620;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gt-rule-row-summary,
.gt-wizard-meta {
  color: var(--gt-muted);
  font-size: 11px;
  word-break: break-word;
}
.gt-rule-actions {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}
.gt-rule-enabled {
  accent-color: var(--gt-accent);
}

/* organize wizard */
.gt-wizard-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 2px;
}
.gt-wizard-check {
  accent-color: var(--gt-accent);
}
.gt-wizard-unmatched {
  color: var(--gt-muted);
  font-size: 11.5px;
  margin-top: 2px;
}

/* duplicates */
.gt-dup-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.gt-dup-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--gt-border-soft);
  background: color-mix(in srgb, var(--gt-bg) 35%, var(--gt-bg-elevated));
}
.gt-dup-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.gt-dup-title {
  font-weight: 620;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gt-dup-meta {
  color: var(--gt-muted);
  font-size: 11px;
}
.gt-dup-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.gt-dup-target {
  padding: 2px 5px;
  border-radius: 5px;
  border: 1px solid var(--gt-border);
  background: var(--gt-bg-elevated);
  color: var(--gt-fg);
  font-size: 11px;
}

/* batch open */
.gt-batch-progress {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 2px;
  padding: 9px 10px;
  border-radius: 8px;
  border: 1px solid var(--gt-border-soft);
  background: color-mix(in srgb, var(--gt-bg) 40%, var(--gt-bg-elevated));
}
.gt-batch-progress-text {
  color: var(--gt-muted);
  font-size: 11px;
}

/* focus mode */
.gt-focus-badge {
  margin-left: 6px;
  color: var(--gt-accent);
  font-size: 10.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gt-focus-active-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 2px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--gt-accent) 35%, transparent);
  background: var(--gt-active);
}
.gt-focus-active-text {
  font-weight: 620;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gt-focus-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.gt-focus-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--gt-border-soft);
  background: color-mix(in srgb, var(--gt-bg) 35%, var(--gt-bg-elevated));
}
.gt-focus-main {
  flex: 1;
  min-width: 0;
}
.gt-focus-name {
  font-weight: 620;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gt-focus-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  flex-wrap: wrap;
  justify-content: flex-end;
}

/* group notes / collection sync / group sort rows inside group cards */
.gt-group-notes,
.gt-collection-sync,
.gt-group-sort {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  padding: 4px 2px 2px;
  color: var(--gt-muted);
  font-size: 11px;
}
.gt-group-notes-icon {
  display: inline-flex;
  color: var(--gt-muted);
}
.gt-group-notes-title,
.gt-collection-sync-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--gt-fg);
  font-weight: 550;
}
.gt-group-notes-none,
.gt-collection-sync-none {
  flex: 1;
  min-width: 0;
  color: var(--gt-muted);
}
.gt-group-notes .gt-btn,
.gt-collection-sync .gt-btn {
  padding: 1px 6px !important;
  font-size: 10.5px !important;
}
.gt-group-sort .gt-select {
  padding: 1px 4px;
  font-size: 10.5px;
  max-width: 110px;
}

/* diagnostics */
.gt-diag-section {
  padding: 9px 10px;
  border-radius: 8px;
  border: 1px solid var(--gt-border-soft);
  background: color-mix(in srgb, var(--gt-bg) 35%, var(--gt-bg-elevated));
}
.gt-diag-summary {
  font-weight: 620;
  font-size: 12px;
  margin-bottom: 4px;
}
.gt-kv {
  display: flex;
  gap: 8px;
  padding: 2px 0;
  font-size: 11.5px;
}
.gt-kv-key {
  flex: 0 0 120px;
  color: var(--gt-muted);
  overflow: hidden;
  text-overflow: ellipsis;
}
.gt-kv-value {
  flex: 1;
  min-width: 0;
  word-break: break-word;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  user-select: text;
}
.gt-diag-log {
  padding: 2px 0;
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  word-break: break-word;
  user-select: text;
}
.gt-diag-log.gt-diag-error {
  color: var(--gt-danger);
}
.gt-diag-extra {
  color: var(--gt-muted);
  font-size: 11px;
}
.gt-diagnostics .gt-details-body,
.gt-recovery .gt-details-body,
.gt-workspaces .gt-details-body,
.gt-reading .gt-details-body,
.gt-rules .gt-details-body,
.gt-wizard .gt-details-body,
.gt-batch .gt-details-body,
.gt-duplicates .gt-details-body,
.gt-focus .gt-details-body {
  gap: 9px;
}
`;
