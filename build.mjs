// videos 폴더의 동영상을 어느 휴대폰에서나 재생되는 크기로 바꾸고, 목록과 사이트를 만든다.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, parse } from "node:path";

const SRC = "videos", CACHE = ".cache", OUT = "site", LIMIT = 900 * 1024 * 1024;
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 }).toString();
const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
mkdirSync(CACHE, { recursive: true }); rmSync(OUT, { recursive: true, force: true }); mkdirSync(join(OUT, "v"), { recursive: true });

const files = readdirSync(SRC, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.(mp4|mov|m4v|webm|mkv|avi|3gp)$/i.test(f.name))
  .map((f) => join(f.parentPath, f.name)).sort((a, b) => a.normalize("NFC").localeCompare(b.normalize("NFC"), "ko", { numeric: true }));
const list = [], failed = [];
let total = 0;
for (const f of files) {
  // 이름 앞의 '01 ' 같은 번호는 순서에만 쓰고 제목에서는 뺀다.
  const title = parse(f).name.normalize("NFC").replace(/^\d{1,3}[\s._-]+/, "").replace(/_/g, " ").trim() || "동영상";
  const id = createHash("sha256").update(readFileSync(f)).digest("hex").slice(0, 16), mp4 = join(CACHE, `${id}.mp4`), jpg = join(CACHE, `${id}.jpg`);
  try {
    if (!existsSync(mp4) || !existsSync(jpg)) {
      console.log("바꾸는 중:", title);
      const tmp = join(CACHE, "tmp.mp4");
      run("ffmpeg", ["-y", "-v", "error", "-i", f, "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale='if(gte(iw,ih),min(1280,iw),min(720,iw))':-2,fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "26", "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-movflags", "+faststart", "-map_metadata", "-1", tmp]);
      const len = Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", tmp]));
      run("ffmpeg", ["-y", "-v", "error", "-ss", String(Math.min(2, len / 3)), "-i", tmp, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", jpg]);
      renameSync(tmp, mp4);
    }
    const [w, h] = run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", mp4]).trim().split(",").map(Number);
    const seconds = Math.round(Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4])));
    total += statSync(mp4).size;
    if (total > LIMIT) throw new Error("사이트 용량(1GB)이 거의 찼어요");
    for (const x of [mp4, jpg]) cpSync(x, join(OUT, "v", parse(x).base));
    list.push({ id, title, seconds, width: w, height: h, video: `v/${id}.mp4`, poster: `v/${id}.jpg` });
  } catch (e) { failed.push(title); console.log(`::warning::'${title}'을(를) 올리지 못했습니다: ${String(e.stderr || e.message).trim().split("\n").pop()}`); }
}
for (const f of readdirSync(CACHE)) if (!list.some((v) => f.startsWith(v.id))) rmSync(join(CACHE, f)); // 지운 동영상은 보관하지 않는다
writeFileSync(join(OUT, "list.json"), JSON.stringify({ videos: list }));
const time = (s) => (s >= 60 ? `${Math.floor(s / 60)}분 ` : "") + `${s % 60}초`;
writeFileSync(join(OUT, "index.html"), `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>배움마당 동영상</title>
<style>*{box-sizing:border-box}body{margin:0;background:radial-gradient(38rem 24rem at 100% 0,#FFE7C2,#fff0 100%) no-repeat,#fff;color:#222;font:18px/1.6 Pretendard,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;word-break:keep-all}main{max-width:1100px;margin:auto;padding:24px 20px 64px}h1{font-size:28px;margin:0 0 4px}p{color:#666;margin:0 0 24px}ul{list-style:none;padding:0;margin:0;display:grid;gap:20px;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))}li{background:#fff;border-radius:22px;box-shadow:0 6px 24px rgba(60,40,10,.08);overflow:hidden}video{width:100%;aspect-ratio:16/9;background:#222;display:block}h2{font-size:20px;margin:0;padding:14px 18px 0}li p{margin:0;padding:0 18px 16px;font-size:16px}</style>
<main><h1>배움마당 동영상</h1><p>${list.length ? `동영상 ${list.length}개가 있어요.` : "아직 올린 동영상이 없어요."}</p><ul>${list.map((v) => `<li><video controls playsinline preload="none" poster="${v.poster}" src="${v.video}"></video><h2>${esc(v.title)}</h2><p>${time(v.seconds)}</p></li>`).join("")}</ul></main></html>`);
console.log(`동영상 ${list.length}개, ${(total / 1048576).toFixed(1)}MB${failed.length ? `, 실패 ${failed.length}개` : ""}`);
