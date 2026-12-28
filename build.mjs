// 새로 들어온 동영상을 어느 휴대폰에서나 재생되는 크기로 바꿔 done에 모으고, 그것으로 사이트를 만든다.
//  - 앱에서 올린 것: incoming/<번호> 브랜치에 조각으로 들어온다. 처리한 뒤 브랜치를 지운다.
//  - 깃허브 화면에서 올린 것: videos 폴더. 처리한 뒤 파일을 지운다.
//  - done/list.json이 목록이다. 앱은 여기서 제목을 고치거나 항목을 뺀다. 목록에 없는 파일은 여기서 지운다.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, parse } from "node:path";

const DONE = "done", OUT = "site", LIST = join(DONE, "list.json"), TMP = process.env.RUNNER_TEMP || "/tmp", LIMIT = 900 * 1048576, MAX = 95 * 1048576;
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 }).toString().trim();
const git = (...a) => run("git", a);
const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const readList = () => (existsSync(LIST) ? JSON.parse(readFileSync(LIST, "utf8")) : []);
const why = (e) => String(e.stderr || e.message).trim().split("\n").pop().slice(0, 200);
mkdirSync(DONE, { recursive: true });

function convert(src, id) {
  const mp4 = join(TMP, `${id}.mp4`), jpg = join(TMP, `${id}.jpg`);
  run("ffmpeg", ["-y", "-v", "error", "-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale='if(gte(iw,ih),min(1280,iw),min(720,iw))':-2,fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "26", "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-movflags", "+faststart", "-map_metadata", "-1", mp4]);
  const [w, h] = run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", mp4]).split(",").map(Number);
  const len = Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4]));
  run("ffmpeg", ["-y", "-v", "error", "-ss", String(Math.min(2, len / 3)), "-i", mp4, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", jpg]);
  if (statSync(mp4).size > MAX) throw new Error("바꾼 뒤에도 95MB가 넘어요");
  return { id, mp4, jpg, seconds: Math.round(len), width: w, height: h };
}

const added = [], used = [], fails = [];
git("fetch", "-q", "--prune", "origin", "+refs/heads/incoming/*:refs/remotes/origin/incoming/*");
for (const ref of git("for-each-ref", "--format=%(refname)", "refs/remotes/origin/incoming/").split("\n").filter(Boolean)) {
  const id = ref.split("/").pop(), src = join(TMP, `${id}.src`);
  if (!/^[0-9a-f]{16}$/.test(id)) continue;
  try {
    const meta = JSON.parse(git("show", `${ref}:meta.json`));
    rmSync(src, { force: true });
    for (const p of git("ls-tree", "--name-only", ref, "parts/").split("\n").sort()) appendFileSync(src, execFileSync("git", ["show", `${ref}:${p}`], { maxBuffer: 1 << 28 }));
    if (statSync(src).size !== meta.size) throw new Error("파일이 덜 올라왔어요");
    added.push({ ...convert(src, id), title: meta.title, at: meta.at });
  } catch (e) { fails.push([id, ref]); console.log(`::warning::${id}: ${why(e)}`); }
  rmSync(src, { force: true }); used.push(id);
}
const files = existsSync("videos") ? readdirSync("videos").filter((f) => /\.(mp4|mov|m4v|webm|mkv|avi|3gp)$/i.test(f)).sort((a, b) => a.localeCompare(b, "ko", { numeric: true })) : [];
files.forEach((f, i) => {
  const title = (parse(f).name.normalize("NFC").replace(/^\d{1,3}[\s._-]+/, "").replace(/_/g, " ").trim() || "동영상").slice(0, 60);
  try { added.push({ ...convert(join("videos", f), randomBytes(8).toString("hex")), title, at: Date.now() + i, from: f }); }
  catch (e) { console.log(`::warning::${f}: ${why(e)}`); }
});

// 앱이 그사이 목록을 고쳤을 수 있으므로, 최신 상태에 다시 얹어서 올린다.
for (let n = 1; ; n++) {
  git("fetch", "-q", "origin", "main"); git("reset", "-q", "--hard", "origin/main"); mkdirSync(DONE, { recursive: true });
  const list = readList().filter((v) => !added.some((a) => a.id === v.id));
  for (const { mp4, jpg, from, ...v } of added) { cpSync(mp4, join(DONE, `${v.id}.mp4`)); cpSync(jpg, join(DONE, `${v.id}.jpg`)); list.push(v); if (from) rmSync(join("videos", from), { force: true }); }
  list.sort((a, b) => a.at - b.at);
  writeFileSync(LIST, JSON.stringify(list, null, 1) + "\n");
  for (const f of readdirSync(DONE)) if (f !== "list.json" && !list.some((v) => f.startsWith(v.id))) rmSync(join(DONE, f));
  git("add", "-A");
  if (!git("status", "--porcelain")) break;
  git("-c", "user.name=baeum-madang", "-c", "user.email=actions@users.noreply.github.com", "commit", "-q", "-m", added.length ? `동영상 ${added.length}개 등록` : "목록 정리");
  try { git("push", "-q", "origin", "HEAD:main"); break; } catch (e) { if (n >= 5) throw e; }
}
for (const [id, ref] of fails) git("push", "-q", "-f", "origin", `${ref}:refs/heads/failed/${id}`);
for (const id of used) git("push", "-q", "origin", "--delete", `incoming/${id}`);

/* 사이트 */
rmSync(OUT, { recursive: true, force: true }); mkdirSync(join(OUT, "v"), { recursive: true });
let total = 0;
const list = readList().filter((v) => {
  const m = join(DONE, `${v.id}.mp4`);
  if (!existsSync(m)) return false;
  total += statSync(m).size;
  if (total > LIMIT) { console.log(`::warning::용량이 거의 차서 '${v.title}'부터 사이트에 싣지 못했습니다`); return false; }
  for (const x of ["mp4", "jpg"]) cpSync(join(DONE, `${v.id}.${x}`), join(OUT, "v", `${v.id}.${x}`));
  return true;
}).map(({ id, title, seconds, width, height }) => ({ id, title, seconds, width, height }));
writeFileSync(join(OUT, "list.json"), JSON.stringify({ videos: list }));
const time = (s) => (s >= 60 ? `${Math.floor(s / 60)}분 ` : "") + `${s % 60}초`;
writeFileSync(join(OUT, "index.html"), `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>배움마당 동영상</title>
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(38rem 24rem at 100% 0,#FFE7C2,#fff0 100%) no-repeat,#fff;color:#222;font:18px/1.6 Pretendard,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;word-break:keep-all}main{max-width:1100px;margin:auto;padding:24px 20px 64px}h1{font-size:28px;margin:0 0 4px}p{color:#666;margin:0 0 24px}ul{list-style:none;padding:0;margin:0;display:grid;gap:20px;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))}li{background:#fff;border-radius:22px;box-shadow:0 6px 24px rgba(60,40,10,.08);overflow:hidden}video{width:100%;aspect-ratio:16/9;background:#222;display:block}h2{font-size:20px;margin:0;padding:14px 18px 0}li p{margin:0;padding:0 18px 16px;font-size:16px}</style>
<main><h1>배움마당 동영상</h1><p>${list.length ? `동영상 ${list.length}개가 있어요.` : "아직 올린 동영상이 없어요."}</p><ul>${list.map((v) => `<li><video controls playsinline preload="none" poster="v/${v.id}.jpg" src="v/${v.id}.mp4"></video><h2>${esc(v.title)}</h2><p>${time(v.seconds)}</p></li>`).join("")}</ul></main></html>`);
console.log(`동영상 ${list.length}개, ${(total / 1048576).toFixed(1)}MB, 새로 ${added.length}개, 실패 ${fails.length}개`);
