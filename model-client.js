export const hosted = !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
let prompts;

export async function modelInput(blob, image) {
  const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
  if (scale === 1) return blob;
  const surface = document.createElement("canvas");
  surface.width = Math.max(1, Math.round(image.naturalWidth * scale));
  surface.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = surface.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, surface.width, surface.height);
  return new Promise((resolve, reject) => surface.toBlob(
    result => result ? resolve(result) : reject(Error("Could not prepare the 2K input.")),
    "image/png",
  ));
}

function encodeImage(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error("Could not read the selected image."));
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.readAsDataURL(blob);
  });
}

export async function generateMap(kind, blob, key, originalPhotoBlob) {
  const view = kind === "view";
  if (view && (!originalPhotoBlob?.size || !blob?.size || blob.type !== "image/png")) {
    throw Error("Generating a new view requires a warped PNG and the original photo.");
  }
  if (!hosted) {
    const headers = {};
    let body = blob;
    if (view) {
      body = new FormData();
      body.append("warp", blob, "warp.png");
      body.append("original", originalPhotoBlob, "original");
    } else {
      headers["Content-Type"] = blob.type;
    }
    if (key) headers["X-Gemini-Key"] = key;
    const res = await fetch("/api/generate/" + kind, { method: "POST", headers, body });
    if (!res.ok) {
      const info = await res.json().catch(() => ({}));
      throw Error(info.error || "Generation failed (HTTP " + res.status + ").");
    }
    return res.blob();
  }
  if (!key) throw Error("Enter your Gemini API key to generate an image on this site.");
  if (!prompts) prompts = await (await fetch("map-prompts.json")).json();
  if (!Object.hasOwn(prompts, kind)) throw Error("Unknown generation type.");
  let instruction = prompts[kind];
  const imageFormat = {type: "image", mime_type: "image/png", image_size: "2K"};
  const imagePart = {type: "image", mime_type: blob.type, data: await encodeImage(blob)};
  let input = [imagePart];
  if (view) {
    imageFormat.background = "opaque";
    input = [
      {type: "text", text: "Image 1: warped render from the target camera."},
      imagePart,
      {type: "text", text: "Image 2: original photo, appearance reference."},
      {type: "image", mime_type: originalPhotoBlob.type, data: await encodeImage(originalPhotoBlob)},
    ];
  } else if (kind === "albedo") {
    imageFormat.background = "opaque";
  } else {
    instruction += " Return only one full-frame pixel-aligned PNG map. Keep the source aspect ratio, crop, viewpoint and object silhouettes. No text, labels, legends or side-by-side panels.";
    if (kind !== "segment") instruction += " Retain the source's transparent areas.";
  }
  input.push({type: "text", text: instruction});
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    credentials: "omit", redirect: "error",
    body: JSON.stringify({
      model: "gemini-nano-banana-3",
      input,
      response_format: imageFormat,
      generation_config: {thinking_level: "medium"}, store: false,
    }),
  });
  if (!response.ok) throw Error("Google returned HTTP " + response.status + ". Check your key, project access and quota.");
  const result = await response.json();
  for (const step of result.steps || []) {
    if (step.type !== "model_output") continue;
    for (const part of step.content || []) {
      if (part.type !== "image" || !part.data) continue;
      const bytes = Uint8Array.from(atob(part.data), char => char.charCodeAt(0));
      if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71)
        return new Blob([bytes], { type: "image/png" });
    }
  }
  throw Error("Google returned no PNG image.");
}
