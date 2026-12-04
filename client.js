window.__ModuleLoader__.load({
  id: '@local/dsh-bots',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef, useSyncExternalStore, useCallback } = React
    const NS = 'dsh-bots'
    // Fallback while the host backend is older; after restart the value comes from bootstrap.
    const PLUGIN_VERSION = '2.9.0'

    const CSS = `

:root{color-scheme:dark;--bg-app:#070a0f;--bg-sunken:#0c111a;--bg-surface:#111927;--bg-raised:#111927;--bg-hover:rgba(255,255,255,.075);--bg-selected:rgba(62,230,176,.12);--border-subtle:rgba(148,163,184,.16);--border-strong:rgba(148,163,184,.28);--border-focus:#3ee6b0;--text:#e8eef8;--text-2:#a9bdd8;--text-3:#8492a8;--accent:#3ee6b0;--accent-strong:#2dd4bf;--on-accent:#04121a;--accent-soft:rgba(62,230,176,.12);--accent-text:#bfffea;--ok:#2dd4bf;--ok-soft:rgba(62,230,176,.12);--ok-text:#bfffea;--warn:#f5c97a;--warn-soft:rgba(245,201,122,.10);--warn-text:#f5c97a;--err:#ff6b6b;--err-soft:rgba(255,107,107,.10);--err-text:#fecaca;--info:#6d8cff;--info-soft:rgba(109,140,255,.10);--info-text:#c7d2fe;--idle:#8492a8;--idle-soft:#1b2438;--idle-text:#a9bdd8;--font-ui:"Inter",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--font-mono:"JetBrains Mono",ui-monospace,monospace;--fs-xs:12px;--fs-sm:13px;--fs-md:14px;--fs-chat:15px;--fs-lg:18px;--fs-xl:22px;--lh-tight:1.3;--lh-body:1.55;--sp-1:4px;--sp-2:8px;--sp-3:12px;--sp-4:16px;--sp-5:24px;--sp-6:32px;--r-sm:6px;--r-md:10px;--r-lg:14px;--r-pill:999px;--shadow-sm:0 1px 2px rgba(0,0,0,.4);--shadow-md:0 8px 24px rgba(0,0,0,.45);--focus-ring:0 0 0 2px #070a0f,0 0 0 4px #3ee6b0;--h-control:36px;--h-row:44px;--h-tab:40px;--h-topbar:48px;--dur-fast:120ms;--dur-base:200ms;--ease:cubic-bezier(.2,.8,.2,1)}
.bots-root{font-family:var(--font-ui)!important;font-size:var(--fs-sm)!important;height:100%;min-height:0}
.bots-header{min-height:var(--h-topbar);padding:6px 16px!important}
.bots-tabs{border-bottom:1px solid var(--border-subtle)!important}
.bots-tab{height:var(--h-tab);font-size:var(--fs-sm)!important}
.bots-sidebar{border-right:1px solid var(--border-subtle)!important}
.bots-card{border-radius:0!important;padding:8px 12px!important;min-height:56px;border-left:3px solid transparent!important;box-shadow:none!important}
.bots-name{font-size:var(--fs-md)!important;font-weight:600!important}.bots-sub{font-size:var(--fs-xs)!important;line-height:1.4!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bots-btn{border-radius:var(--r-sm)!important;height:var(--h-control)!important;font-size:var(--fs-sm)!important;box-shadow:none!important}
.bots-chip{font-size:var(--fs-xs)!important;font-weight:500!important;height:22px;display:inline-flex;align-items:center;gap:4px;border-radius:var(--r-pill)!important;padding:0 8px!important}
.bots-msgtext{font-size:var(--fs-chat)!important;line-height:var(--lh-body)!important}.bots-bubble{border-radius:var(--r-md)!important;box-shadow:none!important;max-width:76ch}
.bots-msgtext code,.bots-mono,.bots-queuebar{font-family:var(--font-mono)!important}.bots-hint{font-size:var(--fs-xs)!important}
.bots-input,.bots-select,.bots-textarea,.bots-search{font-size:var(--fs-sm)!important;border-radius:var(--r-sm)!important}
.bots-input:focus,.bots-select:focus,.bots-textarea:focus,.bots-search:focus{border-color:var(--border-focus)!important;box-shadow:var(--focus-ring)!important;outline:none!important}
.bots-queuebar{border-bottom:1px solid var(--border-subtle)!important}
@media (prefers-reduced-motion:reduce){.bots-root *{animation:none!important;transition:none!important}}
.bots-root{--bots-radius:12px;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#111827);font:13px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;overflow:hidden}
.bots-root *{box-sizing:border-box}
.bots-header{display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:.5px solid var(--dsw-alias-border-l2,#e5e7eb);flex:0 0 auto;background:var(--dsw-alias-bg-layer-1,#fff)}
.bots-title{display:flex;align-items:center;gap:9px;font-weight:650;font-size:15px;white-space:nowrap}
.bots-spacer{flex:1}
.bots-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,#f3f4f6);border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);font-size:11.5px;color:var(--dsw-alias-label-secondary,#4b5563);white-space:nowrap}
.bots-dot{width:7px;height:7px;border-radius:50%;background:#9ca3af;flex:0 0 auto}
.bots-dot.on{background:#10b981}.bots-dot.warn{background:#f59e0b}.bots-dot.err{background:#ef4444}.bots-dot.busy{background:#3b82f6}
.bots-tabs{display:flex;gap:2px;padding:0 10px;border-bottom:.5px solid var(--dsw-alias-border-l2,#e5e7eb);flex:0 0 auto;background:var(--dsw-alias-bg-layer-1,#fff)}
.bots-tab{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#6b7280);font:inherit;font-size:12.5px;padding:9px 12px;border-bottom:2px solid transparent;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.bots-tab:hover{color:var(--dsw-alias-label-primary,#111827)}
.bots-tab.active{color:var(--dsw-alias-label-primary,#111827);border-bottom-color:var(--dsw-alias-state-business-primary,#3b82f6);font-weight:600}
.bots-body{flex:1;min-height:0;display:flex;overflow:hidden}
.bots-col{display:flex;flex-direction:column;min-width:0;min-height:0;flex:1}
.bots-sidebar{width:310px;min-width:260px;max-width:38%;border-right:.5px solid var(--dsw-alias-border-l2,#e5e7eb);display:flex;flex-direction:column;min-height:0}
.bots-list{overflow:auto;padding:8px;display:flex;flex-direction:column;gap:6px;min-height:0;flex:1}
.bots-sidebar-footer{margin-top:auto;min-height:var(--bots-composer-h,108px);padding:14px 16px;border-top:1px solid var(--b-line2);display:flex;flex-direction:column;justify-content:center;align-items:center;gap:2px;text-align:center;font-family:var(--font-ui);line-height:1.5;color:var(--b-text-3);background:rgba(9,13,20,.86);backdrop-filter:blur(18px)}
.bots-sidebar-version{font-size:var(--fs-xs,12px);font-weight:500;letter-spacing:.01em;color:var(--b-text-2)}
.bots-sidebar-footer a{font-size:11px;font-weight:400;color:var(--b-text-3);text-decoration:none;width:fit-content;transition:color .16s ease}
.bots-sidebar-footer a:hover{color:var(--b-accent);text-decoration:underline}
.bots-listhead{display:flex;align-items:center;gap:8px;padding:10px 10px 6px;flex:0 0 auto}
.bots-search{flex:1;min-width:0;border:.5px solid var(--dsw-alias-border-l3,#d1d5db);background:var(--dsw-alias-bg-layer-2,#f9fafb);border-radius:8px;padding:6px 9px;font:inherit;font-size:12px;color:inherit;outline:none}
.bots-search:focus{border-color:var(--dsw-alias-state-business-primary,#3b82f6)}
.bots-btn{appearance:none;font:inherit;font-size:12px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l3,#d1d5db);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#111827);padding:6px 10px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.bots-btn:hover{background:var(--dsw-alias-interactive-bg-hover,#f3f4f6)}
.bots-btn:disabled{opacity:.45;cursor:default}
.bots-btn.primary{background:var(--dsw-alias-state-business-primary,#2563eb);border-color:transparent;color:#fff}
.bots-btn.primary:hover{filter:brightness(1.06);background:var(--dsw-alias-state-business-primary,#2563eb)}
.bots-btn.danger{color:#dc2626;border-color:#fecaca;background:#fff}
.bots-btn.danger:hover{background:#fef2f2}
.bots-btn.ghost{border-color:transparent;background:transparent}
.bots-btn.sm{padding:4px 8px;font-size:11.5px}
.bots-card{display:flex;gap:9px;align-items:flex-start;padding:9px 10px;border-radius:10px;border:.5px solid transparent;cursor:pointer;background:var(--dsw-alias-bg-layer-1,#fff)}
.bots-card:hover{background:var(--dsw-alias-interactive-bg-hover,#f3f4f6)}
.bots-card.active{background:var(--dsw-alias-bg-module-platform,#eff6ff);border-color:var(--dsw-alias-state-business-primary,#93c5fd)}
.bots-avatar{width:34px;height:34px;border-radius:10px;flex:0 0 auto;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:12px;overflow:hidden;user-select:none}
.bots-avatar img{width:100%;height:100%;object-fit:cover}
.bots-avatar.lg{width:44px;height:44px;border-radius:12px;font-size:15px}
.bots-card-main{flex:1;min-width:0}
.bots-card-top{display:flex;align-items:center;gap:6px}
.bots-name{font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bots-sub{color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bots-chip{display:inline-flex;align-items:center;gap:4px;border-radius:999px;padding:2px 7px;font-size:10.5px;border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);color:var(--dsw-alias-label-secondary,#4b5563);background:var(--dsw-alias-bg-layer-2,#f9fafb);white-space:nowrap}
.bots-chip.ok{color:#047857;border-color:#a7f3d0;background:#ecfdf5}
.bots-chip.busy{color:#1d4ed8;border-color:#bfdbfe;background:#eff6ff}
.bots-chip.warn{color:#b45309;border-color:#fde68a;background:#fffbeb}
.bots-chip.err{color:#b91c1c;border-color:#fecaca;background:#fef2f2}
.bots-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:var(--dsw-alias-label-tertiary,#6b7280);padding:32px;text-align:center}
.bots-empty h3{margin:0;color:var(--dsw-alias-label-primary,#111827);font-size:15px}
.bots-empty p{margin:0;max-width:420px;font-size:12.5px}
.bots-detail{display:flex;flex-direction:column;min-width:0;min-height:0;flex:1}
.bots-detailhead{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:.5px solid var(--dsw-alias-border-l2,#e5e7eb);flex:0 0 auto;min-height:56px}
.bots-detailtitle{display:flex;flex-direction:column;min-width:0}
.bots-detailtitle .bots-name{font-size:14px}
.bots-actions{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.bots-subtabs{display:flex;gap:2px;padding:0 12px;border-bottom:.5px solid var(--dsw-alias-border-l2,#e5e7eb);flex:0 0 auto}
.bots-subtab{border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#6b7280);font:inherit;font-size:12px;padding:7px 10px;border-bottom:2px solid transparent;cursor:pointer}
.bots-subtab.active{color:var(--dsw-alias-label-primary,#111827);border-bottom-color:var(--dsw-alias-state-business-primary,#3b82f6);font-weight:600}
.bots-chat{display:flex;flex-direction:column;min-height:0;flex:1;background:var(--dsw-alias-bg-layer-2,#f9fafb)}
.bots-messages{flex:1;min-height:0;overflow:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.bots-msg{display:flex;gap:8px;align-items:flex-start;max-width:min(780px,92%)}
.bots-msg.me{align-self:flex-end;flex-direction:row-reverse}
.bots-msg.typing{opacity:.85}
.bots-bubble{background:var(--dsw-alias-bg-layer-1,#fff);border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:4px 12px 12px 12px;padding:7px 10px;min-width:0;box-shadow:0 1px 1px rgba(0,0,0,.03)}
.bots-msg.me .bots-bubble{background:var(--dsw-alias-bg-module-platform,#e0efff);border-color:#bfdbfe;border-radius:12px 4px 12px 12px}
.bots-msg.system .bots-bubble{background:#fffbeb;border-color:#fde68a;color:#92400e;font-size:12px}
.bots-msgauthor{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280);margin-bottom:2px}
.bots-msgauthor b{color:var(--dsw-alias-label-primary,#111827);font-weight:600}
.bots-msgtext{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12.8px}
.bots-msgtext code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;background:var(--dsw-alias-bg-layer-2,#f3f4f6);border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:4px;padding:0 3px}
.bots-msgtext strong{font-weight:650}
.bots-reply{border-left:2px solid #93c5fd;background:rgba(59,130,246,.07);border-radius:5px;padding:4px 7px;margin-bottom:5px;font-size:11.5px;color:var(--dsw-alias-label-secondary,#4b5563)}
.bots-attach img{display:block;max-width:min(420px,100%);max-height:260px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);margin-top:6px;cursor:zoom-in}
.bots-composer{border-top:.5px solid var(--dsw-alias-border-l2,#e5e7eb);padding:9px 12px;background:var(--dsw-alias-bg-layer-1,#fff);flex:0 0 auto}
.bots-mentions{display:flex;gap:5px;flex-wrap:wrap;margin-bottom:6px}
.bots-mention{appearance:none;border:.5px solid var(--dsw-alias-border-l3,#d1d5db);background:var(--dsw-alias-bg-layer-2,#f9fafb);color:var(--dsw-alias-label-secondary,#4b5563);border-radius:999px;padding:2px 8px;font:inherit;font-size:11px;cursor:pointer}
.bots-mention:hover{background:var(--dsw-alias-interactive-bg-hover,#f3f4f6);color:var(--dsw-alias-label-primary,#111827)}
.bots-mention-menu{display:flex;gap:4px;flex-wrap:wrap;padding:6px 0 4px}
.bots-stopmini{appearance:none;border:0;background:#fee2e2;color:#b91c1c;border-radius:999px;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;margin-left:3px;vertical-align:middle}
.bots-stopmini:hover{background:#fecaca}
.bots-member{display:inline-flex;align-items:center;gap:2px;white-space:nowrap}
.bots-inputrow{display:flex;gap:6px;align-items:flex-end;min-height:38px}
.bots-textarea{flex:1;min-height:38px;max-height:140px;resize:none;border:.5px solid var(--dsw-alias-border-l3,#d1d5db);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;font:inherit;font-size:13px;padding:9px 11px;outline:none}
.bots-textarea:focus{border-color:var(--dsw-alias-state-business-primary,#3b82f6)}
.bots-typing{color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11.5px;padding:2px 4px 5px;min-height:18px}
.bots-scroll{overflow:auto;min-height:0;flex:1;padding:16px}
.bots-form{display:flex;flex-direction:column;gap:12px;max-width:820px}
.bots-field{display:flex;flex-direction:column;gap:5px}
.bots-label{font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-secondary,#4b5563)}
.bots-hint{font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280)}
.bots-input,.bots-select{width:100%;border:.5px solid var(--dsw-alias-border-l3,#d1d5db);border-radius:8px;background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;font:inherit;font-size:12.5px;padding:7px 9px;outline:none}
.bots-input:focus,.bots-select:focus{border-color:var(--dsw-alias-state-business-primary,#3b82f6)}
.bots-textarea.lg{min-height:150px}
.bots-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.bots-grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.bots-checks{display:flex;flex-wrap:wrap;gap:6px}
.bots-check{display:inline-flex;align-items:center;gap:5px;border:.5px solid var(--dsw-alias-border-l3,#d1d5db);border-radius:999px;padding:4px 8px;font-size:11.5px;cursor:pointer;user-select:none}
.bots-check input{accent-color:var(--dsw-alias-state-business-primary,#2563eb)}
.bots-switch{display:inline-flex;align-items:center;gap:7px;cursor:pointer;user-select:none;font-size:12.5px}
.bots-switch input{accent-color:var(--dsw-alias-state-business-primary,#2563eb);width:15px;height:15px}
.bots-count{font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280)}
.bots-lock{display:flex;align-items:center;gap:10px;padding:10px 14px;border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff);margin-bottom:12px;flex-wrap:wrap}
.bots-lock strong{font-size:12.5px}
.bots-queue{display:flex;gap:6px;flex-wrap:wrap}
.bots-screen{position:relative;border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:12px;overflow:hidden;background:#111;min-height:240px;display:flex;align-items:center;justify-content:center;outline:none}
.bots-screen.controlling{cursor:crosshair;outline:2px solid var(--dsw-alias-state-business-primary,#3b82f6);outline-offset:2px}
.bots-screen img{display:block;width:min(100%, calc((100vh - 300px) * 16 / 9));height:auto;max-height:calc(100vh - 300px);object-fit:contain;user-select:none}
.bots-screen .bots-overlay{position:absolute;width:18px;height:18px;border:2px solid #ef4444;border-radius:50%;transform:translate(-50%,-50%);box-shadow:0 0 0 4px rgba(239,68,68,.25);pointer-events:none}
.bots-screen .bots-screenbadge{position:absolute;left:10px;top:10px;background:rgba(17,24,39,.72);color:#fff;border-radius:7px;padding:3px 8px;font-size:11px}
.bots-cardbox{border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff);padding:12px}
.bots-cardbox h4{margin:0 0 8px;font-size:12.5px}
.bots-auditlist{display:flex;flex-direction:column;gap:6px}
.bots-auditrow{display:flex;gap:8px;align-items:flex-start;padding:7px 9px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#fff);font-size:11.5px}
.bots-auditrow .grow{flex:1;min-width:0}
.bots-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.8px;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary,#4b5563)}
.bots-tag{display:inline-block;border-radius:5px;padding:1px 5px;font-size:10px;background:var(--dsw-alias-bg-layer-2,#f3f4f6);color:var(--dsw-alias-label-secondary,#4b5563);border:.5px solid var(--dsw-alias-border-l2,#e5e7eb)}
.bots-modal-wrap{position:fixed;inset:0;z-index:90;background:rgba(17,24,39,.38);display:flex;align-items:center;justify-content:center;padding:24px}
.bots-modal{width:min(760px,100%);max-height:88vh;overflow:auto;border-radius:14px;background:var(--dsw-alias-bg-layer-1,#fff);border:.5px solid var(--dsw-alias-border-l2,#e5e7eb);box-shadow:0 18px 60px rgba(0,0,0,.22);padding:16px}
.bots-modal.wide{width:min(1060px,100%)}
.bots-modalhead{display:flex;align-items:center;gap:10px;margin-bottom:12px}
.bots-modalhead h3{margin:0;font-size:15px;flex:1}
.bots-x{border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:18px;cursor:pointer;line-height:1;padding:4px 7px;border-radius:6px}
.bots-x:hover{background:var(--dsw-alias-interactive-bg-hover,#f3f4f6)}
.bots-toast{position:absolute;right:18px;bottom:18px;z-index:80;max-width:420px;border-radius:10px;padding:9px 12px;background:#111827;color:#fff;font-size:12px;box-shadow:0 8px 30px rgba(0,0,0,.22);display:flex;gap:8px;align-items:center}
.bots-toast.warn{background:#92400e}.bots-toast.err{background:#991b1b}
.bots-errorbox{border:.5px solid #fecaca;background:#fef2f2;color:#991b1b;border-radius:10px;padding:10px 12px;font-size:12px;margin:12px 16px}
.bots-killbar{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:8px;background:#fef2f2;border:.5px solid #fecaca;color:#991b1b;font-size:11.5px}
.bots-killbar strong{font-weight:650}
.bots-scroll::-webkit-scrollbar,.bots-messages::-webkit-scrollbar,.bots-list::-webkit-scrollbar{width:8px;height:8px}
.bots-scroll::-webkit-scrollbar-thumb,.bots-messages::-webkit-scrollbar-thumb,.bots-list::-webkit-scrollbar-thumb{background:var(--dsw-alias-scrollbar-bg-l2,#d1d5db);border-radius:8px}
@media(max-width:900px){.bots-sidebar{width:280px;min-width:230px}.bots-grid2{grid-template-columns:1fr}}

/* ===== Grok-like dark studio ===== */
.bots-root{height:100vh;max-height:100vh;min-height:0;--b-bg:#070a0f;--b-panel:#0c111a;--b-panel2:#111927;--b-line:rgba(148,163,184,.16);--b-line2:rgba(148,163,184,.09);--b-text:#e8eef8;--b-muted:#8492a8;--b-accent:#3ee6b0;--b-accent2:#6d8cff;--b-danger:#ff6b6b;background:radial-gradient(900px 520px at 88% -12%,rgba(62,230,176,.10),transparent 62%),radial-gradient(760px 440px at -10% 0%,rgba(109,140,255,.13),transparent 62%),var(--b-bg);color:var(--b-text);font:13px/1.5 "Inter",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
.bots-root *{border-color:var(--b-line2)}
.bots-root ::selection{background:rgba(62,230,176,.28);color:#fff}
.bots-root ::-webkit-scrollbar{width:9px;height:9px}
.bots-root ::-webkit-scrollbar-thumb{background:rgba(148,163,184,.22);border-radius:9px;border:2px solid transparent;background-clip:content-box}
.bots-root ::-webkit-scrollbar-thumb:hover{background:rgba(148,163,184,.38);background-clip:content-box}
.bots-header{background:rgba(7,10,15,.72);backdrop-filter:blur(18px);border-bottom:1px solid var(--b-line2);padding:12px 18px}
.bots-title{font-size:16px;letter-spacing:.2px;color:#f4f8ff}
.bots-title svg{color:var(--b-accent);filter:drop-shadow(0 0 10px rgba(62,230,176,.45))}
.bots-pill{background:rgba(255,255,255,.035);border:1px solid var(--b-line2);color:var(--b-muted);font-weight:500}
.bots-pill .bots-dot.on{box-shadow:0 0 10px rgba(62,230,176,.8)}
.bots-tabs{gap:4px;padding:7px 14px;background:rgba(7,10,15,.55);border-bottom:1px solid var(--b-line2)}
.bots-tab{border-radius:10px;padding:7px 13px;color:var(--b-muted);border-bottom:0;transition:background .18s,color .18s}
.bots-tab:hover{color:var(--b-text);background:rgba(255,255,255,.04)}
.bots-tab.active{color:var(--b-accent);background:linear-gradient(135deg,rgba(62,230,176,.14),rgba(109,140,255,.10));box-shadow:inset 0 0 0 1px rgba(62,230,176,.22);font-weight:600}
.bots-body{background:transparent}
.bots-sidebar{background:rgba(255,255,255,.018);border-right:1px solid var(--b-line2);width:320px}
.bots-listhead{padding:14px 12px 8px}
.bots-search,.bots-input,.bots-select,.bots-textarea{background:rgba(255,255,255,.035);border:1px solid var(--b-line);color:var(--b-text)}
.bots-search::placeholder,.bots-input::placeholder,.bots-textarea::placeholder{color:#5f6b7d}
.bots-search:focus,.bots-input:focus,.bots-select:focus,.bots-textarea:focus{border-color:rgba(62,230,176,.55);box-shadow:0 0 0 3px rgba(62,230,176,.10)}
.bots-select option{background:#0d131e;color:var(--b-text)}
.bots-btn{background:rgba(255,255,255,.035);border:1px solid var(--b-line);color:var(--b-text);transition:background .18s,border-color .18s,transform .12s}
.bots-btn:hover{background:rgba(255,255,255,.075);border-color:rgba(62,230,176,.32)}
.bots-btn:active{transform:translateY(1px)}
.bots-btn.primary{background:linear-gradient(135deg,#2dd4bf,#4f7cff);border-color:transparent;color:#04121a;font-weight:700;box-shadow:0 8px 22px rgba(45,212,191,.16)}
.bots-btn.primary:hover{filter:brightness(1.08);background:linear-gradient(135deg,#2dd4bf,#4f7cff)}
.bots-btn.danger{background:rgba(255,107,107,.07);border-color:rgba(255,107,107,.26);color:#ff9a9a}
.bots-btn.danger:hover{background:rgba(255,107,107,.14)}
.bots-card{border:1px solid transparent;border-radius:14px;padding:10px;background:rgba(255,255,255,.022);transition:background .18s,border-color .18s,transform .18s}
.bots-card:hover{background:rgba(255,255,255,.05);border-color:var(--b-line);transform:translateY(-1px)}
.bots-card.active{background:linear-gradient(135deg,rgba(62,230,176,.11),rgba(109,140,255,.10));border-color:rgba(62,230,176,.30);box-shadow:0 12px 30px rgba(0,0,0,.18)}
.bots-card.active .bots-avatar{box-shadow:0 0 0 2px rgba(62,230,176,.5),0 0 26px rgba(62,230,176,.22)}
.bots-avatar{border-radius:12px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.16),0 8px 18px rgba(0,0,0,.28);font-weight:800;letter-spacing:.2px}
.bots-name{color:var(--b-text);letter-spacing:.1px}
.bots-sub{color:var(--b-muted)}
.bots-hint{color:#718096}
.bots-chip{background:rgba(255,255,255,.04);border:1px solid var(--b-line2);color:var(--b-muted)}
.bots-chip.ok{background:rgba(62,230,176,.10);border-color:rgba(62,230,176,.24);color:#8cf5d2}
.bots-chip.busy{background:rgba(109,140,255,.12);border-color:rgba(109,140,255,.28);color:#b9c8ff}
.bots-chip.warn{background:rgba(245,158,11,.10);border-color:rgba(245,158,11,.26);color:#ffd28a}
.bots-chip.err{background:rgba(255,107,107,.10);border-color:rgba(255,107,107,.26);color:#ffb1b1}
.bots-detail{background:linear-gradient(180deg,rgba(255,255,255,.016),transparent 28%)}
.bots-detailhead{background:rgba(12,17,26,.72);border-bottom:1px solid var(--b-line2);padding:12px 16px;min-height:64px;flex-wrap:nowrap}
.bots-detailhead .bots-actions{flex-wrap:nowrap;flex-shrink:0}
.bots-detailhead .bots-btn.sm{padding:4px 8px;font-size:11px}
.bots-subtabs{background:rgba(7,10,15,.35);border-bottom:1px solid var(--b-line2);padding:0 14px}
.bots-subtab{color:var(--b-muted);border-bottom:2px solid transparent;padding:9px 11px}
.bots-subtab.active{color:var(--b-accent);border-bottom-color:var(--b-accent);font-weight:600}
.bots-chat{background-color:#080c12;background-image:radial-gradient(rgba(148,163,184,.075) 1px,transparent 1px);background-size:22px 22px}
.bots-messages{padding:18px 20px;gap:12px}
.bots-msg{max-width:min(760px,90%)}
.bots-bubble{background:linear-gradient(180deg,#131b27,#101722);border:1px solid var(--b-line);border-radius:4px 16px 16px 16px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:9px 12px;color:#dfe7f2}
.bots-msg.me .bots-bubble{background:linear-gradient(135deg,#1e4ed8,#0a8fcf);border:0;border-radius:12px;color:#fff;box-shadow:none;padding:7px 10px}
.bots-msg.system .bots-bubble{background:rgba(245,158,11,.08);border-color:rgba(245,158,11,.24);color:#f4ce8f}
.bots-msgauthor{color:#8492a8}
.bots-msgauthor b{color:#dce6f4}
.bots-msg.me .bots-msgauthor b{color:#fff}
.bots-msgtext{font-size:13.2px;line-height:1.55}
.bots-msgtext code{background:rgba(255,255,255,.075);border:1px solid rgba(148,163,184,.18);color:#a7f3d0;border-radius:5px;padding:1px 5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
.bots-msgtext pre{background:#0a1019;border:1px solid rgba(148,163,184,.18);border-radius:10px;padding:10px 12px;overflow:visible;white-space:pre-wrap;overflow-wrap:anywhere;margin:7px 0;color:#dbe7f5}
.bots-msgtext pre code{background:transparent;border:0;padding:0;color:inherit;font-size:12px}
.bots-msgtext a{color:#7dd3fc;text-decoration:underline;text-underline-offset:2px}
.bots-reply{background:rgba(255,255,255,.045);border-left:2px solid var(--b-accent);color:var(--b-muted)}
.bots-composer{background:rgba(9,13,20,.86);backdrop-filter:blur(18px);border-top:1px solid var(--b-line2);padding:10px 14px}
.bots-mention{background:rgba(255,255,255,.035);border:1px solid var(--b-line);color:#9fb0c9}
.bots-mention:hover{background:rgba(62,230,176,.10);border-color:rgba(62,230,176,.35);color:#c9ffef}
.bots-mention-pop{position:absolute;left:12px;bottom:calc(100% + 8px);z-index:96;width:min(430px,calc(100% - 24px));background:linear-gradient(180deg,#111a28,#0b111a);border:1px solid var(--b-line);border-radius:14px;padding:8px;box-shadow:0 24px 70px rgba(0,0,0,.6)}
.bots-mention-pophead{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 7px 8px;border-bottom:1px solid var(--b-line2);margin-bottom:4px;color:#dbe7f5;font-size:12px;font-weight:600}
.bots-mention-pophead span:last-child{font-weight:400;font-size:9.5px;color:#6f8097;letter-spacing:.02em}
.bots-mention-list{display:flex;flex-direction:column;gap:2px;max-height:280px;overflow:auto}
.bots-mention-item{appearance:none;border:0;background:transparent;color:#dbe7f5;border-radius:9px;display:flex;align-items:center;gap:9px;padding:7px 8px;text-align:left;cursor:pointer;font:inherit;width:100%}
.bots-mention-item:hover,.bots-mention-item.active{background:linear-gradient(90deg,rgba(62,230,176,.13),rgba(109,140,255,.08));box-shadow:inset 0 0 0 1px rgba(62,230,176,.18)}
.bots-mention-main{display:flex;flex-direction:column;min-width:0;flex:1;gap:1px}
.bots-mention-main b{font-size:12.5px;color:#e8f2ff}
.bots-mention-main small{font-size:10.5px;color:#7f8fa6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bots-permmenu{position:absolute;left:12px;bottom:calc(100% + 8px);z-index:97;width:min(390px,calc(100% - 24px));background:linear-gradient(180deg,#111a28,#0b111a);border:1px solid var(--b-line);border-radius:15px;padding:12px;box-shadow:0 28px 80px rgba(0,0,0,.6);color:var(--b-text)}
.bots-permoption{appearance:none;width:100%;display:flex;align-items:center;gap:9px;border:1px solid transparent;background:rgba(255,255,255,.025);color:#dbe7f5;border-radius:10px;padding:8px;margin-top:6px;text-align:left;font:inherit;cursor:pointer}
.bots-permoption:hover{background:rgba(255,255,255,.05);border-color:var(--b-line)}
.bots-permoption.active{background:linear-gradient(90deg,rgba(62,230,176,.12),rgba(109,140,255,.08));border-color:rgba(62,230,176,.3)}
.bots-permoption>svg:first-child{color:#8fe9d2;flex:0 0 auto}
.bots-permoption span{display:flex;flex-direction:column;gap:1px;flex:1;min-width:0}
.bots-permoption b{font-size:12px}.bots-permoption small{font-size:10.5px;color:#7f8fa6}
.bots-permoption>svg:last-child{color:#3ee6b0;flex:0 0 auto}
.bots-permpass{margin-top:10px;padding-top:10px;border-top:1px solid var(--b-line2);display:flex;flex-direction:column;gap:6px}
.bots-plusbackdrop{position:fixed;inset:0;z-index:90;background:rgba(0,0,0,.18)}
.bots-plusmenu{position:absolute;left:12px;bottom:calc(100% + 8px);z-index:91;width:min(380px,calc(100% - 24px));background:linear-gradient(180deg,#111a28,#0b111a);border:1px solid var(--b-line);border-radius:15px;padding:12px;box-shadow:0 28px 80px rgba(0,0,0,.6);color:var(--b-text)}
.bots-plusmenuhead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding-bottom:9px;border-bottom:1px solid var(--b-line2);margin-bottom:5px}
.bots-plusmenuhead b{font-size:13px}
.bots-plusmenusec{margin-top:11px}
.bots-seg{display:flex;gap:3px;background:rgba(255,255,255,.035);border:1px solid var(--b-line2);border-radius:9px;padding:3px}
.bots-segbtn{flex:1;appearance:none;border:0;background:transparent;color:#8fa0b7;border-radius:7px;padding:6px 8px;font:inherit;font-size:11.5px;cursor:pointer}
.bots-segbtn.active{background:rgba(62,230,176,.14);color:#b9ffe6;box-shadow:inset 0 0 0 1px rgba(62,230,176,.25)}
.bots-pluscheck{display:flex;align-items:flex-start;gap:8px;padding:6px 0;color:#d2deee;font-size:12.5px;cursor:pointer}
.bots-pluscheck input{margin-top:2px;accent-color:#2dd4bf}
.bots-pluscheck small{display:block;color:#7f8fa6;font-size:11px;margin-top:1px}
.bots-pluswarn{margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(245,158,11,.10);border:1px solid rgba(245,158,11,.25);color:#ffd28a;font-size:11px}
.bots-plusconfig{width:100%;appearance:none;border:1px solid var(--b-line);background:rgba(255,255,255,.035);color:#b9c8dc;border-radius:9px;padding:7px;font:inherit;font-size:11.5px;cursor:pointer;margin-top:11px}
.bots-plusconfig:hover{border-color:rgba(62,230,176,.35);color:#e7fff8}
.bots-msgfoot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:5px;min-height:20px}
.bots-msgactions{display:flex;align-items:center;gap:4px;opacity:0;pointer-events:none;transition:opacity .15s;flex-wrap:wrap}
.bots-msg:hover .bots-msgactions,.bots-msg:focus-within .bots-msgactions{opacity:1;pointer-events:auto}
@media (hover:none){.bots-msgactions{opacity:1;pointer-events:auto}}
.bots-msgaction{appearance:none;border:1px solid rgba(148,163,184,.16);background:rgba(255,255,255,.045);color:#a9bdd8;height:24px;width:24px;min-width:24px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;font:inherit}
.bots-msgaction:hover{background:rgba(62,230,176,.12);border-color:rgba(62,230,176,.32);color:#d9fff4}
.bots-msgaction:disabled{opacity:.4;cursor:default}
.bots-msg.me .bots-msgaction{color:#eff7ff;background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.22)}
.bots-msg.me .bots-msgaction:hover{background:rgba(255,255,255,.25);color:#fff}
.bots-msg.system .bots-msgaction{color:#ffd28a;border-color:rgba(245,158,11,.25);background:rgba(245,158,11,.08)}
.bots-tracebtn{appearance:none;border:1px solid rgba(148,163,184,.16);background:rgba(255,255,255,.045);color:#a9bdd8;border-radius:6px;width:24px;height:24px;padding:0;font:inherit;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.bots-tracebtn:hover{color:#bfffea;border-color:rgba(62,230,176,.3);background:rgba(62,230,176,.07)}
.bots-tracechev{font-size:13px;line-height:1;color:#5f6b7d}
.bots-msg.me .bots-tracebtn{display:none}
.bots-msg.me .bots-msgfoot{min-height:24px;margin-top:2px;gap:4px}
.bots-msg.me .bots-msgactions{display:flex;visibility:hidden;opacity:0;pointer-events:none}
.bots-msg.me:hover .bots-msgactions,.bots-msg.me:focus-within .bots-msgactions{visibility:visible;opacity:1;pointer-events:auto}
.bots-usertime{color:rgba(255,255,255,.72);font-size:10px;line-height:1;margin-left:auto;white-space:nowrap}
.bots-msgtime{display:inline-flex;align-items:center;gap:4px;margin-left:auto;padding:2px 7px;border-radius:999px;background:rgba(62,230,176,.06);border:1px solid rgba(62,230,176,.14);color:#9fe6d1;font-size:10.5px;font-weight:600;white-space:nowrap}
.bots-interbotmsg{width:100%;max-width:min(760px,92%);margin:3px auto;background:rgba(109,140,255,.07);border:1px solid rgba(109,140,255,.2);border-radius:11px;padding:8px 11px;cursor:pointer;transition:background .15s,border-color .15s}
.bots-interbotmsg:hover,.bots-interbotmsg:focus-visible{background:rgba(109,140,255,.13);border-color:rgba(109,140,255,.4);outline:none}
.bots-interbothead{display:flex;align-items:center;gap:5px;font-size:11px;color:#b8c6dc;flex-wrap:wrap}
.bots-interbothead svg{color:#9db1ff;flex:0 0 auto}.bots-interbothead b{color:#e2ebf9;font-weight:600}
.bots-interbotarrow{color:#7f8fa6}.bots-interbothead .bots-hint{margin-left:auto;font-size:9.5px}
.bots-interbotbadge{font-size:9px;text-transform:uppercase;letter-spacing:.04em;padding:1px 5px;border-radius:999px;border:1px solid rgba(148,163,184,.25);color:#9fb0c9;background:rgba(255,255,255,.04)}
.bots-interbotcount{font-size:9px;color:#8fa0b7;padding:0 3px}
.bots-interbotbadge.active{color:#9fe6d1;border-color:rgba(62,230,176,.3);background:rgba(62,230,176,.09)}
.bots-interbotbadge.done{color:#a7f3d0;border-color:rgba(62,230,176,.22);background:rgba(62,230,176,.06)}
.bots-interbottext{font-size:11.5px;color:#aebed6;margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bots-interbotactivity{font-size:10.5px;color:#8fe9d2;margin-top:3px}
.bots-chatmodal{position:absolute;inset:0;z-index:24;display:flex;align-items:center;justify-content:center;padding:18px}
.bots-chatmodalbackdrop{position:absolute;inset:0;background:rgba(4,8,14,.72);backdrop-filter:blur(3px)}
.bots-chatmodalpanel{position:relative;width:min(760px,calc(100% - 24px));max-height:78%;overflow:auto;background:linear-gradient(180deg,#111a28,#0b111a);border:1px solid var(--b-line);border-radius:14px;box-shadow:0 24px 70px rgba(0,0,0,.6);padding:13px}
.bots-chatmodalhead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:9px;color:#e6eef9;font-size:13px}
.bots-interbotthread{display:flex;flex-direction:column;gap:9px;max-height:62vh;overflow:auto;padding:2px}
.bots-interbotitem{background:rgba(255,255,255,.035);border:1px solid var(--b-line2);border-radius:10px;padding:9px 11px}
.bots-interbotitem.reply{background:rgba(62,230,176,.05);border-color:rgba(62,230,176,.16)}
.bots-interbotitemhead{font-size:10.5px;color:#8fa0b7;margin-bottom:4px}.bots-interbotitemhead b{color:#dbe7f5}.bots-interbotitemhead .bots-hint{font-size:10px}
.bots-interbotitembody{font-size:12.5px;color:#d7e2f1}.bots-interbotitembody .bots-msgtext{font-size:12.5px}
.bots-msg.approval{max-width:min(920px,96%)}
.bots-approvalmsg{background:linear-gradient(135deg,rgba(245,158,11,.09),rgba(255,255,255,.02));border:1px solid rgba(245,158,11,.3);border-radius:13px;padding:10px 12px;color:#f3d8a2;box-shadow:0 10px 30px rgba(0,0,0,.15)}
.bots-approvalhead{display:flex;align-items:center;gap:7px;font-size:11.5px;color:#f5c97a;margin-bottom:6px}
.bots-approvalhead .bots-hint{margin-left:auto;font-size:10px;color:#a58d68}
.bots-approvaldot{width:7px;height:7px;border-radius:50%;background:#f59e0b;box-shadow:0 0 10px rgba(245,158,11,.7)}
.bots-approvalbody{font-size:12.5px;color:#e9d7b4;line-height:1.5}
.bots-approvalbody code{background:rgba(0,0,0,.25);border:1px solid rgba(245,158,11,.2);border-radius:4px;color:#ffe3a9;padding:1px 5px}
.bots-approvalargs{background:rgba(0,0,0,.22);border:1px solid rgba(245,158,11,.16);border-radius:8px;padding:8px 10px;margin:7px 0;color:#d8c39f;font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:none;overflow:visible}
.bots-approvalactions{display:flex;gap:6px;justify-content:flex-end;margin-top:7px}
.bots-contextrow{display:flex;align-items:center;margin-top:3px}
.bots-context{display:inline-flex;align-items:center;gap:5px;color:#6f8097;font-size:10.5px;letter-spacing:.02em;white-space:nowrap}
.bots-contextbar{width:44px;height:3px;border-radius:3px;background:rgba(255,255,255,.09);overflow:hidden;display:inline-block}
.bots-contextbar i{display:block;height:100%;background:linear-gradient(90deg,#2dd4bf,#6d8cff);border-radius:3px;transition:width .3s}
.bots-context.warn{color:#d8b26a}.bots-context.warn .bots-contextbar i{background:#f59e0b}
.bots-context.danger{color:#ff9a9a}.bots-context.danger .bots-contextbar i{background:#ef4444}
.bots-modal.wide{max-width:980px;width:min(980px,calc(100vw - 28px))}
.bots-tracemeta{color:#dbe7f5;font-size:12.5px;margin-bottom:10px}
.bots-tracemetrics{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:14px}
.bots-tracemetric{background:rgba(255,255,255,.025);border:1px solid var(--b-line2);border-radius:9px;padding:8px 9px;display:flex;flex-direction:column;gap:2px}
.bots-tracemetric b{font-size:14px;color:#edf5ff;font-weight:650}
.bots-tracetimeline{display:flex;flex-direction:column;gap:7px;max-height:52vh;overflow:auto;padding:3px 0 8px}
.bots-tracestep{display:flex;flex-direction:column;gap:3px;padding:5px 0;border-bottom:1px solid rgba(148,163,184,.06)}
.bots-tracelabel{display:flex;align-items:center;gap:7px;font-size:11.5px;color:#c4d3e6;min-width:0}
.bots-traceicon{width:20px;height:20px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;background:rgba(109,140,255,.12);color:#a7b7ff}
.bots-traceicon.tool{background:rgba(62,230,176,.10);color:#8bf3d5}
.bots-traceicon.error{background:rgba(255,107,107,.12);color:#ff9a9a}
.bots-tracetext{flex:1;min-width:0;display:flex;align-items:baseline;gap:8px;overflow:hidden}
.bots-tracetext b{white-space:nowrap;font-weight:600;color:#dbe7f5}
.bots-tracetext small{color:#74849a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:10.5px}
.bots-tracetrack{position:relative;height:16px;margin-left:27px;background:rgba(255,255,255,.025);border-radius:4px;overflow:hidden}
.bots-tracebar{position:absolute;top:4px;height:8px;border-radius:4px;background:linear-gradient(90deg,#6d8cff,#9db1ff)}
.bots-tracebar.tool{background:linear-gradient(90deg,#2dd4bf,#3ee6b0)}
.bots-tracebar.error{background:linear-gradient(90deg,#ef4444,#ff8b8b)}
.bots-slow{position:absolute;right:5px;top:3px;font-size:9px;color:#f5b95e;background:rgba(245,158,11,.13);border:1px solid rgba(245,158,11,.25);border-radius:4px;padding:0 4px;line-height:12px;z-index:2}
.bots-tracelegend{display:flex;gap:14px;align-items:center;color:#718096;font-size:10.5px;border-top:1px solid var(--b-line2);padding-top:9px;margin-top:4px}
.bots-tracelegend i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;vertical-align:middle;background:#6d8cff}
.bots-tracelegend i.tool{background:#2dd4bf}.bots-tracelegend i.error{background:#ef4444}
.bots-modal{background:linear-gradient(180deg,#101725,#0b1018);border:1px solid var(--b-line);box-shadow:0 30px 90px rgba(0,0,0,.55)}
.bots-runtime{padding:16px}
.bots-runtimegrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.bots-runtimeevents{grid-column:1/-1;max-height:300px;overflow:auto}
.bots-runtimeprojects{grid-column:1/-1}
.bots-projectgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:8px}
.bots-project{border:1px solid var(--b-line2);border-radius:10px;padding:8px;min-width:0}
.bots-task{border-top:1px solid var(--b-line2);padding:6px 0;min-width:0}
.bots-task:first-of-type{border-top:0}
.bots-queuebar{display:flex;align-items:center;gap:6px;padding:6px 16px;border-bottom:1px solid var(--b-line2);font-size:11px;overflow:hidden}.bots-queuebar .bots-chip{white-space:nowrap}
.bots-rich{white-space:normal}.bots-rich p{margin:0 0 7px;white-space:pre-wrap}.bots-rich p:last-child{margin-bottom:0}.bots-rich h3,.bots-rich h4{margin:4px 0 6px;color:var(--text);font-size:14px}.bots-rich ul,.bots-rich ol{margin:4px 0 8px;padding-left:21px}.bots-rich li{margin:2px 0}.bots-rich pre{margin:7px 0;max-width:100%;overflow:auto}
.bots-truncated{display:flex;align-items:center;gap:6px;margin-top:7px;padding:5px 7px;border-radius:6px;background:rgba(245,158,11,.1);color:#f7d391;font-size:11px}.bots-linkbtn{appearance:none;border:0;background:transparent;color:#7dd3fc;text-decoration:underline;cursor:pointer;font:inherit;font-size:11px;padding:0}
.bots-videoinline{margin-top:7px;display:flex;flex-direction:column;gap:4px;width:min(520px,100%)}.bots-videoinline video{width:100%;max-height:300px;border-radius:8px;background:#05080d}.bots-videoinline .bots-linkbtn{align-self:flex-start}
.bots-chattools{display:flex;align-items:center;gap:2px;padding:0 16px 0;flex:0 0 auto;border-bottom:1px solid var(--b-line2);min-height:32px}.bots-chattab{appearance:none;border:0;background:transparent;color:var(--b-text-3,#8492a8);font:inherit;font-size:12px;height:32px;padding:0 8px;cursor:pointer;border-bottom:2px solid transparent;display:inline-flex;align-items:center;gap:5px}.bots-chattab:hover{color:var(--b-text,#e8eef8)}.bots-chattab.active{color:var(--b-text,#e8eef8);border-bottom-color:var(--b-accent,#3ee6b0)}.bots-tabbadge{min-width:16px;height:16px;border-radius:999px;background:rgba(62,230,176,.14);color:#bfffea;font-size:10px;display:inline-flex;align-items:center;justify-content:center;padding:0 4px}.bots-chatsearch{flex:1;display:flex;align-items:center;gap:4px;max-width:280px;margin-left:auto}.bots-chatsearch .bots-input{font-size:11px;padding:5px 8px}
.bots-workband{flex:0 0 auto;margin:6px 16px 5px;border:1px solid var(--b-line);border-radius:9px;background:rgba(255,255,255,.025);overflow:hidden}.bots-jobcard{width:100%;display:flex;align-items:center;gap:7px;padding:6px 8px;border:0;border-top:1px solid var(--b-line2);background:transparent;color:var(--b-text,#e8eef8);font:inherit;font-size:11px;cursor:pointer;text-align:left}.bots-jobcard:hover{background:rgba(62,230,176,.05)}.bots-jobcard.stopped{border-left:2px solid var(--b-danger,#ff6b6b)}.bots-jobmain{display:flex;flex-direction:column;min-width:0;flex:1;gap:1px}.bots-jobtitle{display:flex;gap:4px;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bots-jobmeta{font-size:10px;color:#8492a8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bots-progress{height:3px;width:64px;background:rgba(148,163,184,.18);border-radius:999px;overflow:hidden;flex:0 0 64px}.bots-progress i{display:block;height:100%;width:45%;background:#3ee6b0;border-radius:999px;animation:botsPulse 1.4s ease-in-out infinite}.bots-progress i.stopped{width:100%;background:#ff6b6b;animation:none}.bots-progress i.queued{width:20%;background:#8492a8;animation:none}.bots-workdone{width:100%;border:0;border-top:1px solid var(--b-line2);background:transparent;color:#8492a8;font:inherit;font-size:11px;padding:5px 8px;text-align:left;cursor:pointer}.bots-workdone-row{width:100%;border:0;background:transparent;color:#a9bdd8;font:inherit;font-size:11px;padding:3px 8px;text-align:left;cursor:pointer}.bots-stopcomposer{color:#fca5a5!important;background:rgba(255,107,107,.08)!important}.bots-iconbtn{position:relative}.bots-workbandhead{width:100%;display:flex;align-items:center;gap:7px;padding:6px 9px;border:0;background:transparent;color:#dfe7f2;font:inherit;font-size:11px;cursor:pointer;text-align:left}.bots-workrow{width:100%;display:flex;align-items:center;gap:8px;padding:5px 9px;border:0;border-top:1px solid rgba(148,163,184,.09);background:transparent;color:#dfe7f2;font:inherit;font-size:11px;cursor:pointer;text-align:left}.bots-workrow .bots-hint{margin-left:auto}.bots-workrow:hover{background:rgba(62,230,176,.05)}
.bots-livebar{display:flex;align-items:center;gap:5px;padding:4px 16px 0;font-size:10.5px;color:#8da0b8;flex:0 0 auto}.bots-livebar b{color:#dce6f4}.bots-livebar .bots-btn{padding:1px 6px;font-size:10px;height:19px}
.bots-savebar{position:sticky;bottom:0;z-index:2;background:rgba(13,19,30,.96);border-top:1px solid var(--b-line);padding:9px 0;margin-top:4px}.bots-jump{display:flex;align-items:center;gap:4px}.bots-jumpcount{min-width:16px;height:16px;border-radius:999px;background:#2dd4bf;color:#04121a;font-size:10px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;padding:0 4px}
.bots-msg.me:not(.recent) .bots-bubble{background:rgba(255,255,255,.035);border:1px solid var(--b-line);color:var(--b-text);border-radius:12px}.bots-msg.me.recent .bots-bubble{background:linear-gradient(135deg,#1e4ed8,#0a8fcf);border:0;color:#fff}
.bots-mcpform{max-width:900px;padding:16px}.bots-mcpcode{display:block;padding:9px 11px;border-radius:8px;background:rgba(255,255,255,.04);border:1px solid var(--b-line);font-size:11px;overflow:auto}.bots-mcpsecret{margin:10px 0;padding:10px;border:1px solid rgba(250,204,21,.35);background:rgba(250,204,21,.07);border-radius:10px;display:flex;flex-direction:column;gap:6px}.bots-mcpsecret code{font-size:10px;word-break:break-all}.bots-mcpcclient{border-top:1px solid var(--b-line2);padding:8px 0}.bots-mcphelp{margin-top:12px;border-top:1px solid var(--b-line2);padding-top:10px;font-size:11px}.bots-mcphelp pre{background:rgba(255,255,255,.04);border:1px solid var(--b-line);border-radius:8px;padding:10px;overflow:auto;font-size:10px}
.bots-runtimecol{background:rgba(255,255,255,.025);border:1px solid var(--b-line2);border-radius:12px;padding:10px;min-width:0}
.bots-runtimecol h3{margin:0 0 8px;font-size:12px;color:#dbe7f5}
.bots-runtimeitem{border-top:1px solid var(--b-line2);padding:7px 0;min-width:0}.bots-runtimeitem:first-of-type{border-top:0}
.bots-runtimetop{display:flex;align-items:center;gap:6px;min-width:0}.bots-runtimetop b{font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bots-runtimetop .bots-hint{margin-left:auto;font-size:9px}
.bots-runtimeitem .bots-mono{font-size:9.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media(max-width:900px){.bots-runtimegrid{grid-template-columns:1fr}}
.bots-chatpane{display:flex;flex-direction:column;flex:1;min-height:0}
.bots-execution{margin:8px 10px 0;padding:8px 10px;border:1px solid rgba(94,234,212,.22);background:rgba(20,184,166,.055);border-radius:10px;flex:0 0 auto}
.bots-execution.stale{border-color:rgba(248,113,113,.35);background:rgba(248,113,113,.06)}
.bots-executionline{display:flex;align-items:center;gap:7px;min-width:0}.bots-executionline strong{font-size:11.5px;color:#d9fff7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bots-executionline .bots-hint{white-space:nowrap}
.bots-executiondot{width:7px;height:7px;border-radius:50%;background:#2dd4bf;box-shadow:0 0 0 3px rgba(45,212,191,.12);flex:0 0 auto}.bots-execution.stale .bots-executiondot{background:#f87171}
.bots-executiondetail{font-size:10.5px;color:#8fa4b8;margin:3px 0 0 14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bots-executionjobs{display:flex;flex-wrap:wrap;gap:4px;margin:5px 0 0 14px}.bots-executionjobs .bots-chip{font-size:9px;padding:2px 5px}
.bots-executionevents{margin:7px 0 0 14px;border-top:1px solid rgba(255,255,255,.08);padding-top:5px;max-height:150px;overflow:auto}.bots-executionevent{display:flex;gap:8px;font-size:10px;padding:2px 0;color:#b8c7d9}.bots-executionevent .bots-hint{width:58px;flex:0 0 auto}
.bots-library{padding:16px}
.bots-libhead{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;margin-bottom:10px}
.bots-libhead h3{margin:0 0 2px;font-size:15px;color:#edf5ff}
.bots-libhead p{margin:0}
.bots-libhead .bots-search{width:260px;max-width:40vw}
.bots-libfilters{display:flex;gap:5px;flex-wrap:wrap;margin-bottom:10px}
.bots-libchip{appearance:none;border:1px solid var(--b-line2);background:rgba(255,255,255,.025);color:#8fa0b7;border-radius:999px;padding:4px 10px;font:inherit;font-size:11px;cursor:pointer}
.bots-libchip.active{color:#bfffea;border-color:rgba(62,230,176,.3);background:rgba(62,230,176,.1)}
.bots-liblist{display:flex;flex-direction:column;gap:5px}
.bots-librow{display:flex;align-items:center;gap:10px;background:rgba(255,255,255,.02);border:1px solid var(--b-line2);border-radius:11px;padding:8px 10px;min-width:0}
.bots-librow:hover{background:rgba(255,255,255,.04)}
.bots-librow.clickable{cursor:pointer}
.bots-libthumb{width:40px;height:40px;border-radius:8px;background:rgba(255,255,255,.04);border:1px solid var(--b-line2);display:flex;align-items:center;justify-content:center;color:#8fa0b7;overflow:hidden;flex:0 0 40px}
.bots-libthumb img{width:100%;height:100%;object-fit:cover;display:block}
.bots-libbody{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}
.bots-libbody b{font-size:12.5px;color:#dbe7f5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bots-libbody span{font-size:10.5px;color:#718096;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bots-libpreview{font-size:10.5px;color:#8492a8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:640px}
.bots-libdownload{appearance:none;display:inline-flex;align-items:center;gap:4px;border:1px solid rgba(62,230,176,.24);background:rgba(62,230,176,.09);color:#a9f7df;border-radius:7px;padding:5px 8px;font:inherit;font-size:11px;font-weight:600;text-decoration:none;cursor:pointer;white-space:nowrap;flex:0 0 auto}
.bots-libdownload:hover{background:rgba(62,230,176,.16);border-color:rgba(62,230,176,.42)}
@media (max-width:760px){.bots-libhead{flex-direction:column}.bots-libhead .bots-search{width:100%;max-width:none}.bots-libpreview{max-width:300px}}
.bots-previewmeta{display:flex;align-items:center;gap:4px;font-size:11.5px;color:#c7d4e5;margin-bottom:8px}
.bots-previewimage{display:flex;align-items:center;justify-content:center;background:#05070b;border:1px solid var(--b-line2);border-radius:10px;padding:8px;min-height:180px}
.bots-previewimage img{display:block;max-width:100%;max-height:58vh;object-fit:contain;border-radius:6px}
.bots-previewtext{max-height:58vh;overflow:auto;white-space:pre-wrap;word-break:break-word;background:#0a1019;border:1px solid var(--b-line2);border-radius:10px;padding:12px;color:#dbe7f5;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;margin:0}
.bots-previewempty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:180px;background:#0a1019;border:1px dashed var(--b-line);border-radius:10px;color:#8fa0b7;padding:24px;text-align:center}
.bots-previewfoot{display:flex;justify-content:flex-end;margin-top:10px}
.bots-chat{position:relative}
.bots-chatbody{position:relative;flex:1;min-height:0;display:flex;flex-direction:column}
.bots-dropzone{position:absolute;inset:8px;z-index:12;border:2px dashed rgba(62,230,176,.55);border-radius:14px;background:rgba(5,10,16,.82);backdrop-filter:blur(8px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;color:#bfffea;text-align:center;pointer-events:none}
.bots-dropzone b{font-size:15px}.bots-dropzone span{font-size:11.5px;color:#8fa0b7;max-width:300px}
.bots-jump{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);z-index:6;width:36px;height:36px;border-radius:50%;border:1px solid rgba(62,230,176,.35);background:rgba(9,15,24,.92);color:#bfffea;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.45);backdrop-filter:blur(10px)}
.bots-jump:hover{background:rgba(62,230,176,.15);border-color:rgba(62,230,176,.6)}
.bots-stopbtn{appearance:none;width:24px;height:24px;border:1px solid rgba(255,107,107,.35);background:rgba(255,107,107,.10);color:#ff6b6b;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;margin-left:5px}
.bots-stopbtn:hover{background:rgba(255,107,107,.2)}
.bots-inputshell{display:flex;align-items:flex-end;gap:6px;border:1px solid var(--b-line);border-radius:15px;background:rgba(255,255,255,.035);padding:5px 6px;transition:border-color .15s,box-shadow .15s}
.bots-inputshell:focus-within{border-color:rgba(62,230,176,.42);box-shadow:0 0 0 3px rgba(62,230,176,.06)}
.bots-iconbtn{appearance:none;flex:0 0 36px;width:36px;height:36px;border:0;border-radius:10px;background:transparent;color:#a9bdd8;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
.bots-iconbtn:hover,.bots-iconbtn.active{background:rgba(62,230,176,.12);color:#bfffea}
.bots-sendbtn{appearance:none;flex:0 0 36px;width:36px;height:36px;border:0;border-radius:10px;background:linear-gradient(135deg,#2dd4bf,#4f7cff);color:#04121a;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;box-shadow:0 6px 16px rgba(45,212,191,.18)}
.bots-sendbtn:hover{filter:brightness(1.07)}
.bots-sendbtn:disabled{opacity:.4;cursor:default;box-shadow:none}
.bots-textarea-grow,.bots-textarea-grow:focus,.bots-textarea-grow:focus-visible{flex:1;min-width:0;border:0!important;background:transparent!important;box-shadow:none!important;outline:none!important;min-height:36px;max-height:160px;line-height:1.5;padding:8px 4px;resize:none;overflow-y:hidden}
.bots-plusaction{appearance:none;width:100%;display:flex;align-items:center;gap:8px;border:1px solid transparent;background:rgba(255,255,255,.025);color:#dbe7f5;border-radius:9px;padding:7px 8px;margin-top:4px;text-align:left;font:inherit;font-size:12px;cursor:pointer}
.bots-plusaction:hover{background:rgba(62,230,176,.08);border-color:rgba(62,230,176,.2);color:#e9fff8}
.bots-plusactionat{display:inline-flex;width:16px;justify-content:center;font-size:15px;color:#bfffea;font-weight:700}
.bots-composer{position:relative}
.bots-inputrow > .bots-btn.sm{width:38px;height:38px;min-width:38px;padding:0;display:inline-flex;align-items:center;justify-content:center;border-radius:10px;font-size:15px;line-height:1;flex:0 0 38px}
.bots-inputrow > .bots-btn.sm.bots-permbtn{width:auto;min-width:42px;padding:0 8px;gap:4px;flex:0 0 auto;font-size:12px}
.bots-permbadge{font-size:9.5px;font-weight:700;line-height:1;letter-spacing:.02em;color:#bfffea}
.bots-perm-read .bots-permbadge{color:#f5c97a}.bots-perm-write .bots-permbadge{color:#9fb0c9}.bots-perm-root .bots-permbadge{color:#7dffd2}
@media (max-width:620px){.bots-permbadge{display:none}.bots-inputrow > .bots-btn.sm.bots-permbtn{width:38px;min-width:38px;padding:0}}
.bots-inputrow > .bots-btn.primary{width:40px;height:38px;min-width:40px;padding:0;display:inline-flex;align-items:center;justify-content:center;border-radius:10px;flex:0 0 40px}
.bots-inputrow .bots-textarea{height:38px;min-height:38px;padding:8px 11px;line-height:20px;border-radius:10px}
.bots-inputrow .bots-textarea:focus{box-shadow:0 0 0 3px rgba(62,230,176,.10)}
.bots-inputrow .bots-btn.sm:disabled{opacity:.45;cursor:default}
.bots-filechip{height:34px}
.bots-filechip .bots-x{width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;padding:0;line-height:1}
.bots-composer-files{align-items:center}
.bots-composer-files{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:7px}
.bots-filechip{display:inline-flex;align-items:center;gap:6px;background:rgba(255,255,255,.045);border:1px solid var(--b-line);border-radius:9px;padding:4px 6px;max-width:100%}
.bots-filechip img{width:26px;height:26px;object-fit:cover;border-radius:6px}
.bots-filechipname{display:flex;align-items:center;gap:5px;font-size:11.5px;color:#c7d4e5;max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bots-filechipname small{color:#7c8ba1}
.bots-filechip.uploading{border-color:rgba(62,230,176,.3);background:rgba(62,230,176,.06)}
.bots-uploadpct{font-size:10px;color:#9fe6d1;font-variant-numeric:tabular-nums;min-width:28px;text-align:right}
.bots-uploadbar{display:block;width:46px;height:3px;border-radius:3px;background:rgba(255,255,255,.1);overflow:hidden;flex:0 0 46px}
.bots-uploadbar i{display:block;height:100%;background:linear-gradient(90deg,#2dd4bf,#6d8cff);border-radius:3px;transition:width .18s ease}
.bots-filechip.uploading .bots-filechipname{max-width:160px}
.bots-filelink{display:inline-flex;align-items:center;gap:7px;background:rgba(255,255,255,.045);border:1px solid var(--b-line);border-radius:9px;padding:7px 9px;color:#cfe0f5;text-decoration:none;font-size:12px}
.bots-filelink:hover{background:rgba(62,230,176,.08);border-color:rgba(62,230,176,.3)}
.bots-filelink small{color:#7c8ba1}
.bots-filecard{appearance:none;display:flex;align-items:center;gap:9px;min-width:min(250px,100%);max-width:360px;background:rgba(255,255,255,.05);border:1px solid var(--b-line);border-radius:11px;padding:8px 10px;color:#dbe7f5;text-align:left;cursor:pointer;font:inherit}
.bots-filecard:hover{background:rgba(62,230,176,.08);border-color:rgba(62,230,176,.3)}
.bots-filecardicon{width:34px;height:34px;border-radius:8px;background:rgba(62,230,176,.08);color:#9fe6d1;display:flex;align-items:center;justify-content:center;flex:0 0 34px}
.bots-filecardtext{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}
.bots-filecardtext b{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bots-filecardtext small{font-size:10.5px;color:#8492a8}
.bots-previewpdf{width:100%;height:60vh;border:1px solid var(--b-line2);border-radius:10px;background:#fff}
.bots-previewaudio{display:flex;flex-direction:column;align-items:center;gap:10px;padding:28px 16px;background:#0a1019;border:1px solid var(--b-line2);border-radius:10px}
.bots-previewaudio audio{width:min(520px,100%)}
.bots-attach{display:flex;flex-wrap:wrap;gap:7px;margin-top:6px;align-items:flex-start}
.bots-typingtask{color:#bfffea;font-weight:500;margin-left:5px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:420px}
.bots-typingelapsed{color:#6f8097;margin-left:4px;font-size:10px;white-space:nowrap}
.bots-typing-dots{display:inline-flex;gap:3px;margin-left:5px;vertical-align:middle}
.bots-typing-dots i{width:4px;height:4px;border-radius:50%;background:var(--b-accent);animation:botsBounce 1s infinite ease-in-out}
.bots-typing-dots i:nth-child(2){animation-delay:.14s}.bots-typing-dots i:nth-child(3){animation-delay:.28s}
@keyframes botsBounce{0%,60%,100%{transform:translateY(0);opacity:.45}30%{transform:translateY(-4px);opacity:1}}
@keyframes botsPulse{0%,100%{opacity:.45}50%{opacity:1}}
@keyframes botsIn{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
.bots-msg{animation:botsIn .18s ease-out}
.bots-empty{color:var(--b-muted)}
.bots-empty h3{color:#e9f0fb;font-size:16px;letter-spacing:.1px}
.bots-empty p{color:#718096}
.bots-lock{background:linear-gradient(135deg,rgba(255,255,255,.045),rgba(255,255,255,.018));border:1px solid var(--b-line);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.12)}
.bots-screen{border:1px solid var(--b-line);background:#05070b;box-shadow:0 22px 60px rgba(0,0,0,.38),0 0 0 1px rgba(255,255,255,.03) inset;border-radius:14px}
.bots-screenbadge{background:rgba(5,8,13,.78);border:1px solid var(--b-line);color:#c5d2e3;backdrop-filter:blur(10px)}
.bots-cardbox{background:rgba(255,255,255,.025);border:1px solid var(--b-line2);border-radius:12px}
.bots-cardbox h4{color:#dbe5f3}
.bots-auditrow{background:rgba(255,255,255,.018);border:1px solid var(--b-line2);color:#c7d3e4;border-radius:10px}
.bots-auditrow:hover{background:rgba(255,255,255,.035)}
.bots-tag{background:rgba(255,255,255,.04);border:1px solid var(--b-line2);color:#93a3ba}
.bots-mono{color:#9fb0c9}
.bots-modal{background:linear-gradient(180deg,#101725,#0b1018);border:1px solid var(--b-line);box-shadow:0 30px 90px rgba(0,0,0,.55)}
.bots-modalhead h3{color:#f0f6ff}
.bots-x{color:#8b9ab0}.bots-x:hover{background:rgba(255,255,255,.07);color:#fff}
.bots-field .bots-label{color:#b7c5d8;font-size:11.5px;letter-spacing:.02em}
.bots-check{background:rgba(255,255,255,.025);border-color:var(--b-line);color:#aab9cd}
.bots-check:hover{border-color:rgba(62,230,176,.3)}
.bots-switch{color:#c7d4e5}
.bots-errorbox{background:rgba(255,107,107,.08);border-color:rgba(255,107,107,.28);color:#ffb4b4}
.bots-killbar{background:rgba(255,107,107,.1);border-color:rgba(255,107,107,.32);color:#ffb4b4}
.bots-toast{background:linear-gradient(135deg,#111a28,#0b111a);border:1px solid var(--b-line);color:#e8eef8;box-shadow:0 18px 50px rgba(0,0,0,.5)}
.bots-toast.warn{background:rgba(120,70,10,.92)}.bots-toast.err{background:rgba(120,25,25,.94)}
.bots-btn.sm{font-size:11.5px}
.bots-stopmini{background:rgba(255,107,107,.18);color:#ffb4b4}.bots-stopmini:hover{background:rgba(255,107,107,.32)}
.bots-member .bots-tag{color:#b9c8dc}
.bots-sidebar .bots-list{padding:10px}
.bots-listhead .bots-name{color:#dfe9f7}
.bots-grid2 .bots-cardbox{min-height:0}
`

    function cx(...parts) {
      return parts.filter(Boolean).join(' ')
    }

    function renderInline(text, keyPrefix = 'i') {
      const nodes = []
      const regex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*/gu
      let last = 0
      let match
      let key = 0
      while ((match = regex.exec(String(text ?? '')))) {
        if (match.index > last) nodes.push(String(text).slice(last, match.index))
        if (match[1]) nodes.push(h('a', { key: `${keyPrefix}${key++}`, href: match[2], target: '_blank', rel: 'noreferrer' }, match[1]))
        else if (match[3]) nodes.push(h('strong', { key: `${keyPrefix}${key++}` }, match[3]))
        else if (match[4]) nodes.push(h('code', { key: `${keyPrefix}${key++}` }, match[4]))
        else if (match[5]) nodes.push(h('em', { key: `${keyPrefix}${key++}` }, match[5]))
        last = match.index + match[0].length
      }
      if (last < String(text ?? '').length) nodes.push(String(text).slice(last))
      return nodes
    }

    function renderRich(text) {
      const source = String(text ?? '').replace(/\r\n/gu, '\n')
      const lines = source.split('\n')
      const blocks = []
      let index = 0
      let key = 0
      while (index < lines.length) {
        const line = lines[index]
        if (/^```/u.test(line)) {
          const code = []
          index += 1
          while (index < lines.length && !/^```/u.test(lines[index])) code.push(lines[index++])
          index += 1
          blocks.push(h('pre', { key: `pre${key++}` }, h('code', null, code.join('\n'))))
          continue
        }
        const heading = /^(#{1,3})\s+(.+)$/u.exec(line)
        if (heading) {
          const level = Math.min(4, heading[1].length + 2)
          blocks.push(h(`h${level}`, { key: `h${key++}` }, renderInline(heading[2], `h${key}`)))
          index += 1
          continue
        }
        if (/^\s*[-*]\s+/u.test(line)) {
          const items = []
          while (index < lines.length && /^\s*[-*]\s+/u.test(lines[index])) items.push(lines[index++].replace(/^\s*[-*]\s+/u, ''))
          blocks.push(h('ul', { key: `ul${key++}` }, items.map((item, i) => h('li', { key: i }, renderInline(item, `li${key}-${i}`)))))
          continue
        }
        if (/^\s*\d+[.)]\s+/u.test(line)) {
          const items = []
          while (index < lines.length && /^\s*\d+[.)]\s+/u.test(lines[index])) items.push(lines[index++].replace(/^\s*\d+[.)]\s+/u, ''))
          blocks.push(h('ol', { key: `ol${key++}` }, items.map((item, i) => h('li', { key: i }, renderInline(item, `oli${key}-${i}`)))))
          continue
        }
        if (!line.trim()) { index += 1; continue }
        const paragraph = []
        while (index < lines.length && lines[index].trim() && !/^(#{1,3})\s+/u.test(lines[index]) && !/^\s*[-*]\s+/u.test(lines[index]) && !/^\s*\d+[.)]\s+/u.test(lines[index]) && !/^```/u.test(lines[index])) paragraph.push(lines[index++])
        blocks.push(h('p', { key: `p${key++}` }, renderInline(paragraph.join('\n'), `p${key}`)))
      }
      return blocks.length ? blocks : ''
    }

    function cleanDisplayText(text) {
      let value = String(text ?? '')
      value = value.replace(/\b(?:job|turn|bot|mcp|mcp-client)-[0-9a-f][0-9a-f-]{8,}\b/giu, (id) => `#${id.slice(-4)}`)
      value = value.replace(/\b[0-9a-f]{32,64}\b/giu, (hash) => `#${hash.slice(0, 4)}`)
      const lines = value.split('\n').filter((line) => !/^\s*(?:recebido|anotado(?: e confirmado)?|confirmado|ok(?: — standby)?|entendido|ciente)[.!]?\s*$/iu.test(line))
      return lines.join('\n').trim()
    }

    function isAckMessage(text) {
      const value = String(text ?? '').trim()
      if (!value || value.length > 320) return false
      if (/^(?:recebido|anotado|anotei|confirmado|ok(?:\s*[—–-]\s*standby)?|entendido|ciente)\b/iu.test(value)) return true
      return /vou levar isso em conta|resposta interrompida/iu.test(value)
    }

    function initials(name) {
      const parts = String(name || '?').trim().split(/\s+/u).filter(Boolean)
      if (parts.length === 0) return '?'
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
      return `${parts[0][0]}${parts.at(-1)[0]}`.toUpperCase()
    }

    function timeAgo(ts) {
      if (!ts) return 'sem atividade'
      const diff = Date.now() - ts
      if (diff < 60000) return 'agora'
      if (diff < 3600000) return `${Math.floor(diff / 60000)}min`
      if (diff < 86400000) return `${Math.floor(diff / 3600000)}h`
      return new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    }

    function formatBytes(value) {
      const n = Number(value) || 0
      if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`
      if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
      return `${n} B`
    }

    function clock(ts) {
      if (!ts) return ''
      return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    }

    function formatDuration(ms) {
      if (!ms) return '—'
      if (ms < 1000) return `${Math.round(ms)} ms`
      if (ms < 60000) return `${(ms / 1000).toFixed(1).replace('.', ',')} s`
      const minutes = Math.floor(ms / 60000)
      const seconds = Math.round((ms % 60000) / 1000)
      return `${minutes}m ${seconds}s`
    }

    function formatTokens(value) {
      const n = Number(value) || 0
      if (n >= 1000000) return `${(n / 1000000).toFixed(n >= 10000000 ? 0 : 1).replace('.', ',')}M`
      if (n >= 1000) return `${(n / 1000).toFixed(n >= 100000 ? 0 : 1).replace('.', ',')}k`
      return String(Math.round(n))
    }

    const MODEL_CONTEXT_FALLBACK = {
      'deepseek-flash': 1000000,
      'deepseek-v4-pro': 1000000,
      'gemini-3.5-flash': 1048576,
      'gemini-3.8-flash': 1048576,
      'gemini-3.7-flash': 1048576,
      'gemini-3.5-flash-lite': 1048576,
      'gemini-3.1-pro-preview': 1048576,
      'gemini-flash-latest': 1048576,
      'nvidia/nemotron-3-ultra-550b-a55b:free': 1000000,
      'google/gemma-4-31b-it:free': 262144,
      'openrouter/free': 200000
    }

    function contextWindowFor(models, provider, model) {
      for (const group of models ?? []) {
        for (const item of group.models ?? []) {
          if (item.id === model && (item.provider === provider || group.id === provider)) {
            if (Number(item.contextWindow) > 0) return Number(item.contextWindow)
          }
        }
      }
      return MODEL_CONTEXT_FALLBACK[model] ?? 128000
    }

    function ContextMeter({ used = 0, window = 128000 }) {
      const pct = Math.max(0, Math.min(100, window > 0 ? (used / window) * 100 : 0))
      const level = pct >= 90 ? 'danger' : pct >= 70 ? 'warn' : ''
      const label = `Contexto: ${formatTokens(used)} de ${formatTokens(window)} tokens (${pct.toFixed(1).replace('.', ',')}%)`
      return h('span', { className: cx('bots-context', level), title: label },
        h('span', { className: 'bots-contextbar' }, h('i', { style: { width: `${pct}%` } })),
        h('span', { title: 'contexto da conversa' }, `contexto ${formatTokens(used)}/${formatTokens(window)}`)
      )
    }

    function liveJobFor(state, botId) {
      return (state.runtime?.jobs ?? []).find((job) => (job.fromBotId === botId || job.toBotId === botId) && ['running', 'queued', 'awaiting'].includes(job.status))
    }

    const statusPt = { queued: 'na fila', running: 'executando', waiting: 'aguardando', partial: 'parcial', completed: 'concluído', failed: 'falhou', cancelled: 'cancelado', interrupted: 'interrompido', blocked: 'bloqueado', approved: 'aprovado', denied: 'negado', expired: 'expirado', pending: 'pendente' }

    function statusTone(status) {
      switch (status) {
        case 'thinking': return 'busy'
        case 'using_computer': return 'ok'
        case 'waiting_computer': return 'warn'
        case 'paused': return 'warn'
        case 'error': return 'err'
        default: return ''
      }
    }

    function statusLabel(status) {
      switch (status) {
        case 'thinking': return 'pensando'
        case 'using_computer': return 'usando o computador'
        case 'waiting_computer': return 'aguardando o computador'
        case 'paused': return 'pausado'
        case 'error': return 'erro'
        default: return 'ocioso'
      }
    }

    function activityText(status) {
      if (!status) return 'pensando'
      if (status.status === 'waiting_computer') return 'aguardando o desktop'
      if (status.status === 'using_computer') return 'usando o desktop'
      if (status.status === 'error') return 'erro'
      if (status.status === 'paused') return 'pausado'
      const task = String(status.task ?? '').trim()
      const step = /\(passo (\d+)\/(\d+)\)/u.exec(task)
      const tool = task.split(/\s+/u)[0]
      const labels = {
        bash: 'executando comando',
        read: 'lendo arquivo',
        write: 'escrevendo arquivo',
        edit: 'editando arquivo',
        glob: 'procurando arquivos',
        grep: 'procurando no workspace',
        web_search: 'pesquisando na web',
        web_fetch: 'lendo página web',
        list_bots: 'consultando bots',
        send_bot_message: 'falando com outro bot',
        create_bot: 'criando bot',
        computer_screenshot: 'olhando o desktop',
        computer_mouse: 'mexendo no mouse',
        computer_type: 'digitando no desktop',
        computer_key: 'usando teclado do desktop',
        computer_scroll: 'rolando a tela',
        computer_open_app: 'abrindo aplicativo',
        computer_windows: 'verificando janelas',
        computer_wait: 'aguardando a tela',
        computer_release: 'liberando o desktop'
      }
      if (labels[tool]) return `${labels[tool]}${step ? ` · ${step[1]}/${step[2]}` : ''}`
      if (/processando resultado/iu.test(task)) return 'processando resultado'
      if (/entendendo o pedido/iu.test(task)) return 'entendendo o pedido'
      return statusLabel(status.status)
    }

    function Avatar({ value, name, size, large }) {
      const style = { width: size ?? (large ? 44 : 34), height: size ?? (large ? 44 : 34) }
      if (value?.kind === 'data' && value.dataUrl) {
        return h('div', { className: cx('bots-avatar', large && 'lg'), style }, h('img', { src: value.dataUrl, alt: name }))
      }
      return h('div', {
        className: cx('bots-avatar', large && 'lg'),
        style: { ...style, background: value?.color ?? '#4f8cff' }
      }, value?.initials ?? initials(name))
    }

    function Svg({ size = 16, children, viewBox = '0 0 24 24' }) {
      return h('svg', {
        width: size, height: size, viewBox, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true
      }, children)
    }

    const IconBot = (p) => h(Svg, p,
      h('rect', { x: 4, y: 7, width: 16, height: 12, rx: 4 }),
      h('circle', { cx: 9, cy: 13, r: 1.2, fill: 'currentColor', stroke: 'none' }),
      h('circle', { cx: 15, cy: 13, r: 1.2, fill: 'currentColor', stroke: 'none' }),
      h('path', { d: 'M9 16h6M12 3v4M9 3h6' })
    )
    const IconGroup = (p) => h(Svg, p,
      h('circle', { cx: 9, cy: 8, r: 3 }), h('circle', { cx: 17, cy: 9, r: 2.4 }),
      h('path', { d: 'M3 19c0-3 2.7-5 6-5s6 2 6 5M14.5 14.4c2.8.2 5 2 5 4.6' })
    )
    const IconScreen = (p) => h(Svg, p,
      h('rect', { x: 3, y: 4, width: 18, height: 13, rx: 2 }), h('path', { d: 'M8 21h8M12 17v4' })
    )
    const IconNetwork = (p) => h(Svg, p,
      h('circle', { cx: 6, cy: 6, r: 2.5 }), h('circle', { cx: 18, cy: 6, r: 2.5 }), h('circle', { cx: 12, cy: 18, r: 2.5 }),
      h('path', { d: 'M8.2 7.2 10.8 16M15.8 7.2 13.2 16M8.5 6h7' })
    )
    const IconReply = (p) => h(Svg, p, h('path', { d: 'M9 7 4 12l5 5' }), h('path', { d: 'M4 12h9a5 5 0 0 1 5 5v1' }))
    const IconEdit = (p) => h(Svg, p, h('path', { d: 'M4 20h4L19 9l-4-4L4 16v4Z' }), h('path', { d: 'm13 7 4 4' }))
    const IconReload = (p) => h(Svg, p, h('path', { d: 'M20 11a8 8 0 1 0-2.3 5.7' }), h('path', { d: 'M20 5v6h-6' }))
    const IconTrace = (p) => h(Svg, p, h('path', { d: 'M4 19V5M4 19h16' }), h('path', { d: 'M7 15l3-4 3 2 4-6' }))
    const IconShield = (p) => h(Svg, p, h('path', { d: 'M12 3 5 6v5c0 4.5 2.8 7.8 7 10 4.2-2.2 7-5.5 7-10V6l-7-3Z' }), h('path', { d: 'm9 12 2 2 4-4' }))
    const IconPaperclip = (p) => h(Svg, p,
      h('path', { d: 'M20.5 11.5 12 20a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 18a2 2 0 0 1-3-3l8-8' })
    )
    const IconFile = (p) => h(Svg, p,
      h('path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }),
      h('path', { d: 'M14 3v5h5' })
    )
    const IconClock = (p) => h(Svg, p,
      h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M12 7v5l3 2' })
    )
    const IconAudit = (p) => h(Svg, p,
      h('path', { d: 'M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z' }),
      h('path', { d: 'M9 8h6M9 12h6M9 16h4' })
    )
    const IconPlus = (p) => h(Svg, p, h('path', { d: 'M12 5v14M5 12h14' }))
    const IconSearch = (p) => h(Svg, p, h('circle', { cx: 11, cy: 11, r: 7 }), h('path', { d: 'm20 20-4-4' }))
    const IconSend = (p) => h(Svg, p, h('path', { d: 'm4 4 17 8-17 8 3-8-3-8Z' }), h('path', { d: 'M7 12h14' }))
    const IconStop = (p) => h(Svg, p, h('rect', { x: 6, y: 6, width: 12, height: 12, rx: 2 }))
    const IconPlay = (p) => h(Svg, p, h('path', { d: 'M8 5v14l11-7-11-7Z' }))
    const IconPause = (p) => h(Svg, p, h('path', { d: 'M8 5v14M16 5v14' }))
    const IconTrash = (p) => h(Svg, p, h('path', { d: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3' }))
    const IconCopy = (p) => h(Svg, p, h('rect', { x: 8, y: 8, width: 12, height: 12, rx: 2 }), h('path', { d: 'M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2' }))
    const IconDown = (p) => h(Svg, p, h('path', { d: 'M12 3v12M7 10l5 5 5-5M4 21h16' }))
    const IconChevronDown = (p) => h(Svg, p, h('path', { d: 'm6 9 6 6 6-6' }))
    const IconUpload = (p) => h(Svg, p, h('path', { d: 'M12 21V9M7 14l5-5 5 5M4 3h16' }))
    const IconMouse = (p) => h(Svg, p, h('rect', { x: 6, y: 3, width: 12, height: 18, rx: 6 }), h('path', { d: 'M12 3v7' }))
    const IconCheck = (p) => h(Svg, p, h('path', { d: 'm5 12 4 4 10-10' }))
    const IconX = (p) => h(Svg, p, h('path', { d: 'M6 6l12 12M18 6 6 18' }))

    function BotsIcon({ size = 18, active }) {
      return h('span', { style: { display: 'inline-flex', color: active ? 'var(--dsw-alias-state-business-primary,#2563eb)' : 'currentColor' } }, h(IconBot, { size }))
    }

    function createClientStore() {
      let state = {
        ready: false,
        loading: true,
        connected: false,
        version: PLUGIN_VERSION,
        error: null,
        notice: null,
        bots: [],
        groups: [],
        messages: {},
        routines: [],
        interbot: [],
        statuses: {},
        lock: null,
        kill: false,
        approvals: [],
        audit: [],
        actions: [],
        settings: {},
        runtime: { turns: [], jobs: [], approvals: [] },
        executions: {},
        mcp: {},
        models: [],
        toolNames: [],
        typing: {},
        directTyping: {},
        desktopFrame: null,
        desktopError: null,
        lastAuditAt: 0
      }
      const listeners = new Set()
      let started = false
      let es = null
      let retry = null
      let reconnect = null
      let liveChannel = null
      let liveLeader = false
      let lockRetry = null

      function emit() {
        for (const listener of listeners) {
          try { listener() } catch {}
        }
      }
      function set(patch) {
        state = { ...state, ...patch }
        emit()
      }
      function update(fn) {
        const next = fn(state)
        if (next) set(next)
      }

      async function api(path, body) {
        const res = await fetch(`/bots-api/${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-bots-client': '1' },
          credentials: 'same-origin',
          body: JSON.stringify(body ?? {})
        })
        const json = await res.json().catch(() => ({}))
        if (!res.ok || json.ok === false) throw new Error(json.error || `HTTP ${res.status}`)
        return json
      }

      async function load() {
        try {
          const res = await fetch('/bots-api/bootstrap', { cache: 'no-store', credentials: 'same-origin', headers: { 'x-bots-client': '1' } })
          const json = await res.json().catch(() => ({}))
          if (!res.ok || json.ok === false) throw new Error(json.error || `HTTP ${res.status}`)
          const stateStatuses = { ...json.statuses }
          for (const bot of json.bots) stateStatuses[bot.id] = bot.status ?? stateStatuses[bot.id]
          for (const [botId, execution] of Object.entries(json.executions ?? {})) {
            if (!execution) continue
            stateStatuses[botId] = {
              ...(stateStatuses[botId] ?? {}),
              botId, status: execution.stale ? 'error' : 'thinking',
              label: execution.stale ? 'sem heartbeat' : execution.label,
              task: execution.detail ?? execution.label,
              since: execution.startedAt,
              error: execution.stale ? 'sem heartbeat recente' : null
            }
          }
          set({
            ready: true,
            loading: false,
            error: null,
            version: json.version ?? state.version ?? PLUGIN_VERSION,
            bots: json.bots,
            groups: json.groups,
            messages: json.messages,
            routines: json.routines ?? [],
            interbot: json.interbot ?? [],
            statuses: stateStatuses,
            lock: json.lock,
            kill: json.kill,
            approvals: json.approvals,
            audit: json.audit,
            actions: json.actions,
            settings: json.settings,
            runtime: json.runtime ?? { turns: [], jobs: [], approvals: [] },
            executions: json.executions ?? {},
            mcp: json.mcp ?? {},
            models: json.models,
            toolNames: json.toolNames
          })
        } catch (error) {
          set({ loading: false, error: error instanceof Error ? error.message : String(error) })
        }
      }

      function handleEvent(event) {
        if (event?.seq) {
          if (Number(event.seq) <= Number(state.lastSeq || 0)) return
          set({ lastSeq: Number(event.seq) })
        }
        set({ lastEventAt: Date.now() })
        switch (event.type) {
          case 'hello':
            set({ connected: true })
            break
          case 'bot.updated': {
            const bots = state.bots.filter((bot) => bot.id !== event.bot.id)
            bots.push(event.bot)
            bots.sort((a, b) => a.createdAt - b.createdAt)
            set({ bots, statuses: { ...state.statuses, [event.bot.id]: event.bot.status ?? state.statuses[event.bot.id] } })
            break
          }
          case 'bot.deleted':
            set({ bots: state.bots.filter((bot) => bot.id !== event.botId) })
            break
          case 'bot.status': {
            const statuses = { ...state.statuses, [event.status.botId]: event.status }
            const bots = state.bots.map((bot) => bot.id === event.status.botId ? { ...bot, status: event.status, lastActivityAt: event.status.lastActivityAt ?? bot.lastActivityAt } : bot)
            set({ statuses, bots })
            break
          }
          case 'execution.updated': {
            const executions = { ...(state.executions ?? {}) }
            if (event.execution) executions[event.execution.botId] = event.execution
            else if (event.botId) delete executions[event.botId]
            const statuses = { ...state.statuses }
            if (event.execution) statuses[event.execution.botId] = { ...(statuses[event.execution.botId] ?? {}), botId: event.execution.botId, status: event.execution.stale ? 'error' : 'thinking', label: event.execution.label, task: event.execution.detail ?? '', since: event.execution.startedAt, error: event.execution.stale ? 'sem heartbeat recente' : null }
            set({ executions, statuses })
            break
          }
          case 'turn.updated': {
            const current = state.runtime ?? { turns: [], jobs: [], approvals: [] }
            const turns = [...current.turns.filter((turn) => turn.id !== event.turn.id), event.turn].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, 100)
            set({ runtime: { ...current, turns } })
            break
          }
          case 'interbot.job': {
            const current = state.runtime ?? { turns: [], jobs: [], approvals: [] }
            const jobs = [...current.jobs.filter((job) => job.id !== event.job.id), event.job].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, 100)
            set({ runtime: { ...current, jobs } })
            break
          }
          case 'bot.cost': {
            const bots = state.bots.map((bot) => bot.id === event.botId ? { ...bot, cost: { hourTokens: event.hourTokens, dayTokens: event.dayTokens } } : bot)
            set({ bots })
            break
          }
          case 'message': {
            const message = event.message
            const list = state.messages[message.chatKey] ?? []
            if (list.some((item) => item.id === message.id)) break
            const messages = { ...state.messages, [message.chatKey]: [...list, message].slice(-300) }
            const bots = message.botId ? state.bots.map((bot) => bot.id === message.botId ? { ...bot, lastActivityAt: message.createdAt } : bot) : state.bots
            const groups = message.groupId ? state.groups.map((group) => group.id === message.groupId ? { ...group, lastMessageAt: message.createdAt } : group) : state.groups
            set({ messages, bots, groups })
            break
          }
          case 'group.updated': {
            const groups = state.groups.filter((group) => group.id !== event.group.id)
            groups.push(event.group)
            groups.sort((a, b) => a.createdAt - b.createdAt)
            set({ groups })
            break
          }
          case 'group.deleted':
            set({ groups: state.groups.filter((group) => group.id !== event.groupId) })
            break
          case 'routine.updated': {
            const routines = state.routines.filter((routine) => routine.id !== event.routine.id)
            routines.push(event.routine)
            set({ routines })
            break
          }
          case 'routine.deleted':
            set({ routines: state.routines.filter((routine) => routine.id !== event.id) })
            break
          case 'interbot.message':
            if (! (state.interbot ?? []).some((message) => message.id === event.message.id)) {
              set({ interbot: [...(state.interbot ?? []), event.message].slice(-300) })
            }
            break
          case 'group.typing': {
            const typing = { ...state.typing }
            if (event.typing) typing[event.groupId] = event.name
            else delete typing[event.groupId]
            set({ typing })
            break
          }
          case 'direct.typing': {
            const typing = { ...state.directTyping }
            if (event.typing) typing[event.botId] = event.name
            else delete typing[event.botId]
            set({ directTyping: typing })
            break
          }
          case 'desktop.lock':
            set({ lock: event.desktop })
            break
          case 'desktop.ready':
            set({ lock: event.desktop ?? state.lock, desktopError: null, notice: { level: 'ok', text: 'Desktop ligado.' } })
            break
          case 'desktop.stopped':
            set({ lock: state.lock ? { ...state.lock, available: false, holder: null, queue: [], human: false } : state.lock, desktopFrame: null, desktopError: null, notice: { level: 'ok', text: 'Desktop desligado (ocioso).' } })
            break
          case 'desktop.human':
            if (event.human) set({ notice: { level: 'warn', text: event.botName ? `Atividade humana: ${event.botName} pausado.` : 'Você assumiu o controle do desktop.' } })
            break
          case 'desktop.frame':
            set({ desktopFrame: event })
            break
          case 'desktop.error':
            set({ desktopError: event.error })
            break
          case 'desktop.down':
            set({ desktopError: event.reason ?? 'desktop encerrou', lock: null })
            break
          case 'approval.requested':
            if (!state.approvals.some((item) => item.id === event.approval.id)) set({ approvals: [...state.approvals, event.approval] })
            break
          case 'approval.resolved':
            set({ approvals: state.approvals.filter((item) => item.id !== event.id) })
            break
          case 'kill':
            set({ kill: Boolean(event.active), notice: { level: event.active ? 'err' : 'ok', text: event.active ? 'Kill switch ativado: tudo parado.' : 'Bots liberados.' } })
            break
          case 'notice':
            set({ notice: { level: event.level ?? 'ok', text: event.text } })
            break
          case 'audit.updated':
            set({ lastAuditAt: Date.now() })
            break
          default:
            break
        }
      }

      function connect() {
        if (es) return
        try {
          es = new EventSource('/bots-api/events')
          es.onopen = () => {
            set({ connected: true })
            // Reconcilia o estado persistido depois de uma queda/reconexão.
            void load()
          }
          es.onmessage = (message) => {
            try {
              const event = JSON.parse(message.data)
              handleEvent(event)
              if (liveLeader) liveChannel?.postMessage(event)
            } catch {}
          }
          es.onerror = () => {
            set({ connected: false })
            try { es?.close() } catch {}
            es = null
            if (!started) return
            clearTimeout(reconnect)
            reconnect = setTimeout(() => connect(), 1200)
          }
        } catch {
          set({ connected: false })
        }
      }

      function beginLive() {
        if (typeof BroadcastChannel === 'undefined') { connect(); return }
        if (!liveChannel) liveChannel = new BroadcastChannel('dsh-bots-live')
        liveChannel.onmessage = (message) => { try { handleEvent(message.data) } catch {} }
        if (!navigator.locks?.request) { connect(); return }
        navigator.locks.request('dsh-bots-live-leader', { ifAvailable: true }, async (lock) => {
          if (!lock) {
            liveLeader = false
            set({ connected: true })
            clearTimeout(lockRetry)
            lockRetry = setTimeout(() => beginLive(), 3000)
            return
          }
          liveLeader = true
          connect()
          await new Promise((resolve) => window.addEventListener('beforeunload', resolve, { once: true }))
          liveLeader = false
        }).catch(() => { connect() })
      }

      function start() {
        if (started) return
        started = true
        void load()
        beginLive()
        retry = setInterval(() => {
          if (!state.ready || state.error) void load()
        }, 8000)
      }

      function close() {
        if (es) {
          try { es.close() } catch {}
          es = null
        }
        if (retry) {
          clearInterval(retry)
          retry = null
        }
        started = false
        clearTimeout(lockRetry)
        if (liveChannel) { try { liveChannel.close() } catch {} liveChannel = null }
      }

      async function refreshAudit() {
        try {
          const res = await fetch('/bots-api/audit?limit=300', { credentials: 'same-origin', headers: { 'x-bots-client': '1' } })
          const json = await res.json()
          if (res.ok) set({ audit: json.audit ?? [], actions: json.actions ?? [], approvals: json.approvals ?? [] })
        } catch {}
      }

      function applyDesktopFrame(event) { set({ desktopFrame: event }) }
      function applyDesktopLock(event) { set({ lock: event.desktop ?? event }) }
      function applyDesktopError(event) { set({ desktopError: event.error ?? String(event) }) }

      return {
        getSnapshot: () => state,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        start,
        close,
        load,
        connect,
        api,
        refreshAudit,
        applyDesktopFrame,
        applyDesktopLock,
        applyDesktopError,
        clearNotice: () => set({ notice: null })
      }
    }

    function useStore(store) {
      return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
    }

    function StatusChip({ status }) {
      const tone = statusTone(status?.status)
      return h('span', { className: cx('bots-chip', tone) }, h('span', { className: cx('bots-dot', tone) }), status?.label ?? statusLabel(status?.status))
    }

    function StopBotButton({ store, botId, name, compact, disabled }) {
      return h('button', {
        className: cx('bots-btn', 'sm', 'danger', compact && 'stop-inline'),
        disabled: Boolean(disabled),
        title: disabled ? `${name} está ocioso` : `Parar a resposta de ${name}`,
        onClick: (event) => {
          event.stopPropagation()
          store.api(`bots/${botId}/stop`, {}).catch(() => {})
        }
      }, h(IconStop, { size: 12 }), compact ? null : 'Parar')
    }

    function QueueStrip({ state, botId, onSelect }) {
      const [showDone, setShowDone] = useState(false)
      const all = (state.runtime?.jobs ?? []).filter((job) => job.fromBotId === botId || job.toBotId === botId)
      const jobs = all.filter((job) => showDone || !['completed'].includes(job.status))
      if (all.length === 0) return null
      const statusLabel = { running: 'executando', queued: 'na fila', completed: 'concluído', failed: 'falhou', cancelled: 'cancelado', interrupted: 'interrompido' }
      const running = all.filter((job) => job.status === 'running').length
      const queued = all.filter((job) => job.status === 'queued').length
      return h('div', { className: 'bots-queuebar' },
        h(IconNetwork, { size: 13 }), h('b', null, 'Fila'),
        running ? h('span', { className: 'bots-chip warn' }, `${running} executando`) : null,
        queued ? h('span', { className: 'bots-chip' }, `${queued} na fila`) : null,
        h('div', { className: 'bots-spacer' }),
        jobs.slice(-5).map((job) => h('button', { key: job.id, className: cx('bots-chip', job.status === 'completed' ? 'ok' : job.status === 'failed' ? 'err' : 'warn'), title: `${job.id} · ${job.text ?? ''}`, onClick: () => onSelect?.(job) }, `${job.toName?.split(' ')[0] ?? '?'}: ${statusLabel[job.status] ?? job.status}`)),
        all.some((job) => job.status === 'completed') ? h('button', { className: 'bots-linkbtn', onClick: () => setShowDone((value) => !value) }, showDone ? 'ocultar concluídos' : 'ver concluídos') : null
      )
    }

    function Modal({ title, onClose, children, wide }) {
      useEffect(() => {
        const onKey = (event) => { if (event.key === 'Escape') onClose?.() }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [onClose])
      return h('div', { className: 'bots-modal-wrap', onMouseDown: (event) => { if (event.target === event.currentTarget) onClose?.() } },
        h('div', { className: cx('bots-modal', wide && 'wide'), role: 'dialog', 'aria-modal': 'true' },
          h('div', { className: 'bots-modalhead' }, h('h3', null, title), h('button', { className: 'bots-x', onClick: onClose, 'aria-label': 'Fechar' }, '×')),
          children
        )
      )
    }

    function ConfirmModal({ title, text, confirmLabel, danger, onConfirm, onClose }) {
      return h(Modal, { title, onClose },
        h('p', { style: { margin: '0 0 14px', fontSize: 13 } }, text),
        h('div', { className: 'bots-row', style: { justifyContent: 'flex-end' } },
          h('button', { className: 'bots-btn', onClick: onClose }, 'Cancelar'),
          h('button', { className: cx('bots-btn', danger ? 'danger' : 'primary'), onClick: () => { onConfirm(); onClose() } }, confirmLabel ?? 'Confirmar')
        )
      )
    }

    function downloadHref(url) {
      if (!url) return null
      if (/^(blob:|data:)/u.test(url)) return url
      return /(?:^|[?&])download=1(?:&|$)/u.test(url) ? url : `${url}${url.includes('?') ? '&' : '?'}download=1`
    }

    function inlineHref(url) {
      if (!url) return null
      return url.replace(/([?&])download=1(?=&|$)/u, '$1').replace(/[?&]$/u, '')
    }

    function triggerTextDownload(name, text) {
      const blob = new Blob([text ?? ''], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = String(name || 'mensagem.txt').replace(/[\\/:*?"<>|\r\n]/gu, '-')
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    }

    function FilePreviewModal({ item, onClose }) {
      const [text, setText] = useState(item?.text ?? null)
      const [error, setError] = useState(null)
      const sourceUrl = inlineHref(item?.url)
      useEffect(() => {
        setText(item?.text ?? null)
        setError(null)
        if (!item || item.text != null || item.kind !== 'text' || !sourceUrl) return
        let cancelled = false
        fetch(sourceUrl)
          .then((response) => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.text() })
          .then((value) => { if (!cancelled) setText(value) })
          .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause)) })
        return () => { cancelled = true }
      }, [item, sourceUrl])
      if (!item) return null
      const isImage = item.kind === 'image'
      const isText = item.kind === 'text' || item.text != null
      const media = String(item.mediaType ?? '')
      const name = String(item.name ?? '')
      const isPdf = /pdf/iu.test(media) || /\.pdf$/iu.test(name)
      const isAudio = /^audio\//iu.test(media) || /\.(mp3|wav|ogg|m4a|aac|flac|opus)$/iu.test(name)
      const isVideo = /^video\//iu.test(media) || /\.(mp4|webm|mov|mkv)$/iu.test(name)
      const href = downloadHref(item.url)
      return h(Modal, { title: item.name ?? 'Arquivo', onClose, wide: true },
        h('div', { className: 'bots-previewmeta' }, h('span', null, item.author ? `${item.author} · ` : ''), h('span', { className: 'bots-hint' }, `${item.kind === 'image' ? 'Imagem' : isText ? 'Texto' : 'Arquivo'}${item.size ? ` · ${Math.max(1, Math.round(item.size / 1024))} KB` : ''}`)),
        isImage && sourceUrl ? h('div', { className: 'bots-previewimage' }, h('img', { src: sourceUrl, alt: item.name ?? '' })) : isPdf && sourceUrl ? h('iframe', { className: 'bots-previewpdf', src: sourceUrl, title: name || 'PDF' }) : isAudio && sourceUrl ? h('div', { className: 'bots-previewaudio' }, h('audio', { controls: true, src: sourceUrl }), h('span', { className: 'bots-hint' }, 'Áudio — use o player acima ou baixe o arquivo.')) : isVideo && sourceUrl ? h('div', { className: 'bots-previewvideo' }, h('video', { controls: true, src: sourceUrl, style: { maxWidth: '100%', maxHeight: '65vh', borderRadius: 8 } }), h('span', { className: 'bots-hint' }, 'Vídeo — use o player acima ou baixe o arquivo.')) : isText ? h('pre', { className: 'bots-previewtext' }, error ? `Erro ao abrir: ${error}` : text ?? 'Carregando…') : h('div', { className: 'bots-previewempty' }, h(IconFile, { size: 34 }), h('b', null, item.name ?? 'Arquivo'), h('span', { className: 'bots-hint' }, 'Pré-visualização não disponível para este tipo. Baixe para abrir no aplicativo.'))
        , h('div', { className: 'bots-previewfoot' },
          href ? h('a', { className: 'bots-libdownload', href, download: item.name ?? 'arquivo', onClick: (event) => event.stopPropagation() }, h(IconDown, { size: 13 }), 'Baixar') : h('button', { className: 'bots-libdownload', onClick: () => triggerTextDownload(item.name, text ?? item.text ?? '') }, h(IconDown, { size: 13 }), 'Baixar')
        )
      )
    }

    function Toast({ notice, onClose }) {
      useEffect(() => {
        if (!notice) return
        const timer = setTimeout(onClose, 4500)
        return () => clearTimeout(timer)
      }, [notice, onClose])
      if (!notice) return null
      return h('div', { className: cx('bots-toast', notice.level === 'warn' ? 'warn' : notice.level === 'err' ? 'err' : '') },
        h('span', null, notice.text),
        h('button', { className: 'bots-x', style: { color: '#fff' }, onClick: onClose }, '×')
      )
    }

    function ApprovalMessage({ approval, onResolve }) {
      const [busy, setBusy] = useState(false)
      const raw = typeof approval.args === 'string' ? approval.args : JSON.stringify(approval.args, null, 2)
      const args = String(raw ?? '').slice(0, 900)
      function resolve(approve) {
        setBusy(true)
        onResolve?.(approval.id, approve)
        setTimeout(() => setBusy(false), 1200)
      }
      return h('div', { className: 'bots-msg approval' },
        h('div', { className: 'bots-approvalmsg' },
          h('div', { className: 'bots-approvalhead' }, h('span', { className: 'bots-approvaldot' }), h('b', null, 'Aprovação necessária'), h('span', { className: 'bots-hint' }, `${approval.botName ?? 'bot'} · ${new Date(approval.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`)),
          h('div', { className: 'bots-approvalbody' }, h('div', null, h('b', null, approval.botName ?? 'Bot'), ' quer executar ', h('code', null, approval.tool), approval.reason ? ` · ${approval.reason}` : '')),
          args ? h('pre', { className: 'bots-approvalargs' }, args) : null,
          h('div', { className: 'bots-approvalactions' },
            h('button', { className: 'bots-btn sm primary', disabled: busy, onClick: () => resolve(true) }, h(IconCheck, { size: 12 }), 'Aprovar'),
            h('button', { className: 'bots-btn sm danger', disabled: busy, onClick: () => resolve(false) }, h(IconX, { size: 12 }), 'Negar')
          )
        )
      )
    }

    function InterbotCard({ group, status, onOpen }) {
      const record = group.latest
      const active = !record.reply && ['thinking', 'using_computer', 'waiting_computer'].includes(status?.status)
      const badge = record.reply ? 'respondeu' : active ? 'executando' : 'enviado'
      return h('div', { className: 'bots-interbotmsg', role: 'button', tabIndex: 0, onClick: onOpen, onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen?.() } }, title: 'Abrir conversa entre os bots' },
        h('div', { className: 'bots-interbothead' },
          h(IconNetwork, { size: 13 }),
          h('b', null, record.fromName),
          h('span', { className: 'bots-interbotarrow' }, '→'),
          h('b', null, record.toName),
          group.records.length > 1 ? h('span', { className: 'bots-interbotcount' }, `${group.records.length} msgs`) : null,
          h('span', { className: cx('bots-interbotbadge', active && 'active', record.reply && 'done') }, badge),
          h('span', { className: 'bots-hint' }, clock(record.createdAt))
        ),
        h('div', { className: 'bots-interbottext' }, String(record.text ?? '').replace(/\s+/gu, ' ').slice(0, 240)),
        active ? h('div', { className: 'bots-interbotactivity' }, activityText(status)) : null
      )
    }

    function InterbotModal({ group, onClose }) {
      const pair = group.records.slice().sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
      return h('div', { className: 'bots-chatmodal' },
        h('div', { className: 'bots-chatmodalbackdrop', onClick: onClose }),
        h('div', { className: 'bots-chatmodalpanel' },
          h('div', { className: 'bots-chatmodalhead' },
            h('div', null, h('b', null, `${pair[0]?.fromName ?? ''} ↔ ${pair[0]?.toName ?? ''}`), h('div', { className: 'bots-hint' }, `${pair.length} mensagens entre os bots`)),
            h('button', { className: 'bots-x', onClick: onClose, 'aria-label': 'Fechar conversa' }, '×')
          ),
          h('div', { className: 'bots-interbotthread' }, pair.map((item) => h('div', { key: item.id, className: cx('bots-interbotitem', item.reply && 'reply') },
            h('div', { className: 'bots-interbotitemhead' }, h('b', null, item.fromName), h('span', null, ' → '), h('b', null, item.toName), h('span', { className: 'bots-hint' }, ` · ${clock(item.createdAt)}`)),
            h('div', { className: 'bots-interbotitembody' }, renderRich(item.text))
          )))
        )
      )
    }

    function MessageBubble({ message, botName, onReply, onOpenArtifact, onTrace, onEdit, onResend, onRetry, retryDisabled, recent, onContinue }) {
      const isMe = message.author.type === 'human'
      const isSystem = message.author.type === 'system'
      const name = isSystem ? 'Sistema' : isMe ? 'Você' : (botName ?? message.author.name)
      const reply = message.replyTo
      const trace = message.meta?.trace
      const isError = isSystem || message.meta?.error || /^erro(?: ao responder)?/iu.test(String(message.text ?? ''))
      const showFooter = !isSystem || isError
      const [copied, setCopied] = useState(false)
      const [preview, setPreview] = useState(null)
      const [details, setDetails] = useState(false)
      const [showAll, setShowAll] = useState(false)
      const rawText = String(message.text ?? '')
      const text = cleanDisplayText(rawText)
      const long = text.length > 1100 && !showAll
      const shownText = long ? `${text.slice(0, 1000).trimEnd()}…` : text
      const truncated = Boolean(message.meta?.truncated) || rawText.length >= 12000
      function copyMessage() {
        const text = String(message.text ?? '')
        const done = () => { setCopied(true); setTimeout(() => setCopied(false), 1400) }
        const fallback = () => {
          try {
            const area = document.createElement('textarea')
            area.value = text
            area.style.position = 'fixed'
            area.style.opacity = '0'
            document.body.appendChild(area)
            area.select()
            document.execCommand('copy')
            area.remove()
            done()
          } catch {}
        }
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(fallback)
        else fallback()
      }
      if (!isMe && !isSystem && isAckMessage(rawText)) return null
      return h('div', { className: cx('bots-msg', isMe && 'me', isMe && recent && 'recent', isSystem && 'system') },
        !isMe && !isSystem ? h(Avatar, { value: message.author.avatar, name, size: 28 }) : null,
        h('div', { className: 'bots-bubble', onDoubleClick: () => onReply?.(message) },
          !isMe && !isSystem ? h('div', { className: 'bots-msgauthor' }, h('b', null, name), h('span', null, clock(message.createdAt))) : null,
          reply ? h('div', { className: 'bots-reply' }, h('b', null, reply.author?.name ?? 'Mensagem'), h('div', null, String(reply.text ?? '').slice(0, 220))) : null,
          h('div', { className: 'bots-msgtext bots-rich' }, renderRich(shownText)),
          long ? h('button', { className: 'bots-btn sm', style: { marginTop: 6 }, onClick: () => setShowAll(true) }, 'Ver tudo') : null,
          truncated ? h('div', { className: 'bots-truncated' }, h(IconFile, { size: 12 }), `Mensagem truncada (${rawText.length} caracteres)`, h('button', { className: 'bots-linkbtn', onClick: () => onContinue?.() }, 'Continuar')) : null,
          Array.isArray(message.attachments) && message.attachments.length > 0 ? h('div', { className: 'bots-attach' },
            message.attachments.filter((item) => item.url).map((item) => {
              const name = item.name ?? item.artifact ?? 'arquivo'
              const mediaType = String(item.mediaType ?? '')
              const image = item.kind === 'image' || item.kind === 'screenshot' || mediaType.startsWith('image/')
              const textFile = !image && (mediaType.startsWith('text/') || /\.(txt|md|csv|json|log|xml|ya?ml)$/iu.test(name))
              const previewItem = { name, url: item.url, kind: image ? 'image' : textFile ? 'text' : 'file', mediaType, size: item.size, author: message.author?.name, createdAt: message.createdAt }
              if (image) return h('img', {
                key: item.artifact ?? item.id ?? item.url,
                src: item.url,
                alt: name,
                onError: (e) => { e.currentTarget.style.display = 'none' },
                onClick: () => setPreview(previewItem)
              })
              const ext = (/\.([a-z0-9]{2,6})$/iu.exec(name)?.[1] ?? '').toUpperCase()
              const mediaLabel = /pdf/iu.test(mediaType) || ext === 'PDF' ? 'PDF' : /^audio\//iu.test(mediaType) ? 'Áudio' : /^video\//iu.test(mediaType) || ['MP4','WEBM','MOV','MKV'].includes(ext) ? 'Vídeo' : /^text\//iu.test(mediaType) || ['TXT','MD','CSV','JSON','LOG'].includes(ext) ? 'Texto' : ext || 'Arquivo'
              if (mediaType.startsWith('video/') || ['MP4','WEBM','MOV','MKV'].includes(ext)) return h('div', { key: item.id ?? item.url, className: 'bots-videoinline' },
                h('video', { controls: true, preload: 'metadata', src: item.url }),
                h('button', { className: 'bots-linkbtn', onClick: () => setPreview(previewItem) }, 'Abrir / baixar')
              )
              return h('button', { key: item.id ?? item.url, className: 'bots-filecard', onClick: () => setPreview(previewItem), title: `Abrir ${name}` },
                h('span', { className: 'bots-filecardicon' }, h(IconFile, { size: 18 })),
                h('span', { className: 'bots-filecardtext' }, h('b', { title: name }, name), h('small', null, `${mediaLabel}${item.size ? ` · ${formatBytes(item.size)}` : ''}`))
              )
            })
          ) : null,
          showFooter ? h('div', { className: 'bots-msgfoot' },
            h('div', { className: 'bots-msgactions' },
              h('button', { className: 'bots-msgaction', title: copied ? 'Copiado' : 'Copiar mensagem', 'aria-label': 'Copiar mensagem', onClick: copyMessage }, copied ? h(IconCheck, { size: 14 }) : h(IconCopy, { size: 14 })),
              h('button', { className: 'bots-msgaction', title: 'Detalhes técnicos', 'aria-label': 'Detalhes técnicos', onClick: () => setDetails(true) }, '⋯'),
              !isMe && !isSystem ? h('button', { className: 'bots-msgaction', title: 'Responder a esta mensagem', 'aria-label': 'Responder a esta mensagem', onClick: () => onReply?.(message) }, h(IconReply, { size: 14 })) : null,
              isMe ? h('button', { className: 'bots-msgaction', title: 'Editar mensagem', 'aria-label': 'Editar mensagem', onClick: () => onEdit?.(message) }, h(IconEdit, { size: 14 })) : null,
              isMe ? h('button', { className: 'bots-msgaction', title: 'Reenviar mensagem', 'aria-label': 'Reenviar mensagem', onClick: () => onResend?.(message) }, h(IconReload, { size: 14 })) : null,
              !isMe && onRetry ? h('button', { className: 'bots-msgaction retry', title: 'Tentar novamente', 'aria-label': 'Tentar novamente', disabled: retryDisabled, onClick: () => onRetry?.(message) }, h(IconReload, { size: 14 })) : null,
              trace ? h('button', { className: 'bots-tracebtn', title: `Rastreamento · ${trace.toolCalls || trace.llmCalls || 0} etapas · ${formatDuration(trace.durationMs)}`, 'aria-label': 'Abrir rastreamento', onClick: () => onTrace?.(message) }, h(IconTrace, { size: 14 })) : null
            ),
            isMe ? h('span', { className: 'bots-usertime' }, clock(message.createdAt)) : trace ? h('span', { className: 'bots-msgtime', title: 'Tempo de resposta' }, h(IconClock, { size: 11 }), formatDuration(trace.durationMs)) : null
          ) : null
        ),
        preview ? h(FilePreviewModal, { item: preview, onClose: () => setPreview(null) }) : null,
        details ? h(Modal, { title: 'Detalhes da mensagem', onClose: () => setDetails(false), wide: true },
          h('pre', { className: 'bots-mono', style: { whiteSpace: 'pre-wrap', maxHeight: 520, overflow: 'auto' } }, rawText),
          h('button', { className: 'bots-btn sm primary', onClick: () => { navigator.clipboard?.writeText(rawText); setDetails(false) } }, 'Copiar texto')
        ) : null
      )
    }

    function TraceModal({ message, onClose }) {
      const trace = message?.meta?.trace
      if (!trace) return null
      const total = Math.max(1, Number(trace.durationMs) || 1)
      const steps = Array.isArray(trace.steps) ? trace.steps : []
      const maxStep = Math.max(1, ...steps.map((step) => Number(step.durationMs) || 0))
      const metrics = [
        ['Duração', formatDuration(trace.durationMs)],
        ['Tokens', formatTokens(trace.usage?.totalTokens ?? trace.contextTokens ?? 0)],
        ['Chamadas LLM', String(trace.llmCalls ?? 0)],
        ['Ferramentas', String(trace.toolCalls ?? 0)],
        ['Erros', String(trace.errors ?? 0)]
      ]
      return h(Modal, { title: 'Rastreamento', onClose, wide: true },
        h('div', { className: 'bots-tracemeta' }, h('div', null, h('b', null, message.author?.name ?? 'bot'), h('span', { className: 'bots-hint' }, ` · ${clock(message.createdAt)}`))),
        h('div', { className: 'bots-tracemetrics' }, metrics.map(([label, value]) => h('div', { key: label, className: 'bots-tracemetric' }, h('span', { className: 'bots-hint' }, label), h('b', null, value)))),
        h('div', { className: 'bots-tracetimeline' },
          steps.length === 0 ? h('div', { className: 'bots-hint' }, 'Sem passos registrados.') : steps.map((step, index) => {
            const start = Math.max(0, Math.min(100, (Number(step.startOffsetMs) || 0) / total * 100))
            const width = Math.max(1.2, Math.min(100 - start, (Number(step.durationMs) || 1) / total * 100))
            const slowest = (Number(step.durationMs) || 0) >= maxStep && step.type === 'tool' && step.durationMs > 500
            return h('div', { key: `${step.type}-${index}-${step.startOffsetMs}`, className: 'bots-tracestep' },
              h('div', { className: 'bots-tracelabel' },
                h('span', { className: cx('bots-traceicon', step.type, step.status) }, step.type === 'tool' ? h(IconBot, { size: 12 }) : h(IconTrace, { size: 12 })),
                h('span', { className: 'bots-tracetext' }, h('b', null, step.label || step.type), step.detail ? h('small', null, step.detail) : null),
                h('span', { className: 'bots-hint' }, formatDuration(step.durationMs))
              ),
              h('div', { className: 'bots-tracetrack' },
                h('div', { className: cx('bots-tracebar', step.type, step.status), style: { left: `${start}%`, width: `${width}%` } }),
                slowest ? h('span', { className: 'bots-slow' }, 'Mais lento') : null
              )
            )
          })
        ),
        h('div', { className: 'bots-tracelegend' },
          h('span', null, h('i', { className: 'model' }), 'modelo'),
          h('span', null, h('i', { className: 'tool' }), 'ferramenta'),
          h('span', null, h('i', { className: 'error' }), 'erro')
        )
      )
    }

    function ChatComposer({ placeholder, onSend, disabled, reply, onCancelReply, mentionOptions, onUpload, quick, permission, draft, droppedFiles, onStop, running }) {
      const [text, setText] = useState('')
      const [attachments, setAttachments] = useState([])
      const [pendingUploads, setPendingUploads] = useState([])
      const [uploading, setUploading] = useState(false)
      const [fileError, setFileError] = useState(null)
      const [plusOpen, setPlusOpen] = useState(false)
      const [permissionOpen, setPermissionOpen] = useState(false)
      const [permissionPassword, setPermissionPassword] = useState('')
      const [mentionIndex, setMentionIndex] = useState(0)
      const [mentionDismissed, setMentionDismissed] = useState(false)
      const ref = useRef(null)
      const boxRef = useRef(null)
      const mentionRef = useRef(null)
      const fileRef = useRef(null)
      useEffect(() => {
        if (reply && ref.current) ref.current.focus()
      }, [reply])
      useEffect(() => {
        const el = boxRef.current
        if (!el) return
        const root = el.closest('.bots-root')
        const sync = () => root?.style.setProperty('--bots-composer-h', `${Math.ceil(el.getBoundingClientRect().height)}px`)
        sync()
        if (typeof ResizeObserver === 'undefined') {
          window.addEventListener('resize', sync)
          return () => window.removeEventListener('resize', sync)
        }
        const observer = new ResizeObserver(sync)
        observer.observe(el)
        return () => observer.disconnect()
      }, [])
      const mentionOptionsList = (mentionOptions ?? []).map((item) => typeof item === 'string' ? { name: item } : item)
      const mentionMatch = /(?:^|\s)@([\p{L}\p{N}_-]*)$/u.exec(text)
      const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null
      const suggestions = mentionQuery === null || mentionOptionsList.length === 0 || mentionDismissed
        ? []
        : mentionOptionsList.filter((option) => option.name.toLowerCase().startsWith(mentionQuery)).slice(0, 8)
      useEffect(() => {
        setMentionIndex(0)
      }, [mentionQuery, suggestions.length])
      useEffect(() => {
        setMentionDismissed(false)
      }, [mentionQuery])
      useEffect(() => {
        if (!draft?.nonce) return
        setText(String(draft.text ?? ''))
        setAttachments([])
        setMentionDismissed(false)
        requestAnimationFrame(() => ref.current?.focus())
      }, [draft?.nonce])
      useEffect(() => {
        if (!droppedFiles?.nonce || !droppedFiles.files?.length) return
        void uploadFiles(droppedFiles.files)
        requestAnimationFrame(() => ref.current?.focus())
      }, [droppedFiles?.nonce])
      useEffect(() => {
        const el = ref.current
        if (!el) return
        el.style.height = 'auto'
        const next = Math.min(160, Math.max(38, el.scrollHeight))
        el.style.height = `${next}px`
        el.style.overflowY = el.scrollHeight > 160 ? 'auto' : 'hidden'
      }, [text])
      useEffect(() => {
        function onGlobalKeyDown(event) {
          if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
          if (event.key.length !== 1) return
          const active = document.activeElement
          if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable)) return
          if (document.querySelector('.bots-modal-wrap')) return
          if (disabled) return
          event.preventDefault()
          setText((current) => `${current}${event.key}`)
          setMentionDismissed(false)
          requestAnimationFrame(() => ref.current?.focus())
        }
        window.addEventListener('keydown', onGlobalKeyDown, true)
        return () => window.removeEventListener('keydown', onGlobalKeyDown, true)
      }, [disabled])
      useEffect(() => {
        if (suggestions.length === 0) return
        function onMentionOutside(event) {
          if (mentionRef.current?.contains(event.target)) return
          setMentionDismissed(true)
        }
        document.addEventListener('pointerdown', onMentionOutside, true)
        return () => document.removeEventListener('pointerdown', onMentionOutside, true)
      }, [suggestions.length])
      useEffect(() => {
        function onPointerDown(event) {
          if (boxRef.current?.contains(event.target)) return
          setPlusOpen(false)
          setPermissionOpen(false)
          setPermissionPassword('')
          setMentionDismissed(true)
        }
        function onKeyDown(event) {
          if (event.key !== 'Escape') return
          setPlusOpen(false)
          setPermissionOpen(false)
          setPermissionPassword('')
          setMentionDismissed(true)
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [])
      function insertMention(name) {
        const value = text
        const match = /(?:^|\s)@([\p{L}\p{N}_-]*)$/u.exec(value)
        if (match) {
          const start = match.index + (match[0].startsWith(' ') ? 1 : 0)
          setText(`${value.slice(0, start)}@${name} `)
        } else {
          setText(`${value}${value && !value.endsWith(' ') ? ' ' : ''}@${name} `)
        }
        requestAnimationFrame(() => ref.current?.focus())
      }
      function formatSize(bytes) {
        if (!bytes) return ''
        if (bytes < 1024) return `${bytes} B`
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      }
      function updatePending(id, patch) {
        setPendingUploads((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item))
      }
      function readFileWithProgress(file, onProgress) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onprogress = (event) => {
            if (event.lengthComputable && event.total > 0) onProgress((event.loaded / event.total) * 100)
          }
          reader.onload = () => resolve(String(reader.result ?? ''))
          reader.onerror = () => reject(new Error(`não consegui ler ${file.name}`))
          reader.readAsDataURL(file)
        })
      }
      function uploadWithProgress(payload, onProgress) {
        return new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest()
          xhr.open('POST', '/bots-api/uploads')
          xhr.withCredentials = true
          xhr.setRequestHeader('content-type', 'application/json')
          xhr.setRequestHeader('x-bots-client', '1')
          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && event.total > 0) onProgress((event.loaded / event.total) * 100)
          }
          xhr.onerror = () => reject(new Error('falha de rede no upload'))
          xhr.onload = () => {
            let json = {}
            try { json = JSON.parse(xhr.responseText || '{}') } catch {}
            if (xhr.status < 200 || xhr.status >= 300 || json.ok === false) {
              reject(new Error(json.error || `HTTP ${xhr.status}`))
              return
            }
            resolve(json)
          }
          xhr.send(JSON.stringify(payload))
        })
      }
      async function uploadFiles(fileList) {
        const files = Array.from(fileList ?? []).slice(0, 5)
        if (files.length === 0) return
        const jobs = files.map((file, index) => ({
          id: `upload-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          size: file.size,
          progress: 0,
          startedAt: Date.now()
        }))
        setPendingUploads((current) => [...current, ...jobs])
        setUploading(true)
        setFileError(null)
        try {
          for (let index = 0; index < files.length; index += 1) {
            const file = files[index]
            const job = jobs[index]
            if (!onUpload) {
              updatePending(job.id, { progress: 0 })
              setFileError('upload indisponível')
              setPendingUploads((current) => current.filter((item) => item.id !== job.id))
              continue
            }
            if (file.size > 10 * 1024 * 1024) {
              setFileError(`${file.name}: maior que 10 MB`)
              setPendingUploads((current) => current.filter((item) => item.id !== job.id))
              continue
            }
            try {
              const data = await readFileWithProgress(file, (percent) => {
                updatePending(job.id, { progress: Math.round(Math.min(30, percent * 0.30)) })
              })
              const result = await uploadWithProgress(
                { name: file.name, mediaType: file.type || 'application/octet-stream', data },
                (percent) => updatePending(job.id, { progress: Math.round(30 + Math.min(62, percent * 0.62)) })
              )
              // Keep the loading state on screen long enough to be percebido,
              // even when a small file uploads instantly.
              const elapsed = Date.now() - job.startedAt
              if (elapsed < 650) await new Promise((resolve) => setTimeout(resolve, 650 - elapsed))
              updatePending(job.id, { progress: 100 })
              await new Promise((resolve) => setTimeout(resolve, 260))
              setAttachments((current) => [...current, result.upload])
              setPendingUploads((current) => current.filter((item) => item.id !== job.id))
            } catch (error) {
              setFileError(error instanceof Error ? error.message : String(error))
              setPendingUploads((current) => current.filter((item) => item.id !== job.id))
            }
          }
        } finally {
          setUploading(false)
          if (fileRef.current) fileRef.current.value = ''
        }
      }
      function removeAttachment(id) {
        setAttachments((current) => current.filter((item) => item.id !== id))
      }
      function send() {
        const value = text.trim()
        if ((!value && attachments.length === 0) || disabled || uploading) return
        onSend(value, reply, attachments)
        setText('')
        setAttachments([])
      }
      const modelOptions = (quick?.models ?? []).length === 0
        ? [[quick?.provider ?? 'deepseek-official', quick?.model ?? 'deepseek-flash', quick?.model ?? 'deepseek-flash']]
        : (quick.models ?? []).flatMap((group) => group.models.map((model) => [group.id, model.id, model.name]))
      const effortLabel = { low: 'Baixo', medium: 'Médio', high: 'Alto' }
      const hasActions = Boolean(quick || onUpload || (mentionOptions?.length ?? 0) > 0 || permission)
      return h('div', { className: 'bots-composer', ref: boxRef },
        hasActions && plusOpen ? h('div', { className: 'bots-plusbackdrop', onClick: () => setPlusOpen(false) }) : null,
        hasActions && plusOpen ? h('div', { className: 'bots-plusmenu' },
          h('div', { className: 'bots-plusmenuhead' },
            h('div', null, h('b', null, quick ? 'Ações e ajustes' : 'Ações'), h('div', { className: 'bots-hint' }, quick ? `${quick.name ?? 'bot'} · ${quick.model ?? ''}` : 'anexos, menções e permissões')),
            h('button', { className: 'bots-x', onClick: () => setPlusOpen(false) }, '×')
          ),
          h('div', { className: 'bots-plusmenusec' },
            h('div', { className: 'bots-label' }, 'Ações'),
            onUpload ? h('button', { className: 'bots-plusaction', onClick: () => { setPlusOpen(false); fileRef.current?.click() } }, h(IconPaperclip, { size: 15 }), h('span', null, 'Anexar arquivo')) : null,
            (mentionOptions?.length ?? 0) > 0 ? h('button', { className: 'bots-plusaction', onClick: () => { setPlusOpen(false); setText(`${text}${text && !text.endsWith(' ') ? ' ' : ''}@`); setMentionDismissed(false); requestAnimationFrame(() => ref.current?.focus()) } }, h('span', { className: 'bots-plusactionat' }, '@'), h('span', null, 'Mencionar bot')) : null,
            permission ? h('button', { className: 'bots-plusaction', onClick: () => { setPlusOpen(false); setPermissionOpen(true) } }, h(IconShield, { size: 15 }), h('span', null, `Permissões · ${permission.level === 'root' ? 'root' : permission.level === 'read' ? 'ler' : 'l/e'}`)) : null
          ),
          quick ? h(React.Fragment, null,
          h('div', { className: 'bots-plusmenusec' },
            h('div', { className: 'bots-label' }, 'Modelo'),
            h('select', { className: 'bots-select', value: `${quick.provider}|${quick.model}`, onChange: (event) => { const [provider, model] = event.target.value.split('|'); quick.onSave({ model: { ...quick.modelConfig, provider, model } }) } },
              modelOptions.map(([provider, model, name]) => h('option', { key: `${provider}|${model}`, value: `${provider}|${model}` }, name))
            )
          ),
          h('div', { className: 'bots-plusmenusec' },
            h('div', { className: 'bots-label' }, 'Esforço de raciocínio'),
            h('div', { className: 'bots-seg' }, ['low', 'medium', 'high'].map((level) => h('button', { key: level, className: cx('bots-segbtn', (quick.reasoningEffort ?? 'low') === level && 'active'), onClick: () => quick.onSave({ model: { ...quick.modelConfig, reasoningEffort: level } }) }, effortLabel[level] || level)))
          ),
          h('div', { className: 'bots-plusmenusec' },
            h('div', { className: 'bots-label' }, 'Acessos'),
            h('div', { className: 'bots-pluscheck' }, h('span', null, 'Aprovações', h('small', null, permission?.level === 'root' ? 'desativadas pelo nível root' : 'ativas; use Root para desativar'))),
            h('label', { className: 'bots-pluscheck' }, h('input', { type: 'checkbox', checked: quick.computerUse !== false, onChange: (event) => quick.onSave({ computerUse: event.target.checked }) }), h('span', null, 'Computador', h('small', null, 'Mouse, teclado e tela X11'))),
            h('label', { className: 'bots-pluscheck' }, h('input', { type: 'checkbox', checked: quick.canManage === true, onChange: (event) => quick.onSave({ canManage: event.target.checked }) }), h('span', null, 'Gestor', h('small', null, 'Pode criar e gerenciar outros bots'))),
            permission?.level !== 'root' && quick.accessMode === 'full' ? h('div', { className: 'bots-pluswarn' }, 'Acesso total antigo não pula mais aprovações: selecione Root para isso.') : null
          ),
          quick.onOpenConfig ? h('button', { className: 'bots-plusconfig', onClick: () => { setPlusOpen(false); quick.onOpenConfig() } }, 'Abrir configuração completa') : null
          ) : null
        ) : null,
        permission && permissionOpen ? h('div', { className: 'bots-plusbackdrop', onClick: () => { setPermissionOpen(false); setPermissionPassword('') } }) : null,
        permission && permissionOpen ? h('div', { className: 'bots-permmenu' },
          h('div', { className: 'bots-plusmenuhead' },
            h('div', null, h('b', null, 'Permissões do bot'), h('div', { className: 'bots-hint' }, `nível atual: ${permission.level === 'read' ? 'somente leitura' : permission.level === 'root' ? 'root' : 'leitura/escrita'}`)),
            h('button', { className: 'bots-x', onClick: () => { setPermissionOpen(false); setPermissionPassword('') } }, '×')
          ),
          [['read', 'Somente leitura', 'Ver arquivos; sem escrita, bash ou controle do desktop.'], ['write', 'Leitura e escrita', 'Usuário normal; pode ler e alterar arquivos, sem root.'], ['root', 'Root', 'Permite sudo/root. Exige validação da senha sudo.']].map(([level, label, desc]) => h('button', { key: level, className: cx('bots-permoption', permission.level === level && 'active'), disabled: permission.busy, onClick: async () => { const result = await permission.onSelect(level); if (level !== 'root' || result?.ok) setPermissionOpen(false) } },
            h(IconShield, { size: 15 }),
            h('span', null, h('b', null, label), h('small', null, desc)),
            permission.level === level ? h(IconCheck, { size: 14 }) : null
          )),
          permission.error ? h('div', { className: 'bots-pluswarn' }, permission.error) : null,
          permission.needsPassword ? h('div', { className: 'bots-permpass' },
            h('div', { className: 'bots-label' }, 'Senha sudo para liberar root'),
            h('input', { className: 'bots-input', type: 'password', value: permissionPassword, autoComplete: 'current-password', onChange: (event) => setPermissionPassword(event.target.value), placeholder: 'senha do usuário' }),
            h('button', { className: 'bots-btn sm primary', disabled: permission.busy || !permissionPassword, onClick: () => { permission.onPassword(permissionPassword); setPermissionPassword('') } }, permission.busy ? 'Validando…' : 'Liberar root')
          ) : null,
          h('div', { className: 'bots-hint', style: { marginTop: 8 } }, 'A senha é usada somente para validar o sudo local. Não é salva nem auditada.')
        ) : null,
        pendingUploads.length > 0 || attachments.length > 0 ? h('div', { className: 'bots-composer-files' },
          pendingUploads.map((item) => h('span', { key: item.id, className: 'bots-filechip uploading' },
            h(IconUpload, { size: 14 }),
            h('span', { className: 'bots-filechipname' }, item.name, h('small', null, formatSize(item.size))),
            h('span', { className: 'bots-uploadpct' }, `${item.progress}%`),
            h('span', { className: 'bots-uploadbar' }, h('i', { style: { width: `${item.progress}%` } }))
          )),
          attachments.map((item) => h('span', { key: item.id, className: 'bots-filechip' },
            item.kind === 'image' && item.url ? h('img', { src: item.url, alt: item.name }) : h(IconFile, { size: 14 }),
            h('span', { className: 'bots-filechipname' }, item.name, h('small', null, formatSize(item.size))),
            h('button', { className: 'bots-x', title: 'Remover anexo', onClick: () => removeAttachment(item.id) }, '×')
          ))
        ) : null,
        suggestions.length > 0 ? h('div', { className: 'bots-mention-pop', ref: mentionRef, onMouseDown: (event) => event.preventDefault() },
          h('div', { className: 'bots-mention-pophead' }, h('span', null, 'Mencionar bot'), h('span', null, '↑↓ navegar · Enter escolher · Esc fechar')),
          h('div', { className: 'bots-mention-list' },
            suggestions.map((option, index) => h('button', {
              key: option.name,
              className: cx('bots-mention-item', index === mentionIndex && 'active'),
              onMouseDown: (event) => event.preventDefault(),
              onClick: () => insertMention(option.name),
              onMouseEnter: () => setMentionIndex(index)
            },
              h(Avatar, { value: option.avatar, name: option.name, size: 26 }),
              h('span', { className: 'bots-mention-main' }, h('b', null, `@${option.name}`), option.description ? h('small', null, option.description) : null),
              option.canManage ? h('span', { className: 'bots-chip busy' }, 'gestor') : null
            ))
          )
        ) : null,
        reply ? h('div', { className: 'bots-reply', style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h('div', { style: { flex: 1, minWidth: 0 } }, h('b', null, reply.author?.name ?? 'Você'), h('div', null, String(reply.text ?? '').slice(0, 180))),
          h('button', { className: 'bots-x', onClick: onCancelReply }, '×')
        ) : null,
        fileError ? h('div', { className: 'bots-hint', style: { color: '#fca5a5', marginBottom: 4 } }, fileError) : null,
        h('div', { className: 'bots-inputshell' },
          hasActions ? h('button', { className: cx('bots-iconbtn', plusOpen && 'active'), title: 'Ações e ajustes', onClick: () => setPlusOpen(!plusOpen) }, h(IconPlus, { size: 18 })) : null,
          h('input', { ref: fileRef, type: 'file', multiple: true, style: { display: 'none' }, onChange: (event) => void uploadFiles(event.target.files) }),
          h('textarea', {
            ref,
            className: 'bots-textarea bots-textarea-grow',
            placeholder,
            value: text,
            rows: 1,
            onChange: (event) => { setText(event.target.value); setMentionDismissed(false) },
            onPaste: (event) => {
              const items = Array.from(event.clipboardData?.items ?? [])
              const files = items
                .filter((item) => item.kind === 'file' && String(item.type || '').startsWith('image/'))
                .map((item) => item.getAsFile())
                .filter(Boolean)
              if (files.length === 0) return
              const hasText = items.some((item) => item.kind === 'string' && item.type === 'text/plain')
              // Se houver texto junto, deixa o texto entrar também; a imagem é
              // adicionada como anexo pelo mesmo pipeline do drag-and-drop.
              if (!hasText) event.preventDefault()
              void uploadFiles(files)
            },
            onKeyDown: (event) => {
              if (suggestions.length > 0) {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setMentionIndex((current) => (current + 1) % suggestions.length)
                  return
                }
                if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  setMentionIndex((current) => (current - 1 + suggestions.length) % suggestions.length)
                  return
                }
                if (event.key === 'Enter' || event.key === 'Tab') {
                  event.preventDefault()
                  insertMention(suggestions[mentionIndex]?.name ?? suggestions[0].name)
                  return
                }
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setMentionDismissed(true)
                  return
                }
              }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                send()
              }
            }
          }),
          running && onStop ? h('button', { className: 'bots-iconbtn bots-stopcomposer', onClick: onStop, title: 'Parar execução', 'aria-label': 'Parar execução' }, h(IconStop, { size: 15 })) : null,
          h('button', { className: 'bots-sendbtn', onClick: send, disabled: disabled || uploading || (!text.trim() && attachments.length === 0), title: 'Enviar', 'aria-label': 'Enviar' }, uploading ? h('span', null, '…') : h(IconSend, { size: 15 }))
        )
      )
    }

    function WorkBand({ jobs, onJob, botMap }) {
      const [showDone, setShowDone] = useState(false)
      const now = Date.now()
      const active = (jobs ?? []).filter((job) => ['running', 'queued', 'awaiting'].includes(job.status))
      const live = active.filter((job) => now - Number(job.updatedAt ?? job.createdAt ?? 0) < 120000)
      const stale = active.filter((job) => now - Number(job.updatedAt ?? job.createdAt ?? 0) >= 120000)
      const done = (jobs ?? []).filter((job) => ['completed', 'failed', 'cancelled', 'interrupted'].includes(job.status))
      if (active.length === 0 && done.length === 0) return null
      const label = (job) => {
        if (stale.includes(job)) return 'parado'
        if (job.status === 'queued') return 'na fila'
        return 'executando'
      }
      const card = (job) => {
        const stopped = stale.includes(job)
        const elapsed = Math.max(0, Math.round((now - Number(job.startedAt ?? job.createdAt ?? now)) / 1000))
        const signal = Math.max(0, Math.round((now - Number(job.updatedAt ?? job.createdAt ?? now)) / 1000))
        return h('button', { key: job.id, className: cx('bots-jobcard', stopped && 'stopped'), onClick: () => onJob?.(job) },
          h(Avatar, { value: null, name: job.toName ?? 'bot', size: 20 }),
          h('span', { className: 'bots-jobmain' },
            h('span', { className: 'bots-jobtitle' }, h('b', null, job.toName ?? 'bot'), h('span', null, stopped ? ' · sem sinal' : ` · ${job.status === 'queued' ? 'na fila' : 'executando'}`)),
            h('span', { className: 'bots-jobmeta' }, `${job.text ? String(job.text).replace(/\s+/gu, ' ').slice(0, 90) : 'sem descrição'} · ${formatDuration(elapsed * 1000)} · sinal ${signal}s`)
          ),
          h('span', { className: cx('bots-chip', stopped ? 'err' : job.status === 'queued' ? 'idle' : 'ok') }, stopped ? 'parado' : job.status === 'queued' ? 'na fila' : 'ativo'),
          h('span', { className: 'bots-progress' }, h('i', { className: stopped ? 'stopped' : job.status === 'queued' ? 'queued' : '' }))
        )
      }
      return h('div', { className: 'bots-workband' },
        h('div', { className: 'bots-workbandhead' },
          h(IconNetwork, { size: 13 }), h('b', null, 'Trabalho em andamento'),
          live.length ? h('span', { className: 'bots-chip ok' }, `${live.length} ativo${live.length > 1 ? 's' : ''}`) : null,
          stale.length ? h('span', { className: 'bots-chip err' }, `${stale.length} parado${stale.length > 1 ? 's' : ''}`) : null
        ),
        live.concat(stale).slice(0, 8).map(card),
        done.length ? h('button', { className: 'bots-workdone', onClick: () => setShowDone((value) => !value) }, `${done.length} concluído${done.length > 1 ? 's' : ''} ${showDone ? '▾' : '▸'}`) : null,
        showDone ? done.slice(-8).map((job) => h('button', { key: job.id, className: 'bots-workdone-row', onClick: () => onJob?.(job) }, `${job.toName ?? 'bot'} · ${statusPt[job.status] ?? job.status} · ${new Date(job.updatedAt ?? job.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`)) : null
      )
    }

    function ChatThread({ messages, jobs = [], onJob, botMap, typing, typingStatus, execution, onSend, onReply, onOpenArtifact, placeholder, mentionOptions, onStop, stopName, onUpload, quick, onTrace, approvals = [], onApproval, permission, network = [], statuses = {} }) {
      const [reply, setReply] = useState(null)
      const [editDraft, setEditDraft] = useState(null)
      const [atBottom, setAtBottom] = useState(true)
      const [droppedFiles, setDroppedFiles] = useState(null)
      const [dragActive, setDragActive] = useState(false)
      const [networkRecord, setNetworkRecord] = useState(null)
      const [showEvents, setShowEvents] = useState(false)
      const [searchOpen, setSearchOpen] = useState(false)
      const [query, setQuery] = useState('')
      const [newCount, setNewCount] = useState(0)
      const dragDepth = useRef(0)
      const [, setTick] = useState(0)
      const listRef = useRef(null)
      function scrollToBottom() {
        const el = listRef.current
        if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
        setAtBottom(true)
      }
      useEffect(() => {
        if (!atBottom) return
        const el = listRef.current
        if (el) el.scrollTop = el.scrollHeight
      }, [messages.length, network.length, typing, approvals.length, atBottom])
      useEffect(() => {
        if (atBottom) setNewCount(0)
        else setNewCount((value) => Math.min(99, value + 1))
      }, [messages.length])
      const groupedNetwork = useMemo(() => {
        const groups = new Map()
        for (const record of network) {
          const key = [record.fromBotId, record.toBotId].sort().join('|')
          const current = groups.get(key)
          if (!current) groups.set(key, { key, records: [record], latest: record, at: new Date(record.createdAt).getTime() || 0 })
          else {
            current.records.push(record)
            current.latest = record
            current.at = new Date(record.createdAt).getTime() || current.at
          }
        }
        return [...groups.values()]
      }, [network])
      const timeline = useMemo(() => {
        const needle = query.trim().toLowerCase()
        const visible = messages.filter((message) => {
          if (!needle) return true
          return `${message.text ?? ''} ${message.author?.name ?? ''}`.toLowerCase().includes(needle)
        }).filter((message) => showEvents || !['job-result', 'job-continuation-error'].includes(message.meta?.kind))
        const items = showEvents ? [] : visible.map((message, index) => ({ kind: 'message', message, index, at: new Date(message.createdAt).getTime() || 0 }))
        if (showEvents) items.push(...groupedNetwork.map((group) => ({ kind: 'network', group, at: group.at })))
        return items.sort((a, b) => a.at - b.at)
      }, [messages, groupedNetwork, showEvents, query])
      useEffect(() => {
        if (!typing) return
        const timer = setInterval(() => setTick((value) => value + 1), 1000)
        return () => clearInterval(timer)
      }, [typing])
      function hasFileDrag(event) {
        return Array.from(event.dataTransfer?.types ?? []).includes('Files')
      }
      function onDragEnter(event) {
        if (!hasFileDrag(event)) return
        event.preventDefault()
        dragDepth.current += 1
        setDragActive(true)
      }
      function onDragOver(event) {
        if (!hasFileDrag(event)) return
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
      }
      function onDragLeave(event) {
        if (!hasFileDrag(event)) return
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragActive(false)
      }
      function onDrop(event) {
        if (!hasFileDrag(event)) return
        event.preventDefault()
        dragDepth.current = 0
        setDragActive(false)
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (files.length > 0) setDroppedFiles({ files, nonce: Date.now() })
      }
      useEffect(() => {
        const onKey = (event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); setSearchOpen(true); setTimeout(() => document.querySelector('.bots-chatsearch input')?.focus(), 0) }
          if (event.key === 'Escape' && searchOpen) { setSearchOpen(false); setQuery('') }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [searchOpen])
      return h('div', { className: 'bots-chat', onDragEnter, onDragOver, onDragLeave, onDrop },
        dragActive ? h('div', { className: 'bots-dropzone' }, h(IconUpload, { size: 28 }), h('b', null, 'Solte para anexar'), h('span', null, 'Imagens e arquivos entram como anexo no campo.')) : null,
        h('div', { className: 'bots-chatbody' },
        h('div', { className: 'bots-chattools' },
          h('button', { className: cx('bots-chattab', !showEvents && 'active'), onClick: () => setShowEvents(false) }, 'Conversa'),
          h('button', { className: cx('bots-chattab', showEvents && 'active'), onClick: () => setShowEvents(true) }, 'Eventos', groupedNetwork.length ? h('span', { className: 'bots-tabbadge' }, groupedNetwork.length) : null),
          h('div', { className: 'bots-spacer' }),
          searchOpen ? h('div', { className: 'bots-chatsearch' },
            h(IconSearch, { size: 14 }),
            h('input', { className: 'bots-input', autoFocus: true, placeholder: 'Buscar…', value: query, onChange: (event) => setQuery(event.target.value) }),
            h('button', { className: 'bots-x', onClick: () => { setSearchOpen(false); setQuery('') } }, '×')
          ) : h('button', { className: 'bots-iconbtn', title: 'Buscar no chat (Ctrl+F)', 'aria-label': 'Buscar no chat', onClick: () => setSearchOpen(true) }, h(IconSearch, { size: 15 }))
        ),
        !showEvents ? h(WorkBand, { jobs, botMap, onJob }) : null,
        h('div', { className: 'bots-messages', ref: listRef, onScroll: (event) => { const el = event.currentTarget; setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 48) } },
          timeline.length === 0 ? h('div', { className: 'bots-empty', style: { padding: 24 } },
            h('h3', null, 'Nenhuma mensagem ainda'),
            h('p', null, 'Envie a primeira mensagem para começar.')
          ) : timeline.map((item) => {
            if (item.kind === 'network') return h(InterbotCard, {
              key: item.group.key,
              group: item.group,
              status: statuses[item.group.latest.toBotId],
              onOpen: () => setNetworkRecord(item.group)
            })
            const message = item.message
            const index = item.index
            const previousUser = [...messages.slice(0, index)].reverse().find((entry) => entry.author.type === 'human')
            return h(MessageBubble, {
              key: message.id,
              message,
              botName: botMap?.get(message.author.id),
              onReply: (entry) => setReply(entry),
              onOpenArtifact,
              onTrace,
              onEdit: (entry) => setEditDraft({ text: entry.text, nonce: Date.now() }),
              onResend: (entry) => onSend(entry.text, null, []),
              onRetry: previousUser ? () => onSend(previousUser.text, null, []) : undefined,
              onContinue: () => onSend('Continue a resposta anterior exatamente de onde parou.', null, []),
              retryDisabled: Boolean(typing),
              recent: message.id === [...messages].reverse().find((entry) => entry.author.type === 'human')?.id
            })
          }),
          approvals.map((approval) => h(ApprovalMessage, { key: approval.id, approval, onResolve: onApproval })),
          typing ? h('div', { className: 'bots-msg typing' },
            h('div', { className: 'bots-bubble' },
              h('div', { className: 'bots-msgauthor' }, h('b', null, typing), h('span', { className: 'bots-typing-dots' }, h('i'), h('i'), h('i')), h('span', { className: 'bots-typingtask' }, activityText(typingStatus)), h('span', { className: 'bots-typingelapsed' }, `· ${Math.max(1, Math.round((Date.now() - (typingStatus?.since ?? Date.now())) / 1000))}s`),
                onStop ? h('button', { className: 'bots-stopbtn', onClick: onStop, title: `Parar ${stopName ?? typing}`, 'aria-label': `Parar ${stopName ?? typing}` }, h(IconStop, { size: 10 })) : null
              )
            )
          ) : null
        ),
        !atBottom && messages.length > 0 ? h('button', { className: 'bots-jump', onClick: scrollToBottom, title: 'Ir para as últimas mensagens', 'aria-label': 'Ir para as últimas mensagens' }, h(IconChevronDown, { size: 18 }), newCount ? h('span', { className: 'bots-jumpcount' }, newCount) : null) : null
        ),
        h(ChatComposer, { placeholder: placeholder ?? 'Escreva uma mensagem…', onSend: (text, quoted, files) => { onSend(text, quoted, files); setReply(null); setEditDraft(null); setAtBottom(true) }, reply, onCancelReply: () => setReply(null), mentionOptions, onUpload, quick, permission, draft: editDraft, droppedFiles, onStop, running: Boolean(typing) }),
        networkRecord ? h(InterbotModal, { group: networkRecord, onClose: () => setNetworkRecord(null) }) : null
      )
    }

    function NewBotModal({ store, onClose }) {
      const [form, setForm] = useState({
        name: '', description: '', personality: 'Você é um bot autônomo, direto, curioso e prestativo. Fale em português do Brasil.',
        provider: 'deepseek-official', model: 'deepseek-flash', computerUse: true, autonomy: 'on_call', autoLearn: false, tokenEconomy: true,
        maxSteps: 24, maxTokensHour: 250000, maxTokensDay: 1000000
      })
      const [avatar, setAvatar] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const models = useStore(store).models ?? []
      function submit() {
        if (!form.name.trim()) return setError('Informe um nome.')
        setBusy(true)
        setError(null)
        store.api('bots', {
          name: form.name.trim(),
          description: form.description,
          personality: form.personality,
          model: { provider: form.provider, model: form.model, reasoningEffort: form.reasoningEffort },
          accessMode: form.accessMode,
          computerUse: form.computerUse,
          canManage: form.canManage,
          autonomy: form.autonomy,
          autoLearn: form.autoLearn === true,
          tokenEconomy: form.tokenEconomy !== false,
          limits: { maxSteps: form.maxSteps, maxTokensHour: form.maxTokensHour, maxTokensDay: form.maxTokensDay },
          ...(avatar ? { avatar } : {})
        }).then(() => onClose()).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      return h(Modal, { title: 'Novo bot', onClose },
        h('div', { className: 'bots-form' },
          h('div', { className: 'bots-row' },
            h(Avatar, { value: avatar ? { kind: 'data', dataUrl: avatar } : { kind: 'initials', color: '#4f8cff', initials: initials(form.name || '?') }, name: form.name, size: 44 }),
            h('label', { className: 'bots-btn sm', style: { cursor: 'pointer' } }, h(IconUpload, { size: 13 }), 'Avatar', h('input', { type: 'file', accept: 'image/*', style: { display: 'none' }, onChange: (e) => {
              const file = e.target.files?.[0]
              if (!file) return
              if (file.size > 300000) { setError('Avatar deve ter menos de 300 KB.'); return }
              const reader = new FileReader()
              reader.onload = () => setAvatar(String(reader.result))
              reader.readAsDataURL(file)
            } })),
            avatar ? h('button', { className: 'bots-btn sm', onClick: () => setAvatar(null) }, 'Remover avatar') : null
          ),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Nome'), h('input', { className: 'bots-input', value: form.name, onChange: (e) => setForm({ ...form, name: e.target.value }), placeholder: 'Ex.: Atlas' })),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Descrição curta'), h('input', { className: 'bots-input', value: form.description, onChange: (e) => setForm({ ...form, description: e.target.value }), placeholder: 'Pesquisador, estrategista…' }))
          ),
          h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Personalidade / system prompt'), h('textarea', { className: 'bots-textarea lg', value: form.personality, onChange: (e) => setForm({ ...form, personality: e.target.value }) })),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Modelo'),
              h('select', { className: 'bots-select', value: `${form.provider}|${form.model}`, onChange: (e) => { const [provider, model] = e.target.value.split('|'); setForm({ ...form, provider, model }) } },
                models.length === 0 ? h('option', { value: 'deepseek-official|deepseek-flash' }, 'deepseek-flash') : models.map((group) => h('optgroup', { key: group.id, label: group.name }, group.models.map((model) => h('option', { key: `${group.id}|${model.id}`, value: `${group.id}|${model.id}` }, model.name)))) )
            ),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Autonomia'),
              h('select', { className: 'bots-select', value: form.autonomy, onChange: (e) => setForm({ ...form, autonomy: e.target.value }) },
                h('option', { value: 'on_call' }, 'Só responde quando chamado'),
                h('option', { value: 'proactive' }, 'Proativo (pode agir sozinho)')
              )
            )
          ),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Máximo de passos por tarefa (0 = ilimitado)'), h('input', { className: 'bots-input', type: 'number', value: form.maxSteps, onChange: (e) => setForm({ ...form, maxSteps: Number(e.target.value) }) })),
            h('div', { className: 'bots-field' },
              h('label', { className: 'bots-switch' }, h('input', { type: 'checkbox', checked: form.computerUse, onChange: (e) => setForm({ ...form, computerUse: e.target.checked }) }), 'Pode usar o computador'),
              h('label', { className: 'bots-switch', style: { marginTop: 6 } }, h('input', { type: 'checkbox', checked: form.canManage, onChange: (e) => setForm({ ...form, canManage: e.target.checked }) }), 'Pode gerenciar outros bots (gestor)')
              ,h('label', { className: 'bots-switch', style: { marginTop: 6 } }, h('input', { type: 'checkbox', checked: form.autoLearn, onChange: (e) => setForm({ ...form, autoLearn: e.target.checked }) }), 'Auto aprendizado (registrar erros)')
            )
          ),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Limite tokens/hora (0 = ilimitado)'), h('input', { className: 'bots-input', type: 'number', value: form.maxTokensHour, onChange: (e) => setForm({ ...form, maxTokensHour: Number(e.target.value) }) })),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Limite tokens/dia (0 = ilimitado)'), h('input', { className: 'bots-input', type: 'number', value: form.maxTokensDay, onChange: (e) => setForm({ ...form, maxTokensDay: Number(e.target.value) }) }))
          ),
          error ? h('div', { className: 'bots-errorbox', style: { margin: 0 } }, error) : null,
          h('div', { className: 'bots-row', style: { justifyContent: 'flex-end' } },
            h('button', { className: 'bots-btn', onClick: onClose }, 'Cancelar'),
            h('button', { className: 'bots-btn primary', onClick: submit, disabled: busy }, busy ? 'Criando…' : 'Criar bot')
          )
        )
      )
    }

    function NewGroupModal({ store, onClose }) {
      const state = useStore(store)
      const [form, setForm] = useState({ name: '', topic: '', memberBotIds: [], mode: 'mention', speedMs: 1800, maxBotMessages: 6, maxTokens: 120000 })
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      function toggle(id) {
        setForm((current) => ({ ...current, memberBotIds: current.memberBotIds.includes(id) ? current.memberBotIds.filter((item) => item !== id) : [...current.memberBotIds, id] }))
      }
      function submit() {
        if (!form.name.trim()) return setError('Informe um nome.')
        if (form.memberBotIds.length === 0) return setError('Escolha pelo menos um bot.')
        setBusy(true)
        store.api('groups', form).then(() => onClose()).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      return h(Modal, { title: 'Novo grupo', onClose },
        h('div', { className: 'bots-form' },
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Nome'), h('input', { className: 'bots-input', value: form.name, onChange: (e) => setForm({ ...form, name: e.target.value }) })),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Tema'), h('input', { className: 'bots-input', value: form.topic, onChange: (e) => setForm({ ...form, topic: e.target.value }), placeholder: 'Ex.: planejar o lançamento' }))
          ),
          h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Bots participantes'), h('div', { className: 'bots-checks' },
            state.bots.map((bot) => h('label', { key: bot.id, className: 'bots-check' }, h('input', { type: 'checkbox', checked: form.memberBotIds.includes(bot.id), onChange: () => toggle(bot.id) }), bot.name))
          )),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Modo'),
              h('select', { className: 'bots-select', value: form.mode, onChange: (e) => setForm({ ...form, mode: e.target.value }) },
                h('option', { value: 'mention' }, 'Só quando eu falar'),
                h('option', { value: 'free' }, 'Conversa livre')
              )
            ),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Velocidade (ms entre mensagens)'), h('input', { className: 'bots-input', type: 'number', value: form.speedMs, onChange: (e) => setForm({ ...form, speedMs: Number(e.target.value) }) }))
          ),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Máximo de mensagens seguidas de bots'), h('input', { className: 'bots-input', type: 'number', value: form.maxBotMessages, onChange: (e) => setForm({ ...form, maxBotMessages: Number(e.target.value) }) })),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Orçamento de tokens do grupo'), h('input', { className: 'bots-input', type: 'number', value: form.maxTokens, onChange: (e) => setForm({ ...form, maxTokens: Number(e.target.value) }) }))
          ),
          error ? h('div', { className: 'bots-errorbox', style: { margin: 0 } }, error) : null,
          h('div', { className: 'bots-row', style: { justifyContent: 'flex-end' } },
            h('button', { className: 'bots-btn', onClick: onClose }, 'Cancelar'),
            h('button', { className: 'bots-btn primary', onClick: submit, disabled: busy }, busy ? 'Criando…' : 'Criar grupo')
          )
        )
      )
    }

    function ImportBotModal({ store, onClose }) {
      const [text, setText] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      function submit() {
        let parsed
        try { parsed = JSON.parse(text) } catch { return setError('JSON inválido.') }
        const payload = parsed?.kind === 'dsh-bot' ? parsed : parsed?.bot ? parsed : null
        if (!payload) return setError('O JSON precisa ter kind="dsh-bot" ou um campo bot.')
        setBusy(true); setError(null)
        store.api('bots/import', payload).then(onClose).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      return h(Modal, { title: 'Importar bot (JSON)', onClose },
        h('div', { className: 'bots-form' },
          h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Cole o JSON exportado'), h('textarea', { className: 'bots-textarea lg', value: text, onChange: (e) => setText(e.target.value), placeholder: '{ "kind": "dsh-bot", "version": 1, "bot": { ... } }' })),
          error ? h('div', { className: 'bots-errorbox', style: { margin: 0 } }, error) : null,
          h('div', { className: 'bots-row', style: { justifyContent: 'flex-end' } },
            h('button', { className: 'bots-btn', onClick: onClose }, 'Cancelar'),
            h('button', { className: 'bots-btn primary', onClick: submit, disabled: busy }, busy ? 'Importando…' : 'Importar bot')
          )
        )
      )
    }

    function BotConfig({ store, bot, onChanged, onDelete }) {
      const [form, setForm] = useState({
        name: bot.name,
        description: bot.description ?? '',
        personality: bot.personality ?? '',
        provider: bot.model?.provider ?? 'deepseek-official',
        model: bot.model?.model ?? 'deepseek-flash',
        reasoningEffort: bot.model?.reasoningEffort ?? 'low',
        accessMode: bot.accessMode ?? 'confirm',
        computerUse: bot.computerUse !== false,
        canManage: bot.canManage === true,
        autonomy: bot.autonomy ?? 'on_call',
        autoLearn: bot.autoLearn === true,
        maxSteps: bot.limits?.maxSteps ?? 24,
        maxTokensHour: bot.limits?.maxTokensHour ?? 250000,
        maxTokensDay: bot.limits?.maxTokensDay ?? 1000000,
        disabledTools: bot.disabledTools ?? []
      })
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const state = useStore(store)
      useEffect(() => {
        setForm({
          name: bot.name,
          description: bot.description ?? '',
          personality: bot.personality ?? '',
          provider: bot.model?.provider ?? 'deepseek-official',
          model: bot.model?.model ?? 'deepseek-flash',
          reasoningEffort: bot.model?.reasoningEffort ?? 'low',
          accessMode: bot.accessMode ?? 'confirm',
          computerUse: bot.computerUse !== false,
          canManage: bot.canManage === true,
          autonomy: bot.autonomy ?? 'on_call',
          autoLearn: bot.autoLearn === true,
          tokenEconomy: bot.tokenEconomy !== false,
          maxSteps: bot.limits?.maxSteps ?? 24,
          maxTokensHour: bot.limits?.maxTokensHour ?? 250000,
          maxTokensDay: bot.limits?.maxTokensDay ?? 1000000,
          disabledTools: bot.disabledTools ?? []
        })
      }, [bot.id])
      function toggleTool(name) {
        setForm((current) => ({ ...current, disabledTools: current.disabledTools.includes(name) ? current.disabledTools.filter((item) => item !== name) : [...current.disabledTools, name] }))
      }
      function save() {
        setBusy(true)
        setError(null)
        store.api(`bots/${bot.id}`, {
          name: form.name,
          description: form.description,
          personality: form.personality,
          model: { provider: form.provider, model: form.model, reasoningEffort: form.reasoningEffort },
          accessMode: form.accessMode,
          computerUse: form.computerUse,
          canManage: form.canManage,
          autonomy: form.autonomy,
          autoLearn: form.autoLearn === true,
          tokenEconomy: form.tokenEconomy !== false,
          limits: { maxSteps: form.maxSteps, maxTokensHour: form.maxTokensHour, maxTokensDay: form.maxTokensDay },
          disabledTools: form.disabledTools
        }).then(() => { onChanged?.(); }).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      const tools = state.toolNames ?? []
      const dirty = form.name !== bot.name
        || (form.description ?? '') !== (bot.description ?? '')
        || (form.personality ?? '') !== (bot.personality ?? '')
        || Boolean(form.tokenEconomy) !== (bot.tokenEconomy !== false)
        || Boolean(form.computerUse) !== (bot.computerUse !== false)
        || Boolean(form.canManage) !== (bot.canManage === true)
        || Boolean(form.autoLearn) !== (bot.autoLearn === true)
        || Number(form.maxSteps) !== Number(bot.limits?.maxSteps ?? 24)
        || Number(form.maxTokensHour) !== Number(bot.limits?.maxTokensHour ?? 250000)
        || Number(form.maxTokensDay) !== Number(bot.limits?.maxTokensDay ?? 1000000)
        || JSON.stringify([...form.disabledTools].sort()) !== JSON.stringify([...(bot.disabledTools ?? [])].sort())
      return h('div', { className: 'bots-scroll' },
        h('div', { className: 'bots-form' },
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Nome'), h('input', { className: 'bots-input', value: form.name, onChange: (e) => setForm({ ...form, name: e.target.value }) })),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Descrição'), h('input', { className: 'bots-input', value: form.description, onChange: (e) => setForm({ ...form, description: e.target.value }) }))
          ),
          h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Personalidade / system prompt'), h('textarea', { className: 'bots-textarea lg', value: form.personality, onChange: (e) => setForm({ ...form, personality: e.target.value }) })),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Modelo'),
              h('select', { className: 'bots-select', value: `${form.provider}|${form.model}`, onChange: (e) => { const [provider, model] = e.target.value.split('|'); setForm({ ...form, provider, model }) } },
                (state.models ?? []).length === 0 ? h('option', { value: 'deepseek-official|deepseek-flash' }, 'deepseek-flash') : (state.models ?? []).map((group) => h('optgroup', { key: group.id, label: group.name }, group.models.map((model) => h('option', { key: `${group.id}|${model.id}`, value: `${group.id}|${model.id}` }, model.name)))) )
            ),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Autonomia'),
              h('select', { className: 'bots-select', value: form.autonomy, onChange: (e) => setForm({ ...form, autonomy: e.target.value }) },
                h('option', { value: 'on_call' }, 'Só responde quando chamado'),
                h('option', { value: 'proactive' }, 'Proativo')
              )
            )
          ),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Esforço de raciocínio'),
              h('select', { className: 'bots-select', value: form.reasoningEffort, onChange: (e) => setForm({ ...form, reasoningEffort: e.target.value }) },
                h('option', { value: 'low' }, 'Baixo'),
                h('option', { value: 'medium' }, 'Médio'),
                h('option', { value: 'high' }, 'Alto')
              )
            ),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Aprovações'),
              h('span', { className: 'bots-hint' }, bot.permissionLevel === 'root' ? 'Desativadas pelo nível Root (escudo ao lado do @).' : 'Ativas para leitura/escrita. Use Root no escudo ao lado do @ para desativar.')
            )
          ),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Máximo de passos (0 = ilimitado)'), h('input', { className: 'bots-input', type: 'number', value: form.maxSteps, onChange: (e) => setForm({ ...form, maxSteps: Number(e.target.value) }) })),
            h('div', { className: 'bots-field' },
              h('label', { className: 'bots-switch' }, h('input', { type: 'checkbox', checked: form.computerUse, onChange: (e) => setForm({ ...form, computerUse: e.target.checked }) }), 'Pode usar o computador'),
              h('label', { className: 'bots-switch', style: { marginTop: 6 } }, h('input', { type: 'checkbox', checked: form.canManage, onChange: (e) => setForm({ ...form, canManage: e.target.checked }) }), 'Pode gerenciar outros bots (gestor)')
              ,h('label', { className: 'bots-switch', style: { marginTop: 6 } }, h('input', { type: 'checkbox', checked: form.autoLearn, onChange: (e) => setForm({ ...form, autoLearn: e.target.checked }) }), 'Auto aprendizado (registrar erros)')
            )
          ),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Tokens/hora (0 = ilimitado)'), h('input', { className: 'bots-input', type: 'number', value: form.maxTokensHour, onChange: (e) => setForm({ ...form, maxTokensHour: Number(e.target.value) }) })),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Tokens/dia (0 = ilimitado)'), h('input', { className: 'bots-input', type: 'number', value: form.maxTokensDay, onChange: (e) => setForm({ ...form, maxTokensDay: Number(e.target.value) }) }))
          ),
          Object.prototype.hasOwnProperty.call(bot, 'tokenEconomy') ? h('div', { className: 'bots-field' },
            h('label', { className: 'bots-switch' }, h('input', { type: 'checkbox', checked: form.tokenEconomy, onChange: (e) => setForm({ ...form, tokenEconomy: e.target.checked }) }), 'Economia de tokens'),
            h('span', { className: 'bots-hint' }, 'Se marcado, as respostas ficam mais curtas. Se desmarcado, o bot fala normal e natural. Pode reduzir a qualidade de roteiros e conversas longas.')
          ) : null,
          h('div', { className: 'bots-field' },
            h('span', { className: 'bots-label' }, 'Ferramentas disponíveis'),
            h('span', { className: 'bots-hint' }, 'Tudo que o DSH tem é herdado; desmarque o que este bot não pode usar.'),
            h('div', { className: 'bots-checks' }, tools.map((name) => h('label', { key: name, className: 'bots-check' },
              h('input', { type: 'checkbox', checked: !form.disabledTools.includes(name), onChange: () => toggleTool(name) }),
              name
            )))
          ),
          error ? h('div', { className: 'bots-errorbox', style: { margin: 0 } }, error) : null,
          h('div', { className: 'bots-row bots-savebar' },
            h('button', { className: 'bots-btn primary', onClick: save, disabled: busy || !dirty }, busy ? 'Salvando…' : 'Salvar configuração'),
            dirty ? h('span', { className: 'bots-hint' }, 'alterações não salvas') : null,
            h('div', { className: 'bots-spacer' }),
            onDelete ? h('button', { className: 'bots-btn sm danger', onClick: onDelete }, h(IconTrash, { size: 13 }), 'Apagar bot') : null,
            h('span', { className: 'bots-hint' }, 'Mudanças de tools/modelo reiniciam a sessão interna do bot no próximo turno.')
          )
        )
      )
    }

    function BotMemory({ store, bot }) {
      const [text, setText] = useState('')
      const [memories, setMemories] = useState([])
      const [tab, setTab] = useState('manual')
      const [query, setQuery] = useState('')
      const [removed, setRemoved] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const load = useCallback(() => {
        fetch(`/bots-api/bots/${bot.id}/memories`, { credentials: 'same-origin', headers: { 'x-bots-client': '1' } })
          .then((res) => res.json())
          .then((json) => setMemories(json.memories ?? []))
          .catch(() => {})
      }, [bot.id])
      useEffect(() => { load() }, [load])
      function add() {
        if (!text.trim()) return
        setBusy(true)
        setError(null)
        store.api(`bots/${bot.id}/memories`, { text })
          .then((json) => { setMemories(json.memories ?? []); setText('') })
          .catch((err) => setError(err.message))
          .finally(() => setBusy(false))
      }
      function remove(memoryId) {
        const old = memories.find((memory) => memory.id === memoryId)
        store.api(`bots/${bot.id}/memories`, { delete: memoryId })
          .then((json) => { setMemories(json.memories ?? []); if (old) setRemoved(old) })
          .catch(() => {})
      }
      function undoRemove() {
        if (!removed) return
        store.api(`bots/${bot.id}/memories`, { text: removed.text }).then((json) => { setMemories(json.memories ?? []); setRemoved(null) }).catch(() => {})
      }
      return h('div', { className: 'bots-scroll' },
        h('div', { className: 'bots-form' },
          h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Adicionar memória persistente'), h('textarea', { className: 'bots-textarea', value: text, onChange: (e) => setText(e.target.value), placeholder: 'Fato, preferência ou aprendizado que o bot deve lembrar…' })),
          h('div', { className: 'bots-row' }, h('button', { className: 'bots-btn primary', onClick: add, disabled: busy }, 'Salvar memória')),
          error ? h('div', { className: 'bots-errorbox', style: { margin: 0 } }, error) : null,
          h('div', { className: 'bots-row' },
            h('div', { className: 'bots-seg' },
              h('button', { className: cx('bots-segbtn', tab === 'manual' && 'active'), onClick: () => setTab('manual') }, 'Minhas memórias'),
              h('button', { className: cx('bots-segbtn', tab === 'auto' && 'active'), onClick: () => setTab('auto') }, 'Auto-aprendizado')
            ),
            h('input', { className: 'bots-input', placeholder: 'Buscar memória…', value: query, onChange: (e) => setQuery(e.target.value) }),
            removed ? h('button', { className: 'bots-btn sm', onClick: undoRemove }, 'Desfazer') : null
          ),
          h('div', { className: 'bots-auditlist' },
            memories.filter((memory) => (tab === 'auto' ? memory.source === 'auto-learn' : memory.source !== 'auto-learn')).filter((memory) => !query || String(memory.text).toLowerCase().includes(query.toLowerCase())).length === 0 ? h('div', { className: 'bots-hint' }, 'Nenhuma memória nesta aba.') : memories.filter((memory) => (tab === 'auto' ? memory.source === 'auto-learn' : memory.source !== 'auto-learn')).filter((memory) => !query || String(memory.text).toLowerCase().includes(query.toLowerCase())).map((memory) => h('div', { key: memory.id, className: 'bots-auditrow' },
              h('div', { className: 'grow' }, h('div', null, memory.text), h('div', { className: 'bots-hint' }, `${memory.source} · ${new Date(memory.createdAt).toLocaleString('pt-BR')}`)),
              h('button', { className: 'bots-btn sm danger', onClick: () => remove(memory.id) }, 'Apagar')
            ))
          )
        )
      )
    }

    function BotRoutines({ store, bot }) {
      const state = useStore(store)
      const routines = (state.routines ?? []).filter((routine) => routine.botId === bot.id)
      const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Bahia'
      const [form, setForm] = useState({ name: '', prompt: '', type: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5], everySeconds: 3600, at: '', timeZone: browserZone })
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const week = [['1', 'seg'], ['2', 'ter'], ['3', 'qua'], ['4', 'qui'], ['5', 'sex'], ['6', 'sáb'], ['7', 'dom']]
      function toggleWeekday(day) {
        setForm((current) => ({ ...current, weekdays: current.weekdays.includes(day) ? current.weekdays.filter((item) => item !== day) : [...current.weekdays, day] }))
      }
      function submit() {
        if (!form.name.trim() || !form.prompt.trim()) return setError('Nome e instrução são obrigatórios.')
        setBusy(true); setError(null)
        const payload = { ...form, at: form.type === 'at' && form.at ? new Date(form.at).toISOString() : form.at }
        store.api(`bots/${bot.id}/routines`, payload).then(() => setForm({ ...form, name: '', prompt: '' })).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      function toggle(routine) {
        store.api(`bots/${bot.id}/routines`, { id: routine.id, enabled: !routine.enabled }).catch(() => {})
      }
      function remove(routine) {
        store.api(`bots/${bot.id}/routines`, { delete: routine.id }).catch(() => {})
      }
      function formatNext(value) {
        if (!value) return '—'
        return new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      }
      return h('div', { className: 'bots-scroll' },
        h('div', { className: 'bots-form' },
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Nome da rotina'), h('input', { className: 'bots-input', value: form.name, onChange: (e) => setForm({ ...form, name: e.target.value }), placeholder: 'Ex.: Resumo diário' })),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Quando'), h('select', { className: 'bots-select', value: form.type, onChange: (e) => setForm({ ...form, type: e.target.value }) },
              h('option', { value: 'daily' }, 'Todo dia'),
              h('option', { value: 'weekly' }, 'Dias da semana'),
              h('option', { value: 'every' }, 'A cada intervalo'),
              h('option', { value: 'at' }, 'Data/hora única')
            ))
          ),
          h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'O que o bot deve fazer'), h('textarea', { className: 'bots-textarea', value: form.prompt, onChange: (e) => setForm({ ...form, prompt: e.target.value }), placeholder: 'Ex.: Verifique as notícias de tecnologia e me mande um resumo de 5 linhas.' })),
          form.type === 'daily' || form.type === 'weekly' ? h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Horário'), h('input', { className: 'bots-input', type: 'time', value: form.time, onChange: (e) => setForm({ ...form, time: e.target.value }) })) : null,
          form.type === 'weekly' ? h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Dias'), h('div', { className: 'bots-checks' }, week.map(([day, label]) => h('label', { key: day, className: 'bots-check' }, h('input', { type: 'checkbox', checked: form.weekdays.includes(Number(day)), onChange: () => toggleWeekday(Number(day)) }), label)))) : null,
          form.type === 'every' ? h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Intervalo em segundos'), h('input', { className: 'bots-input', type: 'number', value: form.everySeconds, onChange: (e) => setForm({ ...form, everySeconds: Number(e.target.value) }) })) : null,
          form.type === 'at' ? h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Data e hora'), h('input', { className: 'bots-input', type: 'datetime-local', value: form.at, onChange: (e) => setForm({ ...form, at: e.target.value }) })) : null,
          error ? h('div', { className: 'bots-errorbox', style: { margin: 0 } }, error) : null,
          h('div', { className: 'bots-hint' }, `Fuso horário: ${form.timeZone}`),
          h('div', { className: 'bots-row' }, h('button', { className: 'bots-btn primary', onClick: submit, disabled: busy }, busy ? 'Salvando…' : 'Criar rotina')),
          h('div', { className: 'bots-auditlist' },
            routines.length === 0 ? h('div', { className: 'bots-hint' }, 'Nenhuma rotina.') : routines.map((routine) => h('div', { key: routine.id, className: 'bots-auditrow' },
              h(IconClock, { size: 16 }),
              h('div', { className: 'grow' },
                h('div', null, h('b', null, routine.name), ' · ', routine.type === 'daily' ? `todo dia ${routine.time}` : routine.type === 'weekly' ? `${routine.weekdays.join(',')} ${routine.time}` : routine.type === 'every' ? `a cada ${routine.everySeconds}s` : routine.at),
                h('div', { className: 'bots-hint' }, `próxima: ${formatNext(routine.nextRunAt)} · ${routine.timeZone || 'America/Bahia'} · última: ${routine.lastRunAt ? new Date(routine.lastRunAt).toLocaleString('pt-BR') : '—'}${routine.lastResult ? ` · ${routine.lastResult.slice(0, 120)}` : ''}`)
              ),
              h('button', { className: 'bots-btn sm', onClick: () => toggle(routine) }, routine.enabled ? 'Pausar' : 'Ativar'),
              h('button', { className: 'bots-btn sm danger', onClick: () => remove(routine) }, 'Apagar')
            ))
          )
        )
      )
    }

    function NetworkPage({ store }) {
      const state = useStore(store)
      const [filter, setFilter] = useState('')
      const bots = state.bots ?? []
      const botMap = useMemo(() => new Map(bots.map((bot) => [bot.id, bot])), [bots])
      const existing = new Set(bots.map((bot) => bot.id))
      const messages = (state.interbot ?? [])
        .filter((message) => existing.has(message.fromBotId) && existing.has(message.toBotId))
        .filter((message) => !filter || message.fromBotId === filter || message.toBotId === filter)
        .filter((message) => !isAckMessage(message.text))
      return h('div', { className: 'bots-scroll' },
        h('div', { className: 'bots-lock', style: { marginBottom: 12 } },
          h(IconNetwork, { size: 18 }),
          h('strong', null, 'Rede de bots'),
          h('span', { className: 'bots-hint' }, 'Mensagens diretas entre bots, fora dos grupos.'),
          h('div', { className: 'bots-spacer' }),
          h('select', { className: 'bots-select', style: { width: 210 }, value: filter, onChange: (e) => setFilter(e.target.value) },
            h('option', { value: '' }, 'Todos os bots'),
            bots.map((bot) => h('option', { key: bot.id, value: bot.id }, bot.name))
          )
        ),
        messages.length === 0 ? h('div', { className: 'bots-empty' },
          h(IconNetwork, { size: 36 }),
          h('h3', null, 'Nenhuma conversa entre bots'),
          h('p', null, 'Quando um bot chamar outro com send_bot_message, ou quando você usar @OutroBot no 1:1, as mensagens aparecem aqui.')
        ) : h('div', { className: 'bots-auditlist' }, messages.slice().reverse().map((message) => {
          const from = botMap.get(message.fromBotId)
          const to = botMap.get(message.toBotId)
          return h('div', { key: message.id, className: 'bots-auditrow' },
            h(Avatar, { value: from?.avatar, name: from?.name ?? message.fromName, size: 30 }),
            h('div', { className: 'grow' },
              h('div', null, h('b', null, from?.name ?? message.fromName), ' → ', h('b', null, to?.name ?? message.toName), h('span', { className: 'bots-hint' }, ` · ${new Date(message.createdAt).toLocaleString('pt-BR')}`)),
              h('div', { className: 'bots-msgtext', style: { marginTop: 3 } }, renderRich(message.text))
            )
          )
        }))
      )
    }

    function McpPage({ store }) {
      const state = useStore(store)
      const [mcp, setMcp] = useState(state.mcp ?? {})
      const [name, setName] = useState('')
      const [botIds, setBotIds] = useState('*')
      const [tools, setTools] = useState('*')
      const [token, setToken] = useState(null)
      const [showToken, setShowToken] = useState(false)
      const [showRevoked, setShowRevoked] = useState(false)
      const [copied, setCopied] = useState(false)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      async function refresh() {
        const response = await fetch('/bots-api/mcp/config', { credentials: 'same-origin', headers: { 'x-bots-client': '1' } })
        const json = await response.json().catch(() => ({}))
        if (json.mcp) setMcp(json.mcp)
      }
      useEffect(() => { void refresh() }, [])
      async function toggle() {
        setBusy(true); setError(null)
        try {
          const json = await store.api('mcp/config', { enabled: !mcp.enabled })
          setMcp(json.mcp)
        } catch (cause) { setError(cause.message) } finally { setBusy(false) }
      }
      async function create() {
        if (!name.trim()) return
        setBusy(true); setError(null); setToken(null)
        try {
          const json = await store.api('mcp/clients', {
            name: name.trim(),
            botIds: botIds.split(',').map((value) => value.trim()).filter(Boolean),
            tools: tools.split(',').map((value) => value.trim()).filter(Boolean)
          })
          setToken(json.token); setMcp(json.mcp); setName('')
        } catch (cause) { setError(cause.message) } finally { setBusy(false) }
      }
      async function revoke(id) {
        if (!window.confirm('Revogar esta credencial agora?')) return
        setBusy(true); setError(null)
        try { const json = await store.api(`mcp/clients/${id}/revoke`, {}); setMcp(json.mcp) } catch (cause) { setError(cause.message) } finally { setBusy(false) }
      }
      const endpoint = typeof window !== 'undefined' ? `${window.location.origin}/bots-api/mcp` : '/bots-api/mcp'
      return h('div', { className: 'bots-scroll bots-mcp' },
        h('div', { className: 'bots-lock' },
          h(IconNetwork, { size: 18 }), h('strong', null, 'Servidor MCP'),
          h('span', { className: 'bots-hint' }, mcp.enabled ? 'ativo' : 'desativado'),
          h('div', { className: 'bots-spacer' }),
          h('button', { className: cx('bots-btn sm', !mcp.enabled && 'primary'), onClick: () => { if (mcp.enabled && !window.confirm('Desativar o servidor MCP?')) return; void toggle() }, disabled: busy }, mcp.enabled ? 'Desativar' : 'Ativar')
        ),
        h('div', { className: 'bots-form bots-mcpform' },
          h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Endpoint'), h('code', { className: 'bots-mcpcode' }, endpoint)),
          h('div', { className: 'bots-hint' }, 'Autenticação por Bearer token. Cada cliente vê apenas os bots e ferramentas permitidos; conversas MCP são isoladas por cliente.'),
          error ? h('div', { className: 'bots-errorbox' }, error) : null,
          h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Criar credencial de cliente'),
            h('div', { className: 'bots-row' }, h('input', { className: 'bots-input', value: name, onChange: (e) => setName(e.target.value), placeholder: 'ex.: Claude Desktop' }), h('button', { className: 'bots-btn primary', onClick: create, disabled: busy || !name.trim(), title: name.trim() ? 'Gerar token' : 'Digite um nome para gerar' }, 'Gerar credencial')),
            h('div', { className: 'bots-grid2' }, h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Bots permitidos'), h('input', { className: 'bots-input', value: botIds, onChange: (e) => setBotIds(e.target.value), placeholder: '* ou id1,id2' })), h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Ferramentas permitidas'), h('input', { className: 'bots-input', value: tools, onChange: (e) => setTools(e.target.value), placeholder: '* ou list_bots,send_message' })))),
          token ? h('div', { className: 'bots-mcpsecret' },
            h('b', null, 'Copie agora — não será mostrado de novo'),
            h('div', { className: 'bots-row' }, h('code', null, showToken ? token : `${token.slice(0, 12)}••••••••`), h('button', { className: 'bots-btn sm', onClick: () => setShowToken(!showToken) }, showToken ? 'Ocultar' : 'Revelar'), h('button', { className: 'bots-btn sm', onClick: () => { navigator.clipboard?.writeText(token); setCopied(true) } }, copied ? 'Copiado' : 'Copiar')),
            h('div', { className: 'bots-hint' }, 'ex.: Authorization: Bearer <token>')
          ) : null,
          h('h3', null, 'Clientes'),
          (mcp.clients ?? []).filter((client) => showRevoked || !client.revokedAt).length === 0 ? h('div', { className: 'bots-hint' }, 'Nenhum cliente conectado.') : (mcp.clients ?? []).filter((client) => showRevoked || !client.revokedAt).map((client) => h('div', { key: client.id, className: 'bots-mcpcclient' },
            h('div', { className: 'bots-runtimetop' }, h('b', null, client.name), h('span', { className: cx('bots-chip', client.revokedAt ? 'err' : 'ok') }, client.revokedAt ? 'revogado' : 'ativo')),
            h('div', { className: 'bots-hint bots-mono' }, client.id),
            h('div', { className: 'bots-hint' }, `bots: ${(client.botIds ?? []).join(', ')} · ferramentas: ${(client.tools ?? []).join(', ')} · ${client.lastUsedAt ? `usado ${new Date(client.lastUsedAt).toLocaleString('pt-BR')}` : 'nunca usado'}`),
            !client.revokedAt ? h('button', { className: 'bots-btn sm danger', onClick: () => revoke(client.id), disabled: busy }, 'Revogar') : null
          )),
          h('div', { className: 'bots-row' }, h('label', { className: 'bots-switch' }, h('input', { type: 'checkbox', checked: showRevoked, onChange: (e) => setShowRevoked(e.target.checked) }), 'Mostrar revogados')),
          h('div', { className: 'bots-mcphelp' },
            h('b', null, 'Claude Desktop / cliente MCP remoto'),
            h('pre', null, `{\n  "mcpServers": {\n    "dsh-bots": {\n      "command": "npx",\n      "args": [\n        "-y", "mcp-remote", "${endpoint}",\n        "--header", "Authorization: Bearer SEU_TOKEN"\n      ]\n    }\n  }\n}`)
          )
        )
      )
    }

    function RuntimePage({ store }) {
      const state = useStore(store)
      const [data, setData] = useState({ ...(state.runtime ?? {}), turns: state.runtime?.turns ?? [], jobs: state.runtime?.jobs ?? [], approvals: state.runtime?.approvals ?? [], events: [], projects: [], tasks: [], metrics: null })
      const [busy, setBusy] = useState(false)
      async function refresh() {
        setBusy(true)
        try {
          const readJson = async (response) => {
            try { return response.ok ? await response.json() : {} } catch { return {} }
          }
          const [response, eventResponse, projectResponse, metricsResponse, taskResponse] = await Promise.all([
            fetch('/bots-api/runtime', { credentials: 'same-origin', headers: { 'x-bots-client': '1' } }),
            fetch('/bots-api/runtime/events?limit=200', { credentials: 'same-origin', headers: { 'x-bots-client': '1' } }),
            fetch('/bots-api/projects', { credentials: 'same-origin', headers: { 'x-bots-client': '1' } }),
            fetch('/bots-api/metrics', { credentials: 'same-origin', headers: { 'x-bots-client': '1' } }),
            fetch('/bots-api/runtime/tasks?limit=200', { credentials: 'same-origin', headers: { 'x-bots-client': '1' } })
          ])
          const json = await readJson(response)
          const eventJson = await readJson(eventResponse)
          const projectJson = await readJson(projectResponse)
          const metricsJson = await readJson(metricsResponse)
          const taskJson = await readJson(taskResponse)
          if (json.ok) setData({ turns: json.turns ?? [], jobs: json.jobs ?? [], approvals: json.approvals ?? [], events: eventJson.events ?? [], projects: projectJson.projects ?? [], tasks: taskJson.tasks ?? [], metrics: metricsJson.metrics ?? null })
        } finally { setBusy(false) }
      }
      useEffect(() => {
        void refresh()
        const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 15000)
        return () => clearInterval(timer)
      }, [])
      const botName = (id) => state.bots.find((bot) => bot.id === id)?.name ?? id ?? '—'
      async function downloadAudit() {
        setBusy(true)
        try {
          const response = await fetch('/bots-api/reports/audit', { credentials: 'same-origin', headers: { 'x-bots-client': '1' } })
          const json = await response.json()
          if (!json.ok) return
          const blob = new Blob([JSON.stringify(json.report, null, 2)], { type: 'application/json' })
          const url = URL.createObjectURL(blob)
          const link = document.createElement('a')
          link.href = url
          link.download = `auditoria-bots-${new Date().toISOString().slice(0, 10)}.json`
          link.click()
          setTimeout(() => URL.revokeObjectURL(url), 1000)
        } finally { setBusy(false) }
      }
      async function grantBudget(task) {
        const raw = window.prompt('Novo limite de chamadas de modelo para esta tarefa (o orçamento raiz nunca é multiplicado):', String(Math.max(10, Math.ceil((task.budget?.modelCalls ?? 24) * 2))))
        if (raw === null) return
        const modelCalls = Number(raw)
        if (!Number.isFinite(modelCalls) || modelCalls <= 0) return
        setBusy(true)
        try {
          await fetch(`/bots-api/runtime/tasks/${encodeURIComponent(task.taskId)}/budget`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', 'x-bots-client': '1' },
            body: JSON.stringify({ modelCalls, toolCalls: Math.max(20, Number(task.budget?.toolCalls) || 60), reason: 'ampliação manual no painel' })
          })
          await refresh()
        } finally { setBusy(false) }
      }
      async function resume(turn) {
        const unsafe = turn.checkpoint?.phase === 'tool_in_flight'
        if (unsafe && !window.confirm('A ferramenta pode ter tido efeito externo. Retomar mesmo assim?')) return
        setBusy(true)
        try {
          await fetch(`/bots-api/runtime/turns/${encodeURIComponent(turn.id)}/resume`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', 'x-bots-client': '1' },
            body: JSON.stringify({ force: unsafe })
          })
          await refresh()
        } finally { setBusy(false) }
      }
      return h('div', { className: 'bots-scroll bots-runtime' },
        h('div', { className: 'bots-lock' },
          h(IconTrace, { size: 18 }), h('strong', null, 'Runtime durável'),
          h('span', { className: 'bots-hint' }, `${data.turns.length} turnos · ${data.jobs.length} jobs · ${data.approvals.length} aprovações · ${(data.tasks ?? []).length} tarefas · ${(data.projects ?? []).length} projetos · ${data.metrics?.counts?.mailbox?.running ?? 0} mailbox ativos`),
          h('div', { className: 'bots-spacer' }),
          h('button', { className: 'bots-btn sm', onClick: downloadAudit, disabled: busy }, 'Baixar auditoria')
        ),
        h('div', { className: 'bots-runtimegrid' },
          h('div', { className: 'bots-runtimecol' }, h('h3', null, 'Turnos'), data.turns.length === 0 ? h('div', { className: 'bots-hint' }, 'Nenhum turno durável ainda.') : data.turns.map((turn) => h('div', { key: turn.id, className: 'bots-runtimeitem' },
            h('div', { className: 'bots-runtimetop' }, h('b', null, botName(turn.botId)), h('span', { className: cx('bots-chip', turn.status === 'completed' ? 'ok' : turn.status === 'failed' ? 'err' : 'warn') }, statusPt[turn.status] ?? turn.status), h('span', { className: 'bots-hint' }, new Date(turn.createdAt).toLocaleString('pt-BR'))),
            h('div', { className: 'bots-hint bots-mono', title: turn.id }, `#${String(turn.id).slice(-8)}${turn.parentTurnId ? ` · pai #${String(turn.parentTurnId).slice(-4)}` : ''}`),
            h('div', { className: 'bots-hint' }, `passo ${turn.step ?? 0}${turn.checkpoint ? ` · checkpoint ${turn.checkpoint.phase}` : ''}${turn.error ? ` · ${turn.error}` : ''}`),
            ['interrupted', 'failed', 'partial', 'waiting'].includes(turn.status) ? h('button', { className: 'bots-btn sm', onClick: () => resume(turn), disabled: busy }, 'Retomar') : null
          ))),
          h('div', { className: 'bots-runtimecol' }, h('h3', null, 'Jobs interbot'), data.jobs.length === 0 ? h('div', { className: 'bots-hint' }, 'Nenhum job ainda.') : data.jobs.map((job) => h('div', { key: job.id, className: 'bots-runtimeitem' },
            h('div', { className: 'bots-runtimetop' }, h('b', null, `${job.fromName} → ${job.toName}`), h('span', { className: cx('bots-chip', job.status === 'completed' ? 'ok' : job.status === 'failed' ? 'err' : 'warn') }, statusPt[job.status] ?? job.status)),
            h('div', { className: 'bots-hint bots-mono', title: job.id }, `${job.fromName} · #${String(job.id).slice(-8)}`), h('div', { className: 'bots-hint' }, new Date(job.createdAt).toLocaleString('pt-BR')),
            h('div', { className: 'bots-hint' }, job.result ? String(job.result).slice(0, 180) : job.error ?? '')
          ))),
          h('div', { className: 'bots-runtimecol' }, h('h3', null, 'Aprovações'), data.approvals.length === 0 ? h('div', { className: 'bots-hint' }, 'Nenhuma aprovação registrada.') : data.approvals.map((approval) => h('div', { key: approval.id, className: 'bots-runtimeitem' },
            h('div', { className: 'bots-runtimetop' }, h('b', null, approval.tool), h('span', { className: cx('bots-chip', approval.status === 'approved' ? 'ok' : approval.status === 'denied' || approval.status === 'expired' ? 'err' : 'warn') }, statusPt[approval.status] ?? approval.status)),
            h('div', { className: 'bots-hint' }, `${botName(approval.botId)}${approval.turnId ? ` · ${approval.turnId}` : ''}${approval.result ? ` · ${approval.result}` : ''}`)
          ))),
          h('div', { className: 'bots-runtimecol bots-runtimeprojects' }, h('h3', null, 'Tarefas, hierarquia e orçamento'),
            (data.tasks ?? []).length === 0 ? h('div', { className: 'bots-hint' }, 'Nenhuma tarefa orçamentada ainda.') : (data.tasks ?? []).slice(0, 40).map((task) => h('div', { key: task.taskId, className: 'bots-task' },
              h('div', { className: 'bots-runtimetop' },
                h('b', null, task.objective ? String(task.objective).slice(0, 90) : task.taskId),
                h('span', { className: cx('bots-chip', task.status === 'completed' ? 'ok' : task.status === 'failed' || task.status === 'cancelled' ? 'err' : 'warn') }, statusPt[task.status] ?? task.status),
                h('span', { className: 'bots-hint' }, task.role === 'coordinator' ? 'coordenador' : 'executor')
              ),
              h('div', { className: 'bots-hint bots-mono' }, `${task.botId ? botName(task.botId) : '—'} · #${String(task.taskId).slice(-8)}${task.parentTaskId ? ` · pai #${String(task.parentTaskId).slice(-6)}` : ''}`),
              h('div', { className: 'bots-hint' }, `tokens ${task.usage?.tokens ?? 0}/${task.budget?.tokens ?? '∞'} · modelos ${task.usage?.modelCalls ?? 0}/${task.budget?.modelCalls ?? '∞'} · ferramentas ${task.usage?.toolCalls ?? 0}/${task.budget?.toolCalls ?? '∞'} · agentes ${task.data?.agents?.length ?? 0}/${task.budget?.agents ?? '∞'}`),
              (task.children ?? []).length > 0 ? h('div', { className: 'bots-hint' }, `delega: ${task.children.map((child) => botName(child.botId) || String(child.taskId).slice(-6)).join(', ')}`) : null,
              task.data?.pauseReason ? h('div', { className: 'bots-hint' }, `pausa: ${task.data.pauseReason}`) : null,
              ['partial', 'waiting'].includes(task.status) ? h('button', { className: 'bots-btn sm', onClick: () => grantBudget(task), disabled: busy }, 'Ampliar orçamento') : null
            ))
          ),
          h('div', { className: 'bots-runtimecol bots-runtimeprojects' }, h('h3', null, 'Projetos, tarefas e dependências'),
            (data.projects ?? []).length === 0 ? h('div', { className: 'bots-hint' }, 'Nenhum projeto com tarefas ainda. Jobs interbot aparecem aqui automaticamente.') : (data.projects ?? []).map((project) => h('div', { key: project.id, className: 'bots-project' },
              h('div', { className: 'bots-runtimetop' },
                h('b', null, project.name),
                h('span', { className: 'bots-hint' }, `${project.summary?.total ?? 0} tarefas · ${project.summary?.running ?? 0} rodando · ${project.summary?.completed ?? 0} concluídas`)
              ),
              h('div', { className: 'bots-projectgrid' },
                (project.tasks ?? []).slice(0, 24).map((task) => h('div', { key: task.id, className: 'bots-task' },
                  h('div', { className: 'bots-runtimetop' },
                    h('b', null, task.title || task.id),
                    h('span', { className: cx('bots-chip', task.status === 'completed' ? 'ok' : task.status === 'failed' || task.status === 'cancelled' ? 'err' : 'warn') }, statusPt[task.status] ?? task.status)
                  ),
                  h('div', { className: 'bots-hint bots-mono' }, `${task.owner_bot_id ? botName(task.owner_bot_id) : 'sem dono'} · job #${String(task.job_id ?? task.id).slice(-8)}`),
                  (task.dependsOn ?? []).length > 0 ? h('div', { className: 'bots-hint' }, `depende de ${task.dependsOn.map((id) => `#${String(id).slice(-6)}`).join(', ')}`) : null
                ))
              )
            ))
          ),
          h('div', { className: 'bots-runtimecol bots-runtimeevents' }, h('h3', null, 'Eventos (reconstrução da execução)'),
            h('div', { className: 'bots-hint' }, 'Mais recentes no fim. Inclui intenção/resultado de ferramenta, checkpoints, aprovações, jobs, retomadas e falhas.'),
            (data.events ?? []).slice(-80).map((event) => h('div', { key: event.id, className: 'bots-runtimeitem' },
              h('div', { className: 'bots-runtimetop' }, h('b', null, event.type), h('span', { className: 'bots-hint' }, clock(event.at))),
              h('div', { className: 'bots-hint bots-mono' }, `${event.turnId ? `turn ${event.turnId}` : ''}${event.jobId ? ` · job ${event.jobId}` : ''}${event.approvalId ? ` · aprovação ${event.approvalId}` : ''}`),
              h('div', { className: 'bots-hint' }, event.data?.error ?? event.data?.toolCallId ?? '')
            )))
          )
        )
    }

    function LibraryPanel({ messages, title }) {
      const [filter, setFilter] = useState('all')
      const [query, setQuery] = useState('')
      const [preview, setPreview] = useState(null)
      function cleanName(value) {
        return String(value ?? 'arquivo').replace(/[\\/:*?"<>|\r\n]/gu, '-').slice(0, 140)
      }
      const items = useMemo(() => {
        const list = []
        const seen = new Set()
        const safeName = (value) => String(value ?? 'arquivo').replace(/[\\/:*?"<>|\r\n]/gu, '-').slice(0, 140)
        for (const message of messages ?? []) {
          if (message.author?.type === 'system') continue
          for (const attachment of message.attachments ?? []) {
            const key = attachment.artifact ? `a:${attachment.artifact}` : attachment.id ? `u:${attachment.id}` : attachment.url
            if (!key || seen.has(key)) continue
            seen.add(key)
            const mediaType = String(attachment.mediaType ?? '')
            const name = attachment.name ?? (attachment.artifact ? `screenshot-${new Date(message.createdAt).toISOString().slice(0, 10)}.jpg` : 'arquivo')
            const image = attachment.kind === 'image' || attachment.kind === 'screenshot' || mediaType.startsWith('image/')
            const textFile = !image && (mediaType.startsWith('text/') || /\.(txt|md|csv|json|log|xml|ya?ml)$/iu.test(name))
            list.push({
              id: key,
              kind: image ? 'image' : textFile ? 'text' : 'file',
              name,
              url: attachment.url ? `${attachment.url}${attachment.url.includes('?') ? '&' : '?'}download=1` : null,
              size: attachment.size ?? 0,
              author: message.author?.name ?? 'Você',
              createdAt: message.createdAt,
              preview: image ? attachment.url : null
            })
          }
        }
        return list.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      }, [messages])
      const filtered = items.filter((item) => {
        if (filter !== 'all' && item.kind !== filter) return false
        if (query.trim() && !item.name.toLowerCase().includes(query.trim().toLowerCase())) return false
        return true
      })
      function downloadText(item) {
        const blob = new Blob([item.text ?? ''], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = cleanName(item.name)
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        setTimeout(() => URL.revokeObjectURL(url), 2000)
      }
      function formatSize(bytes) {
        const n = Number(bytes) || 0
        if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`
        if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
        return `${n} B`
      }
      const kindLabel = { image: 'Imagem', text: 'Texto', file: 'Arquivo' }
      return h('div', { className: 'bots-scroll bots-library' },
        h('div', { className: 'bots-libhead' },
          h('div', null, h('h3', null, `Biblioteca — ${title}`), h('p', { className: 'bots-hint' }, `${items.length} arquivos deste chat. Conversas não entram na biblioteca.`)),
          h('input', { className: 'bots-search', value: query, onChange: (event) => setQuery(event.target.value), placeholder: 'Buscar na biblioteca…' })
        ),
        h('div', { className: 'bots-libfilters' }, [['all', 'Todos'], ['image', 'Imagens'], ['text', 'Textos'], ['file', 'Arquivos']].map(([key, label]) => h('button', { key, className: cx('bots-libchip', filter === key && 'active'), onClick: () => setFilter(key) }, label))),
        filtered.length === 0 ? h('div', { className: 'bots-empty' }, h('h3', null, 'Nada por aqui'), h('p', null, 'Imagens, textos e arquivos deste chat aparecem aqui.')) : h('div', { className: 'bots-liblist' },
          filtered.map((item) => h('div', { key: item.id, className: 'bots-librow clickable', onClick: () => setPreview(item) },
            h('div', { className: 'bots-libthumb' }, item.preview ? h('img', { src: item.preview, alt: '', onError: (e) => { e.currentTarget.style.display = 'none' } }) : h(IconFile, { size: 18 })),
            h('div', { className: 'bots-libbody' },
              h('b', null, item.name),
              h('span', { className: 'bots-hint' }, `${kindLabel[item.kind]} · ${item.author} · ${new Date(item.createdAt).toLocaleString('pt-BR')} · ${formatSize(item.size)}`),
              item.kind === 'text' ? h('small', { className: 'bots-libpreview' }, String(item.text ?? '').replace(/\s+/gu, ' ').slice(0, 180)) : null
            ),
            item.kind === 'text'
              ? h('button', { className: 'bots-libdownload', onClick: (event) => { event.stopPropagation(); downloadText(item) }, title: `Baixar ${item.name}` }, h(IconDown, { size: 13 }), 'Baixar')
              : h('a', { className: 'bots-libdownload', href: item.url, download: item.name, title: `Baixar ${item.name}`, onClick: (event) => event.stopPropagation() }, h(IconDown, { size: 13 }), 'Baixar')
          ))
        ),
        preview ? h(FilePreviewModal, { item: preview, onClose: () => setPreview(null) }) : null
      )
    }

    class PanelBoundary extends React.Component {
      constructor(props) { super(props); this.state = { error: null } }
      static getDerivedStateFromError(error) { return { error } }
      componentDidCatch(error, info) { console.error('[bots] painel falhou:', this.props.name, error, info) }
      render() {
        if (!this.state.error) return this.props.children
        return h('div', { className: 'bots-errorbox bots-panelerror' },
          h('b', null, `Não foi possível carregar ${this.props.name ?? 'este painel'}`),
          h('div', { className: 'bots-hint' }, String(this.state.error?.message ?? this.state.error)),
          h('button', { className: 'bots-btn sm', onClick: () => this.setState({ error: null }) }, 'Tentar de novo')
        )
      }
    }

    function ExecutionPanel({ store, bot, execution }) {
      const [open, setOpen] = useState(false)
      const [events, setEvents] = useState([])
      const [, setTick] = useState(0)
      useEffect(() => {
        if (!execution) return
        const timer = setInterval(() => setTick((value) => value + 1), 1000)
        return () => clearInterval(timer)
      }, [execution?.executionId])
      useEffect(() => {
        if (!open || !execution?.executionId) return
        fetch(`/bots-api/runtime/events?turnId=${encodeURIComponent(execution.executionId)}&limit=100`, { credentials: 'same-origin', headers: { 'x-bots-client': '1' } })
          .then((response) => response.json())
          .then((json) => setEvents(json.events ?? []))
          .catch(() => {})
      }, [open, execution?.executionId])
      if (!execution) return null
      const elapsed = Math.max(0, Math.round((Date.now() - Number(execution.startedAt)) / 1000))
      const label = execution.phase === 'tool' ? `Ferramenta: ${execution.tool ?? 'executando'}`
        : execution.phase === 'approval' ? 'Aguardando aprovação humana'
          : execution.phase === 'waiting_job' ? 'Aguardando outro bot'
            : execution.label
      const eventLabel = (event) => ({
        'turn.queued': 'Execução enfileirada', 'turn.started': 'Execução iniciada',
        'turn.checkpoint': 'Checkpoint salvo', 'turn.completed': 'Tarefa concluída',
        'turn.failed': 'Tarefa falhou', 'turn.interrupted': 'Tarefa interrompida',
        'turn.cancelled': 'Tarefa cancelada', 'tool.intent': `Iniciou ${event.data?.name ?? 'ferramenta'}`,
        'tool.result': `Concluiu ${event.data?.name ?? 'ferramenta'}`, 'job.queued': 'Job criado',
        'job.started': 'Job iniciado', 'job.completed': 'Job concluído', 'job.failed': 'Job falhou',
        'approval.requested': 'Aprovação solicitada', 'approval.resolved': 'Aprovação resolvida'
      }[event.type] ?? event.type)
      return h('div', { className: cx('bots-execution', execution.stale && 'stale') },
        h('div', { className: 'bots-executionline' },
          h('span', { className: 'bots-executiondot' }),
          h('strong', null, execution.stale ? 'Sem heartbeat recente' : label),
          h('span', { className: 'bots-hint' }, `· ${execution.executionId} · ${elapsed}s`),
          h('div', { className: 'bots-spacer' }),
          h('button', { className: 'bots-btn sm', onClick: () => setOpen((value) => !value) }, open ? 'Ocultar histórico' : 'Histórico'),
          h('button', { className: 'bots-btn sm danger', onClick: () => store.api(`bots/${bot.id}/stop`, {}).catch(() => {}) }, 'Parar')
        ),
        execution.detail ? h('div', { className: 'bots-executiondetail' }, execution.detail) : null,
        execution.jobs?.length ? h('div', { className: 'bots-executionjobs' }, execution.jobs.map((job) => h('span', { key: job.id, className: cx('bots-chip', job.status === 'completed' ? 'ok' : job.status === 'failed' ? 'err' : 'warn') }, `${job.fromName} → ${job.toName}: ${job.status}`))) : null,
        open ? h('div', { className: 'bots-executionevents' }, events.length === 0 ? h('div', { className: 'bots-hint' }, 'Sem eventos visíveis ainda.') : events.map((event) => h('div', { key: event.id, className: 'bots-executionevent' }, h('span', { className: 'bots-hint' }, new Date(event.at).toLocaleTimeString('pt-BR')), h('span', null, eventLabel(event))))) : null
      )
    }

    function BotDetail({ store, bot, onDelete, onOpenArtifact }) {
      const state = useStore(store)
      const [tab, setTab] = useState('chat')
      const [confirm, setConfirm] = useState(false)
      const [exportText, setExportText] = useState(null)
      const [traceMessage, setTraceMessage] = useState(null)
      const [jobDetail, setJobDetail] = useState(null)
      const [permissionState, setPermissionState] = useState({ busy: false, needsPassword: false, error: null })
      const messages = state.messages[`d:${bot.id}`] ?? []
      const execution = state.executions?.[bot.id] ?? null
      const status = state.statuses[bot.id] ?? bot.status
      const liveJob = liveJobFor(state, bot.id)
      const liveTyping = state.directTyping[bot.id]
      const active = Boolean(liveJob) || ['thinking', 'using_computer', 'waiting_computer'].includes(status?.status) || Boolean(liveTyping)
      const typing = liveTyping || (active ? bot.name : null)
      const botMap = useMemo(() => new Map(state.bots.map((item) => [item.id, item.name])), [state.bots])
      const approvals = state.approvals.filter((approval) => approval.botId === bot.id && !approval.groupId)
      const network = (state.interbot ?? []).filter((item) => item.fromBotId === bot.id || item.toBotId === bot.id)
      const lastTraceMessage = [...messages].reverse().find((message) => message.meta?.trace)
      const contextUsed = lastTraceMessage?.meta?.trace?.contextTokens ?? lastTraceMessage?.meta?.usage?.totalTokens ?? 0
      const contextWindow = contextWindowFor(state.models, bot.model?.provider, bot.model?.model)
      function send(text, reply, attachments) {
        store.api(`bots/${bot.id}/messages`, { text, replyTo: reply, attachments }).catch(() => {})
      }
      async function changePermission(level, password = null) {
        setPermissionState((current) => ({ ...current, busy: true, error: null }))
        try {
          const result = password
            ? await store.api(`bots/${bot.id}/permission/password`, { password })
            : await store.api(`bots/${bot.id}/permission`, { level })
          if (result.needsPassword) setPermissionState({ busy: false, needsPassword: true, error: null })
          else if (result.ok) setPermissionState({ busy: false, needsPassword: false, error: null })
          else setPermissionState({ busy: false, needsPassword: false, error: result.error ?? 'não foi possível alterar' })
          return result
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          setPermissionState({ busy: false, needsPassword: Boolean(password), error: message })
          return { ok: false, error: message }
        }
      }
      function exportBot() {
        store.api(`bots/${bot.id}/export`, {}).then((json) => setExportText(JSON.stringify(json.export, null, 2))).catch(() => {})
      }
      return h('div', { className: 'bots-detail' },
        h('div', { className: 'bots-detailhead' },
          h(Avatar, { value: bot.avatar, name: bot.name, large: true }),
          h('div', { className: 'bots-detailtitle' },
            h('div', { className: 'bots-name' }, bot.name, bot.canManage ? h('span', { className: 'bots-chip busy', style: { marginLeft: 6 } }, 'gestor') : null),
            h('div', { className: 'bots-sub' }, bot.description || 'sem descrição'),
            h('div', { className: 'bots-contextrow' }, h(ContextMeter, { used: contextUsed, window: contextWindow }))
          ),
          h('div', { className: 'bots-spacer' }),
          h('div', { className: 'bots-actions' },
            h('button', { className: 'bots-btn sm', title: bot.paused ? 'Retomar o bot: volta a aceitar mensagens e rotinas' : 'Pausar o bot: impede novas respostas até retomar', onClick: () => store.api(`bots/${bot.id}/${bot.paused ? 'resume' : 'pause'}`, {}).catch(() => {}) }, bot.paused ? h(IconPlay, { size: 13 }) : h(IconPause, { size: 13 }), bot.paused ? 'Retomar bot' : 'Pausar bot'),
            h('button', { className: 'bots-btn sm', onClick: exportBot }, h(IconDown, { size: 13 }), 'Exportar')
          )
        ),
        h(QueueStrip, { state, botId: bot.id, onSelect: setJobDetail }),
        h('div', { className: 'bots-subtabs' },
          ['chat', 'config', 'memory', 'routines', 'library'].map((key) => h('button', { key, className: cx('bots-subtab', tab === key && 'active'), onClick: () => setTab(key) }, key === 'chat' ? 'Chat 1:1' : key === 'config' ? 'Configuração' : key === 'memory' ? 'Memória' : key === 'routines' ? 'Rotinas' : 'Biblioteca'))
        ),
        tab === 'routines' ? h(PanelBoundary, { name: 'Rotinas' }, h(BotRoutines, { store, bot })) : tab === 'chat' ? h(PanelBoundary, { name: 'Chat' }, h(ChatThread, {
          messages,
          botMap,
          typing,
          typingStatus: status,
          execution,
          jobs: (state.runtime?.jobs ?? []).filter((job) => job.fromBotId === bot.id || job.toBotId === bot.id),
          onJob: setJobDetail,
          onSend: send,
          onOpenArtifact,
          placeholder: `Mensagem para ${bot.name}… use @OutroBot para chamar outro bot`,
          mentionOptions: state.bots.filter((item) => item.id !== bot.id).map((item) => ({ name: item.name, description: item.description, avatar: item.avatar, canManage: item.canManage })),
          onStop: () => store.api(`bots/${bot.id}/stop`, {}).catch(() => {}),
          stopName: bot.name,
          approvals,
          network,
          statuses: state.statuses,
          permission: {
            level: bot.permissionLevel ?? 'write',
            ...permissionState,
            onSelect: (level) => changePermission(level),
            onPassword: (password) => changePermission('root', password)
          },
          onApproval: (id, approve) => store.api(`approvals/${id}`, { approve }).catch(() => {}),
          onTrace: setTraceMessage,
          onUpload: (payload) => store.api('uploads', payload),
          quick: {
            name: bot.name,
            provider: bot.model?.provider ?? 'deepseek-official',
            model: bot.model?.model ?? 'deepseek-flash',
            modelConfig: bot.model ?? { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low' },
            reasoningEffort: bot.model?.reasoningEffort ?? 'low',
            accessMode: bot.accessMode ?? 'confirm',
            computerUse: bot.computerUse !== false,
            canManage: bot.canManage === true,
            models: state.models ?? [],
            onSave: (patch) => store.api(`bots/${bot.id}`, patch).catch(() => {}),
            onOpenConfig: () => setTab('config')
          }
        })) : tab === 'config' ? h(PanelBoundary, { name: 'Configuração' }, h(BotConfig, { store, bot, onChanged: () => {}, onDelete: () => setConfirm(true) })) : tab === 'memory' ? h(PanelBoundary, { name: 'Memória' }, h(BotMemory, { store, bot })) : h(PanelBoundary, { name: 'Biblioteca' }, h(LibraryPanel, { messages, title: bot.name })),
        jobDetail ? h(Modal, { title: `Job ${jobDetail.id}`, onClose: () => setJobDetail(null), wide: true },
          h('div', { className: 'bots-form' },
            h('div', null, h('b', null, 'Tarefa'), h('pre', { className: 'bots-mono', style: { whiteSpace: 'pre-wrap' } }, jobDetail.text ?? '(sem texto)')),
            h('div', null, h('b', null, 'Estado'), h('div', null, jobDetail.status), h('div', { className: 'bots-hint' }, `${clock(jobDetail.createdAt)} · ${jobDetail.fromName} → ${jobDetail.toName}`)),
            jobDetail.error ? h('div', { className: 'bots-errorbox' }, jobDetail.error) : null,
            jobDetail.result ? h('pre', { className: 'bots-mono', style: { whiteSpace: 'pre-wrap', maxHeight: 300, overflow: 'auto' } }, jobDetail.result) : null
          )
        ) : null,
        confirm ? h(ConfirmModal, {
          title: 'Apagar bot',
          text: `Apagar ${bot.name}? O histórico do chat some e ele sai dos grupos.`,
          confirmLabel: 'Apagar',
          danger: true,
          onClose: () => setConfirm(false),
          onConfirm: () => { store.api(`bots/${bot.id}/delete`, {}).then(() => onDelete?.()).catch(() => {}) }
        }) : null,
        traceMessage ? h(TraceModal, { message: traceMessage, onClose: () => setTraceMessage(null) }) : null,
        exportText ? h(Modal, { title: `Exportar ${bot.name}`, onClose: () => setExportText(null) },
          h('div', { className: 'bots-hint' }, 'O JSON inclui o system prompt completo do bot. Baixe ou copie com cuidado.'),
          h('pre', { className: 'bots-mono', style: { maxHeight: 420, overflow: 'auto', background: 'rgba(255,255,255,.04)', color: '#dfe7f2', border: '1px solid var(--b-line)', padding: 10, borderRadius: 8 } }, exportText),
          h('div', { className: 'bots-row', style: { justifyContent: 'flex-end' } },
            h('button', { className: 'bots-btn', onClick: () => { const blob = new Blob([exportText], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${bot.name.replace(/[^a-z0-9]+/giu, '-')}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000) } }, 'Baixar .json'),
            h('button', { className: 'bots-btn primary', onClick: () => { navigator.clipboard?.writeText(exportText); setExportText(null) } }, 'Copiar JSON')
          )
        ) : null
      )
    }

    function BotsListPane({ store, selectedBotId, onSelect, onNew, onImport }) {
      const state = useStore(store)
      const [query, setQuery] = useState('')
      const bots = state.bots.filter((bot) => !query || `${bot.name} ${bot.description}`.toLowerCase().includes(query.toLowerCase()))
      return h('div', { className: 'bots-sidebar' },
        h('div', { className: 'bots-listhead' },
          h('input', { className: 'bots-search', placeholder: 'Buscar bots…', value: query, onChange: (e) => setQuery(e.target.value) }),
          h('button', { className: 'bots-btn sm', onClick: onNew, title: 'Novo bot' }, h(IconPlus, { size: 14 })),
          h('button', { className: 'bots-btn sm', onClick: onImport, title: 'Importar bot' }, h(IconUpload, { size: 14 }))
        ),
        h('div', { className: 'bots-list' },
          bots.length === 0 ? h('div', { className: 'bots-empty' }, h('p', null, query ? 'Nenhum bot encontrado.' : 'Nenhum bot ainda. Crie o primeiro.')) : bots.map((bot) => {
            const job = liveJobFor(state, bot.id)
            const status = job ? { status: 'thinking', task: job.status === 'queued' ? 'na fila' : `executando ${job.toName?.split(' ')[0] ?? ''}`, since: job.startedAt ?? job.createdAt } : (state.statuses[bot.id] ?? bot.status)
            return h('div', { key: bot.id, className: cx('bots-card', selectedBotId === bot.id && 'active'), onClick: () => onSelect(bot.id) },
              h(Avatar, { value: bot.avatar, name: bot.name }),
              h('div', { className: 'bots-card-main' },
                h('div', { className: 'bots-card-top' }, h('div', { className: 'bots-name', title: bot.name }, bot.name), bot.tokenEconomy ? h('span', { className: 'bots-chip', title: 'Economia de tokens ativa' }, 'eco') : null, h('div', { className: 'bots-spacer' }), h(StatusChip, { status })),
                h('div', { className: 'bots-sub' }, bot.currentTask || bot.description || 'sem tarefa atual'),
                h('div', { className: 'bots-hint', style: { marginTop: 2 } }, `${timeAgo(bot.lastActivityAt)} · ${bot.model?.model ?? ''}${bot.computerUse ? ' · desktop' : ''}`)
              )
            )
          })
        ),
        h('div', { className: 'bots-sidebar-footer' },
          h('span', { className: 'bots-sidebar-version' }, `DSH Bots · v${state.version ?? PLUGIN_VERSION}`),
          h('a', { href: 'https://www.linkedin.com/in/giliarde-reis-pereira/', target: '_blank', rel: 'noopener noreferrer' }, 'by Giliarde Reis Pereira')
        )
      )
    }

    function BotToasts({ store }) {
      const state = useStore(store)
      return h(Toast, { notice: state.notice, onClose: store.clearNotice })
    }

    function GroupsPage({ store, onOpenArtifact }) {
      const state = useStore(store)
      const [selectedId, setSelectedId] = useState(state.groups[0]?.id ?? null)
      const [newGroup, setNewGroup] = useState(false)
      useEffect(() => {
        if (!selectedId && state.groups[0]) setSelectedId(state.groups[0].id)
        if (selectedId && !state.groups.some((group) => group.id === selectedId)) setSelectedId(state.groups[0]?.id ?? null)
      }, [state.groups.length, selectedId])
      const group = state.groups.find((item) => item.id === selectedId)
      const messages = group ? (state.messages[`g:${group.id}`] ?? []) : []
      const botMap = useMemo(() => new Map(state.bots.map((item) => [item.id, item.name])), [state.bots])
      return h('div', { className: 'bots-body' },
        h('div', { className: 'bots-sidebar' },
          h('div', { className: 'bots-listhead' },
            h('div', { className: 'bots-name', style: { flex: 1 } }, 'Grupos'),
            h('button', { className: 'bots-btn primary sm', onClick: () => setNewGroup(true) }, h(IconPlus, { size: 14 }))
          ),
          h('div', { className: 'bots-list' },
            state.groups.length === 0 ? h('div', { className: 'bots-empty' }, h('p', null, 'Nenhum grupo ainda.')) : state.groups.map((item) => h('div', { key: item.id, className: cx('bots-card', selectedId === item.id && 'active'), onClick: () => setSelectedId(item.id) },
              h(Avatar, { value: item.avatar, name: item.name }),
              h('div', { className: 'bots-card-main' },
                h('div', { className: 'bots-card-top' }, h('div', { className: 'bots-name' }, item.name), h('div', { className: 'bots-spacer' }), item.paused ? h('span', { className: 'bots-chip warn' }, 'pausado') : null),
                h('div', { className: 'bots-sub' }, `${item.memberBotIds.length} bots · ${item.mode === 'free' ? 'livre' : 'só quando eu falar'}`),
                h('div', { className: 'bots-hint' }, timeAgo(item.lastMessageAt))
              )
            ))
          )
        ),
        group ? h(GroupDetail, { store, group, messages, botMap, onOpenArtifact, onDelete: () => setSelectedId(null) }) : h('div', { className: 'bots-col' }, h('div', { className: 'bots-empty' }, h('h3', null, 'Grupos de bots'), h('p', null, 'Crie um grupo, escolha os participantes e mande um tema. Os bots conversam entre si, discordam e dividem tarefas.'))),
        newGroup ? h(NewGroupModal, { store, onClose: () => setNewGroup(false) }) : null
      )
    }

    function GroupDetail({ store, group, messages, botMap, onOpenArtifact, onDelete }) {
      const state = useStore(store)
      const [settings, setSettings] = useState(false)
      const [confirmDelete, setConfirmDelete] = useState(false)
      const [traceMessage, setTraceMessage] = useState(null)
      const [jobDetail, setJobDetail] = useState(null)
      const [permissionState, setPermissionState] = useState({ busy: false, needsPassword: false, error: null })
      const [groupTab, setGroupTab] = useState('chat')
      const approvals = state.approvals.filter((approval) => approval.groupId === group.id)
      const typing = state.typing[group.id]
      const members = group.memberBotIds.map((id) => state.bots.find((bot) => bot.id === id)).filter(Boolean)
      const typingBot = typing ? members.find((bot) => bot.name === typing) : null
      function send(text, reply, attachments) {
        store.api(`groups/${group.id}/messages`, { text, replyTo: reply, attachments, resume: group.paused }).catch(() => {})
      }
      return h('div', { className: 'bots-detail' },
        h('div', { className: 'bots-detailhead' },
          h(Avatar, { value: group.avatar, name: group.name, large: true }),
          h('div', { className: 'bots-detailtitle' },
            h('div', { className: 'bots-name' }, group.name),
            h('div', { className: 'bots-sub' }, `${group.topic || 'sem tema'} · ${members.length} bots`),
            h('div', { className: 'bots-row', style: { gap: 4, marginTop: 3 } }, members.slice(0, 6).map((bot) => {
              const memberActive = ['thinking', 'using_computer', 'waiting_computer'].includes(state.statuses[bot.id]?.status)
              return h('span', { key: bot.id, className: 'bots-member' },
                h('span', { className: 'bots-tag' }, bot.name),
                memberActive ? h('button', { className: 'bots-stopmini', title: `Parar ${bot.name}`, onClick: () => store.api(`bots/${bot.id}/stop`, {}).catch(() => {}) }, h(IconStop, { size: 10 })) : null
              )
            }))
          ),
          h('div', { className: 'bots-spacer' }),
          group.paused ? h('span', { className: 'bots-chip warn' }, 'conversa pausada') : h('span', { className: 'bots-chip ok' }, 'conversa ativa'),
          h('div', { className: 'bots-actions' },
            h('button', { className: 'bots-btn sm', title: group.paused ? 'Retomar conversa' : 'Pausar conversa: bloqueia novas respostas do grupo', onClick: () => store.api(`groups/${group.id}/${group.paused ? 'resume' : 'pause'}`, {}).catch(() => {}) }, group.paused ? h(IconPlay, { size: 13 }) : h(IconPause, { size: 13 }), group.paused ? 'Retomar conversa' : 'Pausar conversa'),
            h('button', { className: 'bots-btn sm', onClick: () => setSettings(true) }, 'Ajustes'),
            h('button', { className: 'bots-btn sm danger', onClick: () => setConfirmDelete(true) }, h(IconTrash, { size: 13 }), 'Apagar')
          )
        ),
        h('div', { className: 'bots-subtabs' },
          ['chat', 'library'].map((key) => h('button', { key, className: cx('bots-subtab', groupTab === key && 'active'), onClick: () => setGroupTab(key) }, key === 'chat' ? 'Chat do grupo' : 'Biblioteca'))
        ),
        groupTab === 'library' ? h(LibraryPanel, { messages, title: group.name }) : h(ChatThread, {
          messages,
          botMap,
          typing,
          typingStatus: status,
          execution,
          jobs: (state.runtime?.jobs ?? []).filter((job) => job.fromBotId === bot.id || job.toBotId === bot.id),
          onJob: setJobDetail,
          onSend: send,
          onOpenArtifact,
          placeholder: group.paused ? 'Grupo pausado — envie para retomar…' : 'Escreva para o grupo… use @Nome para chamar um bot',
          mentionOptions: members.map((bot) => ({ name: bot.name, description: bot.description, avatar: bot.avatar, canManage: bot.canManage })),
          onStop: typingBot ? () => store.api(`bots/${typingBot.id}/stop`, {}).catch(() => {}) : undefined,
          stopName: typing,
          typingStatus: typingBot ? state.statuses[typingBot.id] : null,
          approvals,
          onApproval: (id, approve) => store.api(`approvals/${id}`, { approve }).catch(() => {}),
          onTrace: setTraceMessage,
          onUpload: (payload) => store.api('uploads', payload)
        }),
        traceMessage ? h(TraceModal, { message: traceMessage, onClose: () => setTraceMessage(null) }) : null,
        settings ? h(GroupSettingsModal, { store, group, onClose: () => setSettings(false) }) : null,
        confirmDelete ? h(ConfirmModal, {
          title: 'Apagar grupo',
          text: `Apagar "${group.name}"? O histórico de mensagens deste grupo será removido e não pode ser desfeito.`,
          confirmLabel: 'Apagar grupo',
          danger: true,
          onClose: () => setConfirmDelete(false),
          onConfirm: () => store.api(`groups/${group.id}/delete`, {}).then(() => onDelete?.()).catch(() => {})
        }) : null
      )
    }

    function GroupSettingsModal({ store, group, onClose }) {
      const state = useStore(store)
      const [form, setForm] = useState({
        name: group.name,
        topic: group.topic ?? '',
        mode: group.mode,
        speedMs: group.speedMs,
        maxBotMessages: group.maxBotMessages,
        maxTokens: group.maxTokens,
        memberBotIds: group.memberBotIds
      })
      function toggle(id) {
        setForm((current) => ({ ...current, memberBotIds: current.memberBotIds.includes(id) ? current.memberBotIds.filter((item) => item !== id) : [...current.memberBotIds, id] }))
      }
      function save() {
        store.api(`groups/${group.id}`, form).then(onClose).catch(() => {})
      }
      return h(Modal, { title: `Ajustes de ${group.name}`, onClose },
        h('div', { className: 'bots-form' },
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Nome'), h('input', { className: 'bots-input', value: form.name, onChange: (e) => setForm({ ...form, name: e.target.value }) })),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Tema'), h('input', { className: 'bots-input', value: form.topic, onChange: (e) => setForm({ ...form, topic: e.target.value }) }))
          ),
          h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Participantes'), h('div', { className: 'bots-checks' },
            state.bots.map((bot) => h('label', { key: bot.id, className: 'bots-check' }, h('input', { type: 'checkbox', checked: form.memberBotIds.includes(bot.id), onChange: () => toggle(bot.id) }), bot.name))
          )),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Modo'),
              h('select', { className: 'bots-select', value: form.mode, onChange: (e) => setForm({ ...form, mode: e.target.value }) },
                h('option', { value: 'mention' }, 'Só quando eu falar'),
                h('option', { value: 'free' }, 'Conversa livre')
              )
            ),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Velocidade (ms)'), h('input', { className: 'bots-input', type: 'number', value: form.speedMs, onChange: (e) => setForm({ ...form, speedMs: Number(e.target.value) }) }))
          ),
          h('div', { className: 'bots-grid2' },
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Máx. mensagens seguidas'), h('input', { className: 'bots-input', type: 'number', value: form.maxBotMessages, onChange: (e) => setForm({ ...form, maxBotMessages: Number(e.target.value) }) })),
            h('div', { className: 'bots-field' }, h('span', { className: 'bots-label' }, 'Orçamento de tokens'), h('input', { className: 'bots-input', type: 'number', value: form.maxTokens, onChange: (e) => setForm({ ...form, maxTokens: Number(e.target.value) }) }))
          ),
          h('div', { className: 'bots-row', style: { justifyContent: 'flex-end' } },
            h('button', { className: 'bots-btn', onClick: onClose }, 'Cancelar'),
            h('button', { className: 'bots-btn primary', onClick: save }, 'Salvar')
          )
        )
      )
    }

    function DesktopPage({ store, onOpenArtifact }) {
      const state = useStore(store)
      const lock = state.lock
      const frame = state.desktopFrame
      useEffect(() => {
        const es = new EventSource('/bots-api/desktop/stream')
        es.onmessage = (message) => {
          try {
            const event = JSON.parse(message.data)
            if (event.type === 'desktop.frame') store.applyDesktopFrame(event)
            else if (event.type === 'desktop.lock') store.applyDesktopLock(event)
            else if (event.type === 'desktop.error') store.applyDesktopError(event)
          } catch {}
        }
        return () => { try { es.close() } catch {} }
      }, [store])
      const holderBot = lock?.holder?.botId ? state.bots.find((bot) => bot.id === lock.holder.botId) : null
      const human = Boolean(lock?.human)
      const imgRef = useRef(null)
      const screenRef = useRef(null)
      const lastMoveRef = useRef(0)
      function imagePoint(event) {
        const rect = imgRef.current?.getBoundingClientRect()
        if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 }
        return {
          x: Math.max(0, Math.min(1280, ((event.clientX - rect.left) / rect.width) * 1280)),
          y: Math.max(0, Math.min(720, ((event.clientY - rect.top) / rect.height) * 720))
        }
      }
      function sendInput(payload) {
        if (!human) return
        store.api('desktop/input', payload).catch(() => {})
      }
      function mouseButtonName(button) {
        return button === 2 ? 'right' : button === 1 ? 'middle' : 'left'
      }
      function keyName(event) {
        const map = { ' ': 'space', Enter: 'Return', Backspace: 'BackSpace', Escape: 'Escape', Tab: 'Tab', Delete: 'Delete', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'Page_Up', PageDown: 'Page_Down' }
        return map[event.key] ?? (event.key.length === 1 ? event.key.toLowerCase() : event.key)
      }
      useEffect(() => {
        if (!human) return
        const release = (event) => sendInput({ kind: 'up', button: mouseButtonName(event.button), ...imagePoint(event) })
        window.addEventListener('mouseup', release)
        return () => window.removeEventListener('mouseup', release)
      }, [human])
      function onKeyDown(event) {
        if (!human) return
        const modifiers = []
        if (event.ctrlKey) modifiers.push('ctrl')
        if (event.altKey) modifiers.push('alt')
        if (event.shiftKey) modifiers.push('shift')
        if (event.metaKey) modifiers.push('super')
        const key = keyName(event)
        event.preventDefault()
        event.stopPropagation()
        if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return
        if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) sendInput({ kind: 'type', text: event.key })
        else sendInput({ kind: 'key', keys: [...modifiers, key].join('+') })
      }
      const queue = lock?.queue ?? []
      const actions = (state.actions ?? []).filter((action) => action.kind !== 'screenshot' && state.bots.some((bot) => bot.id === action.botId)).slice(-12).reverse()
      const overlayPercent = frame?.lock?.lastClick ? {
        left: `${(frame.lock.lastClick.x / 1280) * 100}%`,
        top: `${(frame.lock.lastClick.y / 720) * 100}%`
      } : null
      return h('div', { className: 'bots-scroll' },
        h('div', { className: 'bots-lock' },
          h('span', { className: cx('bots-dot', lock?.human ? 'warn' : holderBot ? 'busy' : lock?.available ? 'on' : '') }),
          h('strong', null, lock?.human ? 'Você está no controle' : holderBot ? `${holderBot.name} está usando o computador` : lock?.available ? 'Desktop livre' : 'Desktop desligado'),
          h('span', { className: 'bots-hint' }, lock?.display ? `display ${lock.display}${lock.external ? ' (externo)' : ' (gerenciado)'}` : 'display não iniciado'),
          queue.length > 0 ? h('div', { className: 'bots-queue' }, queue.map((item) => {
            const bot = state.bots.find((candidate) => candidate.id === item.botId)
            return h('span', { key: `${item.botId}-${item.enqueuedAt}`, className: 'bots-chip warn' }, `fila #${item.position}: ${bot?.name ?? item.botId}`)
          })) : null,
          h('div', { className: 'bots-spacer' }),
          lock?.human
            ? h('button', { className: 'bots-btn sm primary', onClick: () => store.api('desktop/give-back', {}).catch(() => {}) }, 'Devolver aos bots')
            : lock?.available
              ? h('button', { className: 'bots-btn sm danger', onClick: () => store.api('desktop/takeover', {}).then(() => requestAnimationFrame(() => screenRef.current?.focus())).catch(() => {}) }, h(IconMouse, { size: 13 }), 'Assumir controle')
              : h('button', { className: 'bots-btn sm primary', onClick: () => store.api('desktop/start', {}).catch(() => {}) }, 'Ligar desktop')
        ),
        state.desktopError ? h('div', { className: 'bots-errorbox', style: { margin: '0 0 12px' } }, state.desktopError) : null,
        human ? h('div', { className: 'bots-hint', style: { margin: '0 0 6px' } }, 'Controle ativo: clique na imagem e use o teclado. Cliques, arrastar, scroll e atalhos vão para o desktop real.') : null,
        h('div', {
          className: cx('bots-screen', human && 'controlling'),
          ref: screenRef,
          tabIndex: 0,
          role: 'application',
          'aria-label': 'Desktop X11 ao vivo',
          onKeyDown,
          onMouseDown: (event) => { if (!human) return; event.preventDefault(); screenRef.current?.focus(); sendInput({ kind: 'down', button: mouseButtonName(event.button), ...imagePoint(event) }) },
          onMouseMove: (event) => {
            if (!human) return
            const now = Date.now()
            if (now - lastMoveRef.current < 45) return
            lastMoveRef.current = now
            sendInput({ kind: 'move', ...imagePoint(event) })
          },
          onWheel: (event) => {
            if (!human) return
            event.preventDefault()
            sendInput({ kind: 'scroll', direction: event.deltaY < 0 ? 'up' : 'down', amount: Math.max(1, Math.min(8, Math.round(Math.abs(event.deltaY) / 100))), ...imagePoint(event) })
          },
          onContextMenu: (event) => { if (human) event.preventDefault() }
        },
          frame?.data ? h('img', { ref: imgRef, src: `data:image/jpeg;base64,${frame.data}`, alt: 'desktop ao vivo', draggable: false }) : h('div', { style: { color: '#9ca3af', padding: 40, textAlign: 'center' } }, lock?.available ? 'Aguardando o primeiro frame…' : 'Desktop desligado. Ele liga sozinho quando um bot usar o computador.'),
          overlayPercent ? h('div', { className: 'bots-overlay', style: overlayPercent }) : null,
          h('div', { className: 'bots-screenbadge', style: { pointerEvents: 'none' } }, lock?.human ? 'controle humano' : holderBot ? `bot: ${holderBot.name}` : lock?.available ? 'sem controle' : 'desligado')
        ),
        h('div', { className: 'bots-grid2', style: { marginTop: 12 } },
          h('div', { className: 'bots-cardbox' },
            h('h4', null, 'Fila do desktop'),
            queue.length === 0 ? h('div', { className: 'bots-hint' }, 'Ninguém na fila.') : queue.map((item) => {
              const bot = state.bots.find((candidate) => candidate.id === item.botId)
              return h('div', { key: `${item.botId}-${item.enqueuedAt}`, className: 'bots-auditrow' }, h('div', { className: 'grow' }, `${item.position}. ${bot?.name ?? item.botId}`), h('span', { className: 'bots-hint' }, timeAgo(item.enqueuedAt)))
            })
          ),
          h('div', { className: 'bots-cardbox' },
            h('h4', null, 'Últimas ações'),
            actions.length === 0 ? h('div', { className: 'bots-hint' }, 'Nenhuma ação ainda.') : actions.map((action) => {
              const bot = state.bots.find((candidate) => candidate.id === action.botId)
              return h('div', { key: action.id, className: 'bots-auditrow', style: { cursor: 'pointer' }, onClick: () => onOpenArtifact?.(action.after ?? action.before) },
                h('span', { className: cx('bots-dot', action.ok ? 'on' : 'err') }),
                h('div', { className: 'grow' }, h('div', null, `${bot?.name ?? action.botId}: ${action.kind}`), h('div', { className: 'bots-hint' }, `${clock(action.at)} · ${action.ok ? 'ok' : action.error ?? 'erro'}`)),
                action.after || action.before ? h('img', { src: `/bots-api/artifacts/${action.after ?? action.before}`, style: { width: 64, height: 40, objectFit: 'cover', borderRadius: 5 }, alt: 'print', onError: (e) => { e.currentTarget.style.display = 'none' } }) : null
              )
            })
          )
        )
      )
    }

    function AuditPage({ store, onOpenArtifact }) {
      const state = useStore(store)
      const [filter, setFilter] = useState('all')
      const [query, setQuery] = useState('')
      const [preview, setPreview] = useState(null)
      const [expanded, setExpanded] = useState(null)
      const [showHandshake, setShowHandshake] = useState(false)
      useEffect(() => { store.refreshAudit() }, [state.lastAuditAt])
      const rows = (state.audit ?? []).filter((row) => !(!showHandshake && row.kind === 'mcp' && /initialize|tools\/list|notifications/iu.test(String(row.tool ?? '')))).filter((row) => {
        if (filter === 'approvals') return row.kind === 'approval' || row.kind === 'approval-result'
        if (filter === 'computer') return row.kind === 'computer'
        if (filter === 'tools') return row.kind === 'tool'
        return true
      }).filter((row) => !query || `${row.tool} ${row.result} ${row.botId}`.toLowerCase().includes(query.toLowerCase()))
      return h('div', { className: 'bots-scroll' },
        h('div', { className: 'bots-lock', style: { marginBottom: 12 } },
          h('strong', null, 'Aprovações pendentes'),
          h('span', { className: 'bots-hint' }, 'Ações de risco ficam bloqueadas até você decidir.'),
          h('div', { className: 'bots-spacer' }),
          h('button', { className: 'bots-btn sm', onClick: () => { const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'auditoria-bots.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000) } }, 'Exportar')
        ),
        state.approvals.length === 0 ? h('div', { className: 'bots-hint', style: { marginBottom: 12 } }, 'Nenhuma aprovação pendente.') : state.approvals.map((approval) => h('div', { key: approval.id, className: 'bots-auditrow', style: { marginBottom: 6 } },
          h('div', { className: 'grow' },
            h('div', null, h('b', null, approval.botName), ` quer executar `, h('span', { className: 'bots-tag' }, approval.tool), ` (${approval.reason})`),
            h('pre', { className: 'bots-mono', style: { margin: '4px 0 0', maxHeight: 80, overflow: 'auto' } }, typeof approval.args === 'string' ? approval.args : JSON.stringify(approval.args, null, 2))
          ),
          h('button', { className: 'bots-btn sm primary', onClick: () => store.api(`approvals/${approval.id}`, { approve: true }).catch(() => store.refreshAudit()) }, h(IconCheck, { size: 13 }), 'Aprovar'),
          h('button', { className: 'bots-btn sm danger', onClick: () => store.api(`approvals/${approval.id}`, { approve: false }).catch(() => store.refreshAudit()) }, h(IconX, { size: 13 }), 'Negar')
        )),
        h('div', { className: 'bots-row', style: { marginBottom: 8 } },
          h('select', { className: 'bots-select', style: { width: 180 }, value: filter, onChange: (e) => setFilter(e.target.value) },
            h('option', { value: 'all' }, 'Tudo'),
            h('option', { value: 'computer' }, 'Computador'),
            h('option', { value: 'tools' }, 'Ferramentas'),
            h('option', { value: 'approvals' }, 'Aprovações')
          ),
          h('input', { className: 'bots-search', placeholder: 'Filtrar auditoria…', value: query, onChange: (e) => setQuery(e.target.value) }),
          h('label', { className: 'bots-switch' }, h('input', { type: 'checkbox', checked: showHandshake, onChange: (e) => setShowHandshake(e.target.checked) }), 'handshake MCP')
        ),
        h('div', { className: 'bots-auditlist' },
          rows.length === 0 ? h('div', { className: 'bots-hint' }, 'Nada registrado.') : rows.map((row) => {
            const bot = state.bots.find((candidate) => candidate.id === row.botId)
            return h('div', { key: row.id, className: 'bots-auditrow' },
              h('span', { className: cx('bots-dot', row.isError ? 'err' : row.kind === 'approval' ? 'warn' : 'on') }),
              h('div', { className: 'grow', style: { cursor: 'pointer' }, onClick: () => setExpanded(expanded === row.id ? null : row.id) },
                h('div', null, h('b', null, bot?.name ?? 'sistema'), ' · ', h('span', { className: 'bots-tag' }, row.kind), row.tool ? ` · ${row.tool}` : '', row.risk ? ` · ${row.risk}` : ''),
                h('div', { className: 'bots-hint' }, `${new Date(row.at).toLocaleString('pt-BR')} · ${String(row.result ?? '').slice(0, expanded === row.id ? 4000 : 220)}`)
              ),
              row.kind === 'computer' && (row.after || row.before) ? h('img', { src: `/bots-api/artifacts/${row.after ?? row.before}`, style: { width: 70, height: 44, objectFit: 'cover', borderRadius: 5, cursor: 'pointer' }, onClick: () => onOpenArtifact?.(row.after ?? row.before), alt: 'print', onError: (e) => { e.currentTarget.style.display = 'none' } }) : null
            )
          })
        )
      )
    }

    function ArtifactModal({ id, onClose }) {
      if (!id) return null
      return h(Modal, { title: 'Print da ação', onClose, wide: true },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
          h('img', { src: `/bots-api/artifacts/${id}`, alt: 'print', style: { width: '100%', height: 'auto', borderRadius: 8, border: '.5px solid var(--dsw-alias-border-l2,#e5e7eb)' } })
        )
      )
    }

    function BotsPage({ store }) {
      const state = useStore(store)
      const [tab, setTab] = useState('bots')
      const [selectedBotId, setSelectedBotId] = useState(null)
      const [newBot, setNewBot] = useState(false)
      const [importBot, setImportBot] = useState(false)
      const [killConfirm, setKillConfirm] = useState(false)
      const [artifact, setArtifact] = useState(null)
      const [, setClockTick] = useState(0)
      useEffect(() => { store.start() }, [store])
      useEffect(() => { const timer = setInterval(() => setClockTick((value) => value + 1), 1000); return () => clearInterval(timer) }, [])
      useEffect(() => {
        const reconcile = () => { if (document.visibilityState === 'visible') void store.load() }
        const online = () => void store.load()
        const timer = setInterval(reconcile, 60000)
        document.addEventListener('visibilitychange', reconcile)
        window.addEventListener('online', online)
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', reconcile); window.removeEventListener('online', online) }
      }, [store])
      useEffect(() => {
        if (!selectedBotId && state.bots[0]) setSelectedBotId(state.bots[0].id)
        if (selectedBotId && !state.bots.some((bot) => bot.id === selectedBotId)) setSelectedBotId(state.bots[0]?.id ?? null)
      }, [state.bots.length, selectedBotId])
      const bot = state.bots.find((item) => item.id === selectedBotId)
      const lock = state.lock
      const holder = lock?.holder?.botId ? state.bots.find((item) => item.id === lock.holder.botId) : null
      const approvals = state.approvals.length
      const processing = state.bots.some((item) => ['thinking', 'using_computer', 'waiting_computer'].includes(state.statuses[item.id]?.status))
        || Object.keys(state.directTyping ?? {}).length > 0
        || Object.keys(state.typing ?? {}).length > 0
        || Boolean(lock?.holder)
      if (state.loading) {
        return h('div', { className: 'bots-root' }, h('style', null, CSS), h('div', { className: 'bots-empty' }, h('h3', null, 'Carregando bots…')))
      }
      if (!state.ready) {
        return h('div', { className: 'bots-root' }, h('style', null, CSS),
          h('div', { className: 'bots-errorbox' }, state.error ?? 'Não foi possível carregar o plugin de bots.'),
          h('div', { className: 'bots-row', style: { padding: '0 16px' } }, h('button', { className: 'bots-btn primary', onClick: () => store.load() }, 'Tentar de novo'))
        )
      }
      return h('div', { className: 'bots-root' },
        h('style', null, CSS),
        h('div', { className: 'bots-header' },
          h('div', { className: 'bots-title' }, h(BotsIcon, { size: 18, active: true }), 'Bots'),
          (() => h('span', { className: 'bots-pill', title: 'dados sincronizados automaticamente; reinício do processo é feito pelo serviço' }, h('span', { className: cx('bots-dot', state.connected ? 'on' : 'warn') }), state.connected ? 'ao vivo' : 'reconectando…'))(),
          lock?.human ? h('span', { className: 'bots-pill' }, h('span', { className: 'bots-dot warn' }), 'você no desktop') : holder ? h('span', { className: 'bots-pill' }, h('span', { className: 'bots-dot busy' }), `${holder.name} no desktop`) : h('span', { className: 'bots-pill' }, h('span', { className: `bots-dot ${lock?.available ? 'on' : ''}` }), lock?.available ? 'desktop livre' : 'desktop desligado'),
          approvals > 0 ? h('button', { className: 'bots-btn sm', style: { borderColor: '#fde68a', background: '#fffbeb', color: '#b45309' }, onClick: () => { setTab('audit'); store.refreshAudit() } }, `${approvals} aprovação(ões)`) : null,
          h('div', { className: 'bots-spacer' }),
          state.kill
            ? h('button', { className: 'bots-btn sm primary', onClick: () => store.api('resume-all', {}).catch(() => {}) }, h(IconPlay, { size: 13 }), 'Retomar tudo')
            : processing
              ? h('button', { className: 'bots-btn sm danger', onClick: () => setKillConfirm(true) }, h(IconStop, { size: 13 }), 'Parar tudo')
              : null
        ),
        state.kill ? h('div', { className: 'bots-killbar', style: { margin: '8px 16px 0' } }, h('strong', null, 'KILL SWITCH ATIVO'), h('span', null, 'todos os bots, grupos e o desktop estão parados.')) : null,
        h('div', { className: 'bots-tabs' },
          [['bots', 'Bots', IconBot], ['groups', 'Grupos', IconGroup], ['network', 'Rede', IconNetwork], ['desktop', 'Desktop', IconScreen], ['audit', 'Auditoria', IconAudit], ['runtime', 'Runtime', IconTrace], ['mcp', 'MCP', IconNetwork]].map(([key, label, icon]) => h('button', { key, className: cx('bots-tab', tab === key && 'active'), onClick: () => setTab(key) }, h(icon, { size: 14 }), label))
        ),
        state.error ? h('div', { className: 'bots-errorbox' }, state.error) : null,
        tab === 'bots' ? h('div', { className: 'bots-body' },
          h(BotsListPane, { store, selectedBotId, onSelect: setSelectedBotId, onNew: () => setNewBot(true), onImport: () => setImportBot(true) }),
          bot ? h(BotDetail, { store, bot, onDelete: () => setSelectedBotId(null), onOpenArtifact: setArtifact }) : h('div', { className: 'bots-col' },
            h('div', { className: 'bots-empty' },
              h('h3', null, 'Bots autônomos no DSH'),
              h('p', null, 'Cada bot é um agente real, com personalidade, memória, ferramentas e acesso opcional ao desktop X11. Crie bots e converse com eles no 1:1 ou em grupos.'),
              h('button', { className: 'bots-btn primary', onClick: () => setNewBot(true) }, h(IconPlus, { size: 14 }), 'Criar primeiro bot')
            )
          )
        ) : tab === 'groups' ? h(PanelBoundary, { name: 'Grupos' }, h(GroupsPage, { store, onOpenArtifact: setArtifact }))
          : tab === 'network' ? h(PanelBoundary, { name: 'Rede' }, h(NetworkPage, { store }))
            : tab === 'desktop' ? h(PanelBoundary, { name: 'Desktop' }, h(DesktopPage, { store, onOpenArtifact: setArtifact }))
              : tab === 'runtime' ? h(PanelBoundary, { name: 'Runtime' }, h(RuntimePage, { store }))
              : tab === 'mcp' ? h(PanelBoundary, { name: 'MCP' }, h(McpPage, { store }))
              : h(PanelBoundary, { name: 'Auditoria' }, h(AuditPage, { store, onOpenArtifact: setArtifact })),
        newBot ? h(NewBotModal, { store, onClose: () => setNewBot(false) }) : null,
        importBot ? h(ImportBotModal, { store, onClose: () => setImportBot(false) }) : null,
        killConfirm ? h(ConfirmModal, {
          title: 'Parar tudo',
          text: 'Interromper imediatamente todos os bots e grupos, cancelar ferramentas e liberar o desktop?',
          confirmLabel: 'PARAR TUDO',
          danger: true,
          onClose: () => setKillConfirm(false),
          onConfirm: () => { store.api('kill', {}).catch(() => {}) }
        }) : null,
        artifact ? h(ArtifactModal, { id: artifact, onClose: () => setArtifact(null) }) : null,
        h(BotToasts, { store })
      )
    }

    function DownloadPresentedAction({ actionUrl }) {
      if (!actionUrl) return null
      const query = actionUrl.includes('?') ? actionUrl.slice(actionUrl.indexOf('?') + 1) : ''
      const href = `/bots-api/present-download?${query}${query ? '&' : ''}download=1`
      return h('a', {
        href,
        download: '',
        title: 'Baixar arquivo',
        style: { display: 'inline-flex', alignItems: 'center', gap: 4, height: 24, padding: '0 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', fontSize: 11, fontWeight: 600, textDecoration: 'none', whiteSpace: 'nowrap' }
      }, '↓ Baixar')
    }

    function apply(ctx) {
      const store = createClientStore()
      ctx.effect(() => () => store.close(), 'bots client store')
      ctx.slots.inject('deliverables.file.actions', () => ctx.slots.register({
        name: 'deliverables.file.actions',
        id: 'bots-download'
      }, DownloadPresentedAction))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: 'bots',
        order: 20,
        label: () => 'Bots'
      }, ({ size, active }) => h(BotsIcon, { size, active })))
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: 'bots',
        inject: () => ({ store })
      }, BotsPage))
    }

    return {
      inject: ['slots'],
      apply
    }
  }
})
