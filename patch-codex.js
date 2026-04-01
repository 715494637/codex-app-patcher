#!/usr/bin/env node
/**
 * Codex Desktop Patcher v2 — 解锁所有消息编辑 + 开启 DevTools
 *
 * 原理: 解压 app.asar → 补丁 → 重新打包 → 输出到本地目录
 *       然后通过启动器脚本加载补丁版本（绕过 WindowsApps 写保护）
 *
 * 用法:
 *   node patch-codex.js                  # 自动查找并补丁
 *   node patch-codex.js --dry-run        # 仅预览，不实际修改
 *   node patch-codex.js --asar <path>    # 指定 app.asar 路径
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const asarIdx = args.indexOf("--asar");
const CUSTOM_ASAR = asarIdx !== -1 ? args[asarIdx + 1] : null;
const OUT_DIR = __dirname;

function findCodexDir() {
  // WindowsApps is not listable, use PowerShell to find it
  try {
    const result = execSync(
      'powershell -Command "(Get-AppxPackage -Name \'*Codex*\').InstallLocation"',
      { stdio: "pipe", encoding: "utf-8" }
    ).trim();
    if (result && fs.existsSync(result)) return result;
  } catch {}

  // Fallback: try known path pattern
  const base = "C:\\Program Files\\WindowsApps";
  try {
    const entries = fs.readdirSync(base);
    const codexDir = entries
      .filter((e) => e.startsWith("OpenAI.Codex_") && e.includes("_x64_"))
      .sort()
      .pop();
    if (codexDir) return path.join(base, codexDir);
  } catch {}
  return null;
}

function findAsarPath() {
  if (CUSTOM_ASAR) return CUSTOM_ASAR;
  const dir = findCodexDir();
  return dir ? path.join(dir, "app", "resources", "app.asar") : null;
}

function ensureAsar() {
  try {
    execSync("npx --yes @electron/asar --version", { stdio: "pipe" });
    return true;
  } catch {
    console.error("Need @electron/asar. Run: npm i -g @electron/asar");
    return false;
  }
}

// ─── Patch definitions ──────────────────────────────────────

const patches = [
  {
    file: ".vite/build/product-name-*.js",
    name: "Enable DevTools",
    patches: [
      {
        find: /allowDevtools\(e\)\{switch\(e\)\{case V\.Dev:case V\.Agent:case V\.Nightly:case V\.InternalAlpha:return!0;case V\.PublicBeta:case V\.Prod:return!1\}\}/g,
        replace: "allowDevtools(e){return!0}",
      },
    ],
  },
  {
    file: ".vite/build/main*.js",
    name: "Enable DevTools (main, fallback)",
    patches: [
      {
        find: /allowDevtools\(e\)\{switch\(e\)\{case J\.Dev:case J\.Agent:case J\.Nightly:case J\.InternalAlpha:return!0;case J\.PublicBeta:case J\.Prod:return!1\}\}/g,
        replace: "allowDevtools(e){return!0}",
      },
    ],
  },
  {
    file: "webview/assets/index-*.js",
    name: "Frontend: all user messages editable",
    patches: [
      // Remove isMostRecentTurn restriction (handles both old !m|| and new !g|| patterns)
      {
        find: /v=!m\|\|i\.turnId==null\|\|i\.status===`inProgress`\?void 0/g,
        replace: "v=i.turnId==null||i.status===`inProgress`?void 0",
      },
      {
        find: /S=!g\|\|i\.turnId==null\|\|i\.status===`inProgress`\?void 0/g,
        replace: "S=i.turnId==null||i.status===`inProgress`?void 0",
      },
      // Remove "only last user item" restriction (handles both old v.length and new x.length)
      {
        find: /onEditMessage:e===v\.length-1\?u:void 0/g,
        replace: "onEditMessage:u",
      },
      {
        find: /onEditMessage:e===x\.length-1\?d:void 0/g,
        replace: "onEditMessage:d",
      },
    ],
  },
  {
    file: "webview/assets/app-server-manager-hooks-*.js",
    name: "Backend: edit any turn (rollback N)",
    patches: [
      {
        find: 'let s=o.turns.at(-1)??null;if(s?.turnId!==n.turnId)throw Error(`Only the most recent message can be edited.`);if(s.status===`inProgress`)throw Error(`Cannot edit a message while a turn is in progress.`);let c=await e.sendRequest(`thread/rollback`,{threadId:t,numTurns:1})',
        replace:
          'let s=o.turns.findIndex(e=>e.turnId===n.turnId);if(s===-1)throw Error(`Turn not found.`);if(o.turns[s].status===`inProgress`)throw Error(`Cannot edit a message while a turn is in progress.`);let c=await e.sendRequest(`thread/rollback`,{threadId:t,numTurns:o.turns.length-s})',
      },
    ],
  },
  // ── Expose conversation manager for in-memory state updates ──
  {
    file: "webview/assets/app-server-manager-hooks-*.js",
    name: "Expose conversation manager globally (window.__codexMgr)",
    patches: [
      {
        find: "let t=new Cg(_e,e);return Mt()||t.refreshRecentConversations(),t",
        replace:
          "let t=new Cg(_e,e);return window.__codexMgr=t,Mt()||t.refreshRecentConversations(),t",
      },
    ],
  },
  // ── Assistant message editing (direct JSONL modification) ──
  {
    file: ".vite/build/main*.js",
    name: "Main process: IPC handler for editing assistant messages",
    patches: [
      {
        find: "exports.runMainAppStartup=Sg;",
        replace: `exports.runMainAppStartup=Sg;require("electron").app.whenReady().then(()=>{require("electron").ipcMain.handle("codex_desktop:edit-assistant-msg",async(ev,arg)=>{try{const fs=require("fs"),path=require("path"),os=require("os"),sessDir=path.join(os.homedir(),".codex","sessions");function findJsonl(dir,id){try{const ents=fs.readdirSync(dir,{withFileTypes:true});for(const e of ents){const full=path.join(dir,e.name);if(e.isDirectory()){const r=findJsonl(full,id);if(r)return r}else if(e.name.endsWith(".jsonl")&&e.name.includes(id))return full}}catch(e){}return null}const jPath=findJsonl(sessDir,arg.conversationId);if(!jPath)return{ok:false,error:"JSONL not found for "+arg.conversationId};const lines=fs.readFileSync(jPath,"utf-8").split("\\n").filter(Boolean);let targetIdx=-1;for(let i=lines.length-1;i>=0;i--){const o=JSON.parse(lines[i]);if(o.type==="response_item"&&o.payload?.role==="assistant"&&o.payload?.type==="message"){const t=(o.payload.content||[]).map(c=>c.text||"").join("");if(t===arg.originalText){targetIdx=i;break}}}if(targetIdx===-1)return{ok:false,error:"Message not found in JSONL"};let turnId=null;for(let i=targetIdx;i>=0;i--){const o=JSON.parse(lines[i]);if(o.type==="event_msg"&&o.payload?.type==="turn_started"&&o.payload?.turn_id){turnId=o.payload.turn_id;break}}if(arg.newText===null){let cutIdx=targetIdx;if(cutIdx>0){const prev=JSON.parse(lines[cutIdx-1]);if(prev.type==="event_msg"&&prev.payload?.type==="agent_message")cutIdx--}let cutTurnId=null;for(let i=cutIdx;i>=0;i--){const o=JSON.parse(lines[i]);if(o.type==="event_msg"&&o.payload?.type==="turn_started"&&o.payload?.turn_id){cutTurnId=o.payload.turn_id;break}}const kept=lines.slice(0,cutIdx);const lastMsg=cutIdx>0?(JSON.parse(lines[cutIdx-1]).payload?.message||""):"";kept.push(JSON.stringify({timestamp:new Date().toISOString(),type:"event_msg",payload:{type:"task_complete",turn_id:cutTurnId,last_agent_message:lastMsg}}));fs.writeFileSync(jPath,kept.join("\\n")+"\\n");return{ok:true,action:"delete",turnId:turnId}}else{const obj=JSON.parse(lines[targetIdx]);obj.payload.content=[{type:"output_text",text:arg.newText}];lines[targetIdx]=JSON.stringify(obj);if(targetIdx>0){const prev=JSON.parse(lines[targetIdx-1]);if(prev.type==="event_msg"&&prev.payload?.type==="agent_message"){prev.payload.message=arg.newText;lines[targetIdx-1]=JSON.stringify(prev)}}fs.writeFileSync(jPath,lines.join("\\n")+"\\n");return{ok:true,action:"save",turnId:turnId}}}catch(e){return{ok:false,error:String(e)}}})});`,
      },
    ],
  },
  {
    file: ".vite/build/preload.js",
    name: "Preload: expose editAssistantMessage IPC",
    patches: [
      {
        find: 'e.contextBridge.exposeInMainWorld(`electronBridge`,b)',
        replace: 'b.editAssistantMessage=async t=>e.ipcRenderer.invoke("codex_desktop:edit-assistant-msg",t);e.contextBridge.exposeInMainWorld(`electronBridge`,b)',
      },
    ],
  },
  {
    file: "webview/assets/index-*.js",
    name: "Frontend: assistant message Edit/Delete buttons (React inline)",
    patches: [
      {
        find: "(0,$.jsx)(NLe,{item:e,assistantCopyText:s,conversationId:n,cwd:o})",
        replace:
          '(0,$.jsx)(function({item:_e,assistantCopyText:_s,conversationId:_n,cwd:_o}){const _cur=Z.useRef(_e.content);const[_ed,_setEd]=Z.useState(!1),[_val,_setVal]=Z.useState(_e.content),[_ovr,_setOvr]=Z.useState(null),[_busy,_setBusy]=Z.useState(!1);function _updStore(oldText,newText){try{const m=window.__codexMgr;if(!m)return;m.updateConversationState(_n,d=>{for(const t of d.turns){const idx=t.items.findIndex(i=>i.type==="agentMessage"&&i.message===oldText);if(idx!==-1){t.items[idx].message=newText;break}}})}catch(e){console.error("store update err",e)}}const _item=Z.useMemo(()=>_ovr!==null?Object.assign({},_e,{content:_ovr}):_e,[_e,_ovr]);Z.useEffect(()=>{const h=e=>{if(e.detail&&e.detail.content===(_ovr!==null?_ovr:_e.content)&&e.detail.conversationId===_n){_setVal(_ovr!==null?_ovr:_e.content);_setEd(!0)}};window.addEventListener("__codexEditAsst",h);return()=>window.removeEventListener("__codexEditAsst",h)},[_e.content,_ovr,_n]);if(_ed)return(0,$.jsxs)(`form`,{className:`flex w-full flex-col gap-4 rounded-2xl bg-token-foreground/5 px-3 py-2.5`,onSubmit:e=>{e.preventDefault();const prev=_cur.current;if(_val===prev){_setEd(!1);return}_setBusy(!0);window.electronBridge.editAssistantMessage({conversationId:_n,originalText:prev,newText:_val}).then(r=>{_setBusy(!1);if(r&&r.ok){_updStore(prev,_val);_cur.current=_val;_setOvr(_val);_setEd(!1)}else console.error("edit failed",r)}).catch(e=>{_setBusy(!1);console.error("edit error",e)})},children:[(0,$.jsx)(`textarea`,{autoFocus:!0,className:`w-full resize-none bg-transparent p-0 text-sm leading-relaxed text-token-foreground outline-none placeholder:text-token-description-foreground`,value:_val,onChange:e=>_setVal(e.target.value),rows:4,ref:e=>{if(e){e.style.height="auto";e.style.height=e.scrollHeight+"px"}}}),(0,$.jsxs)(`div`,{className:`flex justify-end gap-1.5`,children:[(0,$.jsx)(qr,{color:`outline`,size:`toolbar`,disabled:_busy,onClick:()=>{_setVal(_ovr!==null?_ovr:_e.content);_setEd(!1)},children:`Cancel`}),(0,$.jsx)(qr,{color:`primary`,size:`toolbar`,loading:_busy,type:`submit`,children:`Save`})]})]});return(0,$.jsx)(NLe,{item:_item,assistantCopyText:_s,conversationId:_n,cwd:_o})},{item:e,assistantCopyText:s,conversationId:n,cwd:o})',
      },
    ],
  },
  {
    file: "webview/assets/index-*.js",
    name: "NLe: add edit pencil icon next to copy button",
    patches: [
      {
        find: "p=u?(0,$.jsx)(`div`,{className:`mt-3 flex h-5 items-center justify-start`,children:(0,$.jsx)(gc,{iconOnly:!0,iconClassName:`icon-2xs`,className:`opacity-0 transition-opacity duration-200 group-hover:opacity-100`,onCopy:e=>{Ir(c,e)}})}):null",
        replace:
          "p=u?(0,$.jsx)(`div`,{className:`mt-3 flex h-5 items-center justify-start gap-2`,children:(0,$.jsxs)(Z.Fragment,{children:[(0,$.jsx)(gc,{iconOnly:!0,iconClassName:`icon-2xs`,className:`opacity-0 transition-opacity duration-200 group-hover:opacity-100`,onCopy:e=>{Ir(c,e)}}),(0,$.jsx)(qr,{color:`ghost`,size:`icon`,className:`opacity-0 transition-opacity duration-200 group-hover:opacity-100`,onClick:()=>{window.dispatchEvent(new CustomEvent(`__codexEditAsst`,{detail:{content:n.content,conversationId:i}}))},children:(0,$.jsx)(Pl,{className:`icon-2xs`})})]})}):null",
      },
    ],
  },
];

// ─── Helpers ────────────────────────────────────────────────

function resolveGlob(baseDir, pattern) {
  const dir = path.join(baseDir, path.dirname(pattern));
  const fp = path.basename(pattern);
  if (!fp.includes("*")) return [path.join(baseDir, pattern)];
  const re = new RegExp("^" + fp.replace(/\./g, "\\.").replace(/\*/g, ".*") + "$");
  try {
    return fs.readdirSync(dir).filter((f) => re.test(f)).map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

function applyPatch(content, patch) {
  const { find, replace } = patch;
  if (find instanceof RegExp) {
    if (find.test(content)) {
      find.lastIndex = 0;
      return { content: content.replace(find, replace), applied: true };
    }
    return { content, applied: false };
  }
  if (content.includes(find)) {
    return { content: content.split(find).join(replace), applied: true };
  }
  return { content, applied: false };
}

// ─── Main ───────────────────────────────────────────────────

async function main() {
  console.log("=== Codex Desktop Patcher v2 ===\n");

  const asarPath = findAsarPath();
  if (!asarPath || !fs.existsSync(asarPath)) {
    console.error("Cannot find app.asar. Use --asar <path>");
    process.exit(1);
  }
  const codexDir = findCodexDir();
  const codexExe = codexDir ? path.join(codexDir, "app", "Codex.exe") : null;

  console.log("app.asar:", asarPath);
  if (!ensureAsar()) process.exit(1);

  const tmpDir = path.join(require("os").tmpdir(), `codex-patch-${Date.now()}`);
  const extractDir = path.join(tmpDir, "app");

  console.log("Extracting...");
  execSync(`npx @electron/asar extract "${asarPath}" "${extractDir}"`, { stdio: "inherit" });

  let totalApplied = 0;
  for (const group of patches) {
    console.log(`\n[${group.name}]`);
    const files = resolveGlob(extractDir, group.file);
    if (files.length === 0) {
      console.log("  (no matching files, skipping)");
      continue;
    }
    for (const filePath of files) {
      let content = fs.readFileSync(filePath, "utf-8");
      let modified = false;
      for (const patch of group.patches) {
        const { content: c, applied } = applyPatch(content, patch);
        if (applied) {
          content = c;
          modified = true;
          const s = patch.find instanceof RegExp ? patch.find.toString().slice(0, 50) : patch.find.slice(0, 50);
          console.log(`  OK: ${s}...`);
          totalApplied++;
        }
      }
      if (modified && !DRY_RUN) fs.writeFileSync(filePath, content, "utf-8");
    }
  }

  console.log(`\nPatches applied: ${totalApplied}`);
  if (DRY_RUN) {
    console.log("(dry-run, no files written)");
    fs.rmSync(tmpDir, { recursive: true, force: true });
    return;
  }

  // ── Build portable copy ──
  const portableDir = path.join(OUT_DIR, "codex-portable");
  const portableResources = path.join(portableDir, "resources");
  const portableExe = path.join(portableDir, "Codex.exe");
  const appSrcDir = path.join(codexDir, "app");

  // Copy Codex binaries if portable dir doesn't exist or exe is outdated
  const srcExe = path.join(appSrcDir, "Codex.exe");
  const needCopyBinaries =
    !fs.existsSync(portableExe) ||
    fs.statSync(srcExe).mtimeMs > fs.statSync(portableExe).mtimeMs;

  if (needCopyBinaries) {
    console.log("\nCopying Codex binaries to portable dir...");
    if (fs.existsSync(portableDir)) fs.rmSync(portableDir, { recursive: true, force: true });
    fs.cpSync(appSrcDir, portableDir, { recursive: true });

    // Flip Electron fuses
    console.log("Flipping Electron fuses...");
    execSync(
      `npx --yes @electron/fuses write --app "${portableExe}" OnlyLoadAppFromAsar=off EnableEmbeddedAsarIntegrityValidation=off`,
      { stdio: "inherit" }
    );
  } else {
    console.log("\nPortable binaries up to date, skipping copy.");
  }

  // Pack patched asar into portable/resources/
  console.log("Packing patched app.asar...");
  const targetAsar = path.join(portableResources, "app.asar");
  execSync(`npx @electron/asar pack "${extractDir}" "${targetAsar}"`, { stdio: "inherit" });

  fs.rmSync(tmpDir, { recursive: true, force: true });

  // Create launcher
  const launcherPath = path.join(OUT_DIR, "launch-codex-patched.bat");
  fs.writeFileSync(
    launcherPath,
    `@echo off\r\ntitle Codex (Patched)\r\ncd /d "%~dp0codex-portable"\r\nstart "" "Codex.exe" --remote-debugging-port=9229 %*\r\n`
  );

  console.log("\n=== Done! ===");
  console.log(`Portable dir: ${portableDir}`);
  console.log(`Launcher:     ${launcherPath}`);
  console.log(`\nDouble-click launch-codex-patched.bat to start.`);
  console.log(`After Codex updates, just re-run: node patch-codex.js`);
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
