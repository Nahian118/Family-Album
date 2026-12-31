// Standalone Chrome test with synthetic input. No album or network access.
const { chromium } = require("playwright-core");
const { buildSync } = require("esbuild");
const { execFileSync, spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");
const ffmpeg = require("ffmpeg-static");

async function check() {
  const sample = execFileSync(
    ffmpeg,
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=blue:size=160x120:rate=10",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=300:sample_rate=48000",
      "-t",
      "65",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      "-movflags",
      "frag_keyframe+empty_moov",
      "-f",
      "mp4",
      "pipe:1",
    ],
    { maxBuffer: 4 * 1024 * 1024 },
  );
  const script = buildSync({
    stdin: {
      contents: `
      import React from "react";
      import {createRoot} from "react-dom/client";
      import VideoTrim,{needsClip} from "./app/VideoTrim";
      import VideoPlayer from "./app/VideoPlayer";
      import PhotoDetails from "./app/PhotoDetails";
      function App(){
        const [draft,set]=React.useState(()=>({file:new File([Uint8Array.from(atob(window.sample),c=>c.charCodeAt(0))],"test.mp4",{type:"video/mp4"}),key:"test"}));
        window.draft = draft;
        const [over,setOver]=React.useState(false);
        const url=React.useMemo(()=>URL.createObjectURL(draft.file),[draft.file]);
        React.useEffect(()=>()=>URL.revokeObjectURL(url),[url]);
        const photo={id:"test",album_id:"a",created_at:"2026-01-01",profiles:{display_name:"Family"},is_video:true,caption:"Test"};
        const update=React.useCallback((key,changes)=>set(prev=>({...prev,...changes})),[]);
        return <><VideoTrim draft={draft} update={update} remove={()=>{}} run={task=>task()} busy={false} work={()=>{}}/>
          <button disabled={needsClip(draft)}>Upload</button>
          <VideoPlayer photo={photo} url={url} onLimitChange={setOver}/>
          <PhotoDetails photo={photo} data={{albums:[],drive:{connected:true},me:{admin:true}}}
            notes={[]} submit={()=>()=>{}} editable overVideoLimit={over} add={()=>window.opened=true}/>
        </>
      }
      createRoot(document.body).render(<App/>)
    `,
      loader: "tsx",
      resolveDir: process.cwd(),
    },
    jsx: "automatic",
    bundle: true,
    write: false,
  }).outputFiles[0].text;
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 360, height: 760 },
    });
    page.on("pageerror", (e) => console.error(e));
    await page.route("**/*", (route) =>
      route.fulfill({ contentType: "text/html", body: "<body></body>" }),
    );
    await page.goto("https://localhost/");
    await page.evaluate(
      (data) => (window.sample = data),
      sample.toString("base64"),
    );
    await page.addScriptTag({ content: script });
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.locator(".video-trim .trim-warning").waitFor();
    await button("Add a shorter copy").click();
    assert.ok(await page.evaluate(() => window.opened));
    await button("Trim").click();
    assert.ok(await button("Upload").isDisabled());
    const sliders = page.getByRole("slider");
    await sliders.first().press("ArrowRight");
    await button("Preview clip").click();
    await button("Stop").click();
    await button("Use clip").click();
    await page.waitForFunction(
      () => window.draft.original || document.querySelector("[role=alert]"),
    );
    await page.locator(".trim-warning").first().waitFor({ state: "detached" });
    assert.ok(
      await button("Upload").isEnabled(),
      await page.locator("body").innerText(),
    );
    const data = await page.evaluate(async () => {
      const bytes = new Uint8Array(await window.draft.file.arrayBuffer());
      let s = "";
      for (let i = 0; i < bytes.length; i += 16384)
        s += String.fromCharCode(...bytes.slice(i, i + 16384));
      return btoa(s);
    });
    const { stderr, status } = spawnSync(
      ffmpeg,
      ["-hide_banner", "-i", "pipe:0", "-f", "null", "-"],
      { input: Buffer.from(data, "base64") },
    );
    assert.equal(status, 0, stderr.toString());
    assert.match(stderr.toString(), /Audio:/);
    assert.match(
      stderr.toString(),
      /Duration: 00:01:00.00|Duration: 00:00:59.9/,
    );
    await button("Edit clip").click();
    await sliders.last().press("ArrowLeft");
    await button("Cancel").click();
    assert.match(await page.locator("body").innerText(), /Clip ready · 1:00.0/);
    await button("Restore original").click();
    await page.locator(".video-trim .trim-warning").waitFor();
    await button("Add a shorter copy").waitFor();
    assert.ok(await button("Upload").isDisabled());
    console.log(
      "Trim preview, 60-second export with audio, cancel and restore passed.",
    );
  } finally {
    await browser.close();
  }
}
check().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
